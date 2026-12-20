import { Injectable, Logger } from '@nestjs/common';
import { createAppModel } from '../ai/openai-model';
import { normalized as normalizeText } from '../common/normalized';
import { CONTACT_TYPE_LABELS, evaluateWorkingHoursWindow, type ContactType } from '@destraba/shared';
import { LocalDateSchema, dateOf, day } from '@destraba/shared/dist/planning/calendar';
import { generateObject } from 'ai';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';

const SimulatedCallSchema = z.object({
  turns: z
    .array(
      z.object({
        role: z.enum(['assistant', 'user']),
        text: z.string(),
      }),
    )
    .min(2)
    .max(8),
  summary: z.string(),
  endedReason: z.string(),
});

const SimulatedWhatsappReplySchema = z.object({
  reply: z.string(),
});

const SimulatedEmailReplySchema = z.object({
  subject: z.string(),
  replyBody: z.string(),
});

const MissionEvaluationSchema = z.object({
  achieved: z.boolean(),
  summary: z.string(),
  extractedPairs: z.array(
    z.object({
      field: z.string(),
      value: z.string(),
    }),
  ),
  followUpMessage: z.string().optional(),
});

export interface SimulateCallInput {
  tenantId: string;
  tenantName: string;
  projectId?: string;
  projectName?: string;
  toPhone: string;
  objective?: string;
}

export interface SimulateWhatsappInput {
  tenantId: string;
  projectId?: string;
  toPhone: string;
  outboundMessage: string;
}

export interface SimulateEmailInput {
  tenantId: string;
  projectId?: string;
  toEmail: string;
  subject: string;
  outboundBody: string;
  objective?: string;
}

export interface EvaluateMissionInput {
  objective: string;
  expectedFields: string[];
  channel: string;
  contactName: string;
  interactionText: string;
  /** Local calendar date of the reply, independent of when the scheduler runs. */
  referenceDate?: string;
}

export interface MissionOutcomeEvaluation {
  achieved: boolean;
  summary: string;
  extractedData: Record<string, string>;
  followUpMessage?: string;
  usedLlm: boolean;
}

const spokenNumbers = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte',
  'veintiuno', 'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve', 'treinta'];
const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const namedDate = '(?:\\d{1,2}|[a-zéó]+) de (?:' + months.join('|') + ')(?: (?:de )?\\d{4})?';
const relativeDate = /hoy|pasado mañana|(?<!la )mañana/;
const numericDate = /\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}(?:[/-](?:\d{4}|\d{2}))?/;
const timeSuffix = /(?:\s+(?:a las\s+)?\d{1,2}:\d{2}(?:\s*(?:am|pm|hrs)\b)?)?/;
const datePattern = new RegExp('(?<![\\d/-])\\b(' + [relativeDate.source, numericDate.source, namedDate].join('|')
  + ')\\b(?![/-]\\d)' + timeSuffix.source, 'gi');

// Keep the quoted phrase for the operator. Accept a single unambiguous date,
// anchored to the local day the supplier spoke, not to the callback or scan.
function deliveryDate(text: string, reference: string) {
  const matches = [...text.matchAll(datePattern)];
  if (matches.length !== 1 || !LocalDateSchema.safeParse(reference).success) return;
  const [phrase, value] = matches[0];
  const raw = value.toLowerCase();
  let iso = raw;
  if (raw === 'hoy' || raw === 'mañana' || raw === 'pasado mañana') {
    const target = day(reference) + (raw === 'hoy' ? 0 : raw === 'mañana' ? 1 : 2);
    if (target > day('9999-12-31')) return;
    iso = dateOf(target);
  } else if (!/^\d{4}-/.test(raw)) {
    const [d, m, y = reference.slice(0, 4)] = spokenDigits(normalizeText(raw)).split(/[/-]| (?:de )?/);
    const month = /^\d+$/.test(m) ? m : String(months.indexOf(m) + 1);
    iso = [y.length === 2 ? '20' + y : y, month.padStart(2, '0'), d.padStart(2, '0')].join('-');
  }
  if (LocalDateSchema.safeParse(iso).success && iso >= reference) return { phrase, iso };
}

function spokenDigits(text: string) {
  return text.replace(/\b[a-z]+\b/g, word => {
    const number = spokenNumbers.indexOf(word);
    return number < 0 ? word : String(number);
  });
}

function localTime(value: string, half?: string) {
  const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(value);
  if (!match) return;
  const [, hour, minute = '00'] = match;
  let h = Number(hour);
  if (Number(minute) > 59 || h > 23 || (half && (h < 1 || h > 12))) return;
  if (half) h = (h % 12) + (half === 'pm' ? 12 : 0);
  return String(h).padStart(2, '0') + ':' + minute;
}

function deliveryWindow(text: string) {
  const normalized = text.replace(/de la (tarde|noche)/g, 'pm').replace(/de la manana/g, 'am')
    .replace(/(\d+) y media\b/g, '$1:30').replace(/(\d+) y cuarto\b/g, '$1:15');
  if (/\b(?:a las? )?\d+ (?:menos|y \d+ y)\b/.test(normalized)) return;
  const range = /(?:entre|de) (?:las? )?(\d{1,2}(?::\d{2})?) (?:y|a) (?:las? )?(\d{1,2}(?::\d{2})?)/;
  const clocks = /(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/;
  const single = /(?:a las? )?(\d{1,2}:\d{2})|a las? (\d{1,2})/;
  const pattern = new RegExp('\\b(?:' + [range, clocks, single].map(r => r.source).join('|') + ')(?:\\s*([ap]m))?\\b', 'g');
  const times = [...normalized.matchAll(pattern)];
  if (times.length !== 1) return;
  const [, startHour, endHour, startClock, endClock, clock, hour, half] = times[0];
  if (clock || hour) return localTime(clock || hour, half);
  const start = localTime(startHour || startClock, half);
  const end = localTime(endHour || endClock, half);
  return start && end && start < end ? start + '–' + end : undefined;
}

// Offline fixtures for the field, warehouse and supplier prompts. This path
// is only for the simulated channel, never for interpreting an actual reply.
function simulatedQuantity(amount: string, unit: string) {
  return amount.replace('.', ',') + ' ' + (unit === 'unidad' && amount !== '1' ? 'unidades' : unit);
}

function simulatedStockCheck(message: string) {
  const part = /• \*Partida\* · ([^·\n]+)/.exec(message)?.[1].trim();
  const material = /• \*Material\* · (.+)/.exec(message)?.[1];
  const balance = /• \*Por cubrir\* · ([\d.,]+) (\S+)/.exec(message);
  const available = /• \*En bodega\* · ([\d.,]+) (\S+)/.exec(message);
  if (message.includes('Consulta a terreno') && part && material && balance)
    return 'Simulación. En ' + part + ' faltan ' + balance[1] + ' ' + balance[2] + ' de ' + material + '.';
  if (message.includes('Revisión de bodega') && available)
    return 'Simulación. Confirmo stock físico de ' + available[1] + ' ' + available[2] + '.';
  const field = /¿Qué falta en (.+?) y cuánto necesitan\? El plan indica ([\d.,]+) (\S+) pendientes de (.+?)\. Cuéntame/i.exec(message);
  if (field) return 'Simulación. En ' + field[1] + ' faltan ' + simulatedQuantity(field[2], field[3]) + ' de ' + field[4] + '.';
  const stock = /¿Cuánto stock físico de .+? hay disponible\? El registro indica ([\d.,]+) (\S+)\. Confirma/i.exec(message);
  if (stock) return 'Simulación. Confirmo stock físico de ' + simulatedQuantity(stock[1], stock[2]) + '.';
}

@Injectable()
export class RoleSimulatorService {
  private readonly logger = new Logger(RoleSimulatorService.name);

  constructor(private readonly prisma: PrismaService) {}

  private getModel() {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) return null;
    return createAppModel(apiKey).model;
  }

  private async resolveRecipientPersona(
    tenantId: string,
    toPhoneOrEmail: string,
    projectId?: string,
  ): Promise<{ name: string; roleSummary: string; notes?: string }> {
    const raw = (toPhoneOrEmail || '').trim();
    const cleanedPhone = raw.replace(/\D/g, '');
    const isEmail = raw.includes('@');

    // 1) Check ExternalContacts first (suppliers, transporters, subcontractors, ITO, etc.)
    const externalContacts = await this.prisma.externalContact?.findMany?.({
      where: { tenantId, isActive: true, OR: [{ projectId: null }, ...(projectId ? [{ projectId }] : [])] },
    });

    if (Array.isArray(externalContacts) && externalContacts.length > 0) {
      const extMatch = externalContacts.find((c) => {
        if (isEmail && c.email && c.email.toLowerCase() === raw.toLowerCase()) {
          return true;
        }
        if (!isEmail && c.phone && cleanedPhone.length >= 7) {
          return c.phone.replace(/\D/g, '') === cleanedPhone;
        }
        return false;
      });

      if (extMatch) {
        const typeLabel =
          CONTACT_TYPE_LABELS[extMatch.contactType as ContactType] || extMatch.contactType;
        const companyPart = extMatch.company ? ` en ${extMatch.company}` : '';
        const specPart = extMatch.specialty ? ` (${extMatch.specialty})` : '';
        return {
          name: extMatch.name,
          roleSummary: `${extMatch.roleLabel || typeLabel}${companyPart}${specPart}`,
          notes: extMatch.agentNotes || undefined,
        };
      }
    }

    // 2) Check internal Users
    const users = await this.prisma.user.findMany({
      where: { tenantId, isActive: true, membership: { isNot: null },
        ...(projectId ? { projectRoles: { some: { projectId } } } : {}) },
      include: { membership: true, projectRoles: { where: { projectId }, include: { project: true } } },
    });

    const match = users.find((u) => {
      if (isEmail && u.email.toLowerCase() === raw.toLowerCase()) return true;
      if (!u.phone || cleanedPhone.length < 7) return false;
      return u.phone.replace(/\D/g, '') === cleanedPhone;
    });

    if (!match) {
      return {
        name: 'Contacto de Obra',
        roleSummary: 'Proveedor o integrante externo de obra de construcción en Chile',
      };
    }

    const roles = match.projectRoles
      .map((r) => `${r.role} en ${r.project.name}`)
      .join(', ');

    return {
      name: match.fullName,
      roleSummary: roles || match.membership?.role || 'MEMBER',
    };
  }

  async simulateVoiceDialogue(input: SimulateCallInput): Promise<{
    turns: Array<{ role: 'assistant' | 'user'; text: string }>;
    summary: string;
    endedReason: string;
    usedLlm: boolean;
  }> {
    const persona = await this.resolveRecipientPersona(input.tenantId, input.toPhone, input.projectId);
    const model = this.getModel();

    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: SimulatedCallSchema,
          prompt: [
            'Simula una llamada telefónica realista, breve y natural en español chileno entre:',
            `1) "assistant": Asistente de voz autónomo de Destraba llamando por ${input.tenantName}${input.projectName ? ` (obra: ${input.projectName})` : ''}.`,
            `2) "user": ${persona.name} (${persona.roleSummary}), respondiendo de forma realista y concreta.`,
            persona.notes ? `Contexto operativo del contacto: ${persona.notes}` : '',
            `Objetivo de la llamada: ${input.objective || 'Confirmar estado operativo, fecha de despacho y posibles bloqueos en obra.'}`,
            'Reglas:',
            '- 4 a 6 turnos alternados comenzando por "assistant".',
            '- El "assistant" nunca compromete pagos extraordinarios sin visto bueno de jefatura, pero sí negocia fechas, horas de llegada y entregas parciales.',
            '- El "user" debe entregar datos concretos según su rol (ej. hora y día confirmado de camión/despacho, cantidad parcial disponible hoy o stock físico en bodega).',
            '- En el último turno el usuario se despide ("chao", "listo gracias") y el asistente confirma el acuerdo antes de cortar.',
            '- Genera también un "summary" ejecutivo de 1-2 frases con los datos conseguidos y "endedReason" breve.',
          ]
            .filter(Boolean)
            .join('\n'),
        });

        return {
          turns: object.turns,
          summary: object.summary,
          endedReason: object.endedReason,
          usedLlm: true,
        };
      } catch (err) {
        this.logger.warn(
          `Fallback en simulación de llamada LLM: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const supply = /Faltan ([\d.,]+) (\S+)\. Averigua cuánto puede entregar/i.exec(input.objective ?? '');
    const statement = supply
      ? 'Confirmo la entrega de ' + simulatedQuantity(supply[1], supply[2]) + ' mañana a las 08:30.'
      : 'Confirmo el despacho mañana a las 08:30.';
    return {
      turns: [
        {
          role: 'assistant',
          text: `Hola ${persona.name}, te habla Destraba${input.projectName ? ` por ${input.projectName}` : ''}. ${input.objective || 'Te llamo para confirmar fecha y hora exacta de despacho pendiente.'}`,
        },
        {
          role: 'user',
          text: statement,
        },
        {
          role: 'assistant',
          text: 'Anoto la fecha de despacho para la simulación. Muchas gracias, ¡chao!',
        },
      ],
      summary: 'Respuesta de ' + persona.name + ' en la simulación. «' + statement + '»',
      endedReason: 'Fin de la simulación',
      usedLlm: false,
    };
  }

  async simulateWhatsappReply(input: SimulateWhatsappInput): Promise<{
    senderName: string;
    replyText: string;
    usedLlm: boolean;
  }> {
    const persona = await this.resolveRecipientPersona(input.tenantId, input.toPhone, input.projectId);
    const model = this.getModel();

    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: SimulatedWhatsappReplySchema,
          prompt: [
            `Eres ${persona.name} (${persona.roleSummary}) trabajando con una constructora en Chile.`,
            persona.notes ? `Contexto tuyo: ${persona.notes}` : '',
            'Acabas de recibir este mensaje de WhatsApp de Destraba:',
            '---',
            input.outboundMessage,
            '---',
            'Responde como un mensaje real de WhatsApp (1 a 2 frases concretas en español chileno profesional, entregando fecha/hora confirmada, cantidad o estado real del despacho/terreno).',
          ]
            .filter(Boolean)
            .join('\n'),
        });

        return {
          senderName: persona.name,
          replyText: object.reply.trim(),
          usedLlm: true,
        };
      } catch (err) {
        this.logger.warn(
          `Fallback en simulación de respuesta WA LLM: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      senderName: persona.name,
      replyText: simulatedStockCheck(input.outboundMessage) ??
        'Hola, recibido. Confirmado camión programado para mañana 08:30 hrs en acceso de obra con entrega prioritaria.',
      usedLlm: false,
    };
  }

  async simulateEmailReply(input: SimulateEmailInput): Promise<{
    senderName: string;
    replySubject: string;
    replyText: string;
    usedLlm: boolean;
  }> {
    const persona = await this.resolveRecipientPersona(input.tenantId, input.toEmail, input.projectId);
    const model = this.getModel();

    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: SimulatedEmailReplySchema,
          prompt: [
            `Eres ${persona.name} (${persona.roleSummary}) respondiendo un correo formal de coordinación de obra en Chile.`,
            persona.notes ? `Contexto operativo: ${persona.notes}` : '',
            `Asunto recibido: ${input.subject}`,
            'Cuerpo recibido:',
            input.outboundBody,
            'Redacta una respuesta breve y ejecutiva (2 a 3 líneas) confirmando fecha/bloque horario de entrega, guía o compromiso concreto.',
          ]
            .filter(Boolean)
            .join('\n'),
        });

        return {
          senderName: persona.name,
          replySubject: object.subject,
          replyText: object.replyBody.trim(),
          usedLlm: true,
        };
      } catch (err) {
        this.logger.warn(
          `Fallback en simulación de correo LLM: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      senderName: persona.name,
      replySubject: `Re: ${input.subject}`,
      replyText: `Estimados, confirmamos despacho agendado para mañana a las 08:30 hrs en faena según lo solicitado. Enviaremos copia de guía al salir de planta.\nSaludos,\n${persona.name}`,
      usedLlm: false,
    };
  }

  async evaluateMissionOutcome(
    input: EvaluateMissionInput,
  ): Promise<MissionOutcomeEvaluation> {
    const text = (input.interactionText || '').trim();
    const incomplete: MissionOutcomeEvaluation = {
      achieved: false,
      summary: 'Falta una confirmación verificable del contacto.',
      extractedData: {},
      followUpMessage: '¿Puedes confirmar los datos pendientes de la entrega?',
      usedLlm: false,
    };
    // Require direct evidence from the recipient. Never accept dates inferred
    // from a question, refusal, fallback model output or our own instructions.
    const normalized = spokenDigits(normalizeText(text));
    const uncertain = /[?¿]|\b(no|sin|nunca|quizas?|posible|pendiente|posiblemente|probablemente|tentativ[oa]|intentaremos|ocupado|buzon|cancel\w*|falta|dudo|podria|podriamos|tal vez|mas tarde|por confirmar|te aviso|a confirmar|reunion|sujet[oa]s? a|depende|suspend\w*|posterg\w*|anulad[oa]|creo|en caso de|ojala|puede que|estimad[oa] para)\b/;
    if (!text || uncertain.test(normalized) || /\bsi\s+\p{L}/iu.test(text)
      || /\b(?:o|aprox|aproximadamente|unas|unos|me equivoque|podrian|saldrian|serian|llegarian|salvo|a menos que)\b/.test(normalized)
      || /\b(?:manana|luego|despues) (?:te |les )?confirm/.test(normalized)) {
      return incomplete;
    }
    const evidence: Record<string, string> = {};
    const date = deliveryDate(text, input.referenceDate ?? evaluateWorkingHoursWindow(new Date()).localDate);
    const window = deliveryWindow(normalized);
    const quantities = [...normalized.matchAll(/(?<![\d.,-])\b(\d+(?:\.\d{3})*(?:,\d+)?)\s*(kg|ton|m3|m2|un|unidad|unidades|lt|sacos|cajas|wc)\b/g)];
    const [quantity] = quantities;
    if (quantities.length > 1 || (quantity && (!/[1-9]/.test(quantity[1]) ||
      /(?:\d+ (?:y|a)|[a-z]+ta y|ciento|cientos|mil) $/.test(normalized.slice(0, quantity.index))))) return incomplete;

    // Confirmation must apply to the shipment itself. Acknowledging an email
    // or confirming stock does not mean the truck has a date.
    const dispatch = /\b(?:despacharemos|entregaremos|confirm(?:o|amos|ad[oa]s?) (?:que )?(?:(?:hoy|manana) )?(?:el |la |un |una )?(?:despacho|entrega|llegada|llegan?|camion|salen?)|(?:despacho|entrega|llegada|camion) (?:parcial |total )?confirmad[oa])\b/.test(normalized);
    const arrival = dispatch && /\b(?:entreg\w*|llegada|llegan?)\b/.test(normalized);
    const stock = /\b(?:hay stock|stock (?:disponible|confirmado)|confirm(?:o|amos|ado) (?:el )?stock)\b/.test(normalized);
    if (!dispatch && !stock) return incomplete;
    evidence.compromiso = text;
    if (date && dispatch) {
      evidence.fecha_despacho = date.phrase;
      evidence.fecha_despacho_iso = date.iso;
      evidence.tipo_entrega = arrival ? 'llegada' : 'despacho';
      if (window) evidence.franja_horaria = window;
      if (arrival) {
        evidence.fecha_llegada = date.phrase;
        evidence.fecha_llegada_iso = date.iso;
      }
    }
    if (quantity) {
      evidence.cantidad_confirmada = quantity[0];
      evidence.unidad = quantity[2];
      if (stock) evidence.stock_confirmado = quantity[0];
      if (dispatch && /\bparcial\b/.test(normalized)) evidence.despacho_parcial = quantity[0];
    }
    const expected = input.expectedFields.length ? input.expectedFields : ['fecha_despacho', 'compromiso'];
    const directFields = ['fecha_despacho', 'fecha_despacho_iso', 'fecha_llegada', 'fecha_llegada_iso',
      'stock_confirmado', 'cantidad_confirmada', 'despacho_parcial', 'compromiso', 'franja_horaria', 'unidad', 'tipo_entrega'];
    if (expected.some(field => directFields.includes(field) && !evidence[field])) return incomplete;
    const result = (usedLlm: boolean): MissionOutcomeEvaluation => {
      if (!expected.every(field => Object.hasOwn(evidence, field) && evidence[field])) {
        return { ...incomplete, usedLlm, extractedData: evidence };
      }
      return {
        achieved: true,
        summary: `${input.contactName} confirmó por ${input.channel}: ${text.slice(0, 140)}`,
        extractedData: evidence,
        usedLlm,
      };
    };

    const model = this.getModel();
    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: MissionEvaluationSchema,
          prompt: [
            'Evalúa si la siguiente interacción logró el objetivo operativo solicitado por la constructora.',
            `Canal utilizado: ${input.channel}`,
            `Contacto: ${input.contactName}`,
            `Objetivo de la gestión: ${input.objective}`,
            `Datos esperados: ${input.expectedFields.join(', ') || 'fecha_despacho, compromiso'}`,
            'Transcripción o respuesta recibida:',
            '---',
            text,
            '---',
            'Reglas:',
            '- Marca "achieved": true SOLO si el contacto entregó una confirmación concreta (fecha/hora, stock validado, compromiso de entrega parcial o respuesta definitiva).',
            '- Si el contacto dijo que no sabe, que llamen después, no contestó o evadió el dato clave, marca "achieved": false y sugiere un "followUpMessage" corto.',
            '- Extrae los datos conseguidos en "extractedPairs" con nombres legibles en español (ej. fecha_despacho, cantidad_confirmada, compromiso).',
          ].join('\n'),
        });

        if (!object.achieved) return { ...incomplete, usedLlm: true };
        for (const { field, value } of object.extractedPairs) {
          if (expected.includes(field) && !Object.hasOwn(evidence, field)
            && !directFields.includes(field)
            && value && text.includes(value)) {
            evidence[field] = value;
          }
        }
        return result(true);
      } catch {
        this.logger.warn('Se evaluará la respuesta con los datos explícitos del contacto.');
      }
    }

    return result(false);
  }
}
