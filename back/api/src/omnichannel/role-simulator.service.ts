import { Injectable, Logger } from '@nestjs/common';
import { createAppModel } from '../ai/openai-model';
import { CONTACT_TYPE_LABELS, type ContactType } from '@destraba/shared';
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
}

export interface MissionOutcomeEvaluation {
  achieved: boolean;
  summary: string;
  extractedData: Record<string, string>;
  followUpMessage?: string;
  usedLlm: boolean;
}

function validDateEvidence(value: string): boolean {
  const first = value.split(/\s/)[0];
  if (!/^\d/.test(first)) return true;
  if (/^\d{4}-/.test(first)) return z.string().date().safeParse(first).success;
  const [day, month, year = '2000'] = first.split(/[/-]/);
  const iso = [year.length === 2 ? '20' + year : year, month.padStart(2, '0'), day.padStart(2, '0')];
  return z.string().date().safeParse(iso.join('-')).success;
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

    return {
      turns: [
        {
          role: 'assistant',
          text: `Hola ${persona.name}, te habla Destraba${input.projectName ? ` por ${input.projectName}` : ''}. ${input.objective || 'Te llamo para confirmar fecha y hora exacta de despacho pendiente.'}`,
        },
        {
          role: 'user',
          text: 'Hola, revisando programación acá en planta: podemos despachar una entrega parcial mañana a las 08:30 AM en primer turno y el saldo completo el jueves antes de las 11:00.',
        },
        {
          role: 'assistant',
          text: 'Excelente, dejo registrado el compromiso de entrega parcial mañana 08:30 AM y saldo jueves 11:00 para recepción en bodega. Muchas gracias, ¡chao!',
        },
      ],
      summary: `${persona.name} confirmó despacho parcial mañana 08:30 AM y entrega del saldo el jueves antes de las 11:00.`,
      endedReason: 'Objetivo conseguido y compromiso confirmado',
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
      replyText:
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
    const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const uncertain = /[?¿]|\b(no|sin|nunca|quizas|posible|pendiente|posiblemente|probablemente|tentativo|intentaremos|ocupado|buzon|cancelad[oa]|falta|dudo|podria|podriamos|tal vez|mas tarde|por confirmar|te aviso|a confirmar|si podemos|si hay|si llega|si consig|si todo|reunion)\b/;
    if (!text || uncertain.test(normalized) || /\b(?:manana|luego|despues) (?:te |les )?confirm/.test(normalized)) {
      return incomplete;
    }
    const evidence: Record<string, string> = {};
    const date = text.match(/\b(?:hoy|mañana|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{4}-\d{2}-\d{2})\b(?:\s+(?:a las\s+)?(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:am|pm|hrs))?)?/i);
    const quantity = text.match(/\b(?:\d{1,3}(?:[.,]\d{3})*|\d+)\s*(?:kg|ton|m3|m2|un|unidades|lt)\b/i);
    const arrival = /\b(?:entreg\w*|lleg\w*|recepcion)\b/.test(normalized);
    const dispatch = arrival || /\b(?:despach\w*|camion)\b/.test(normalized);
    const supply = dispatch || /\bstock\b/.test(normalized);
    const confirmed = /\b(?:confirmo|confirmamos|confirmad[oa]s?|comprometemos|despacharemos|entregaremos|podemos despachar|hay stock|stock disponible)\b/.test(normalized);
    if (!supply || !confirmed || (date && !validDateEvidence(date[0]))) return incomplete;
    evidence.compromiso = text.slice(0, 300);
    if (date && dispatch) evidence.fecha_despacho = date[0];
    if (date && arrival) evidence.fecha_llegada = date[0];
    if (quantity) evidence.cantidad_confirmada = quantity[0];
    if (quantity && /\bstock\b/.test(normalized)) evidence.stock_confirmado = quantity[0];
    if (quantity && /\bparcial\b/.test(normalized)) evidence.despacho_parcial = quantity[0];
    const expected = input.expectedFields.length ? input.expectedFields : ['fecha_despacho', 'compromiso'];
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
            && !['fecha_despacho', 'fecha_llegada', 'stock_confirmado', 'cantidad_confirmada', 'despacho_parcial'].includes(field)
            && value && text.includes(value)) {
            evidence[field] = value;
          }
        }
        return result(true);
      } catch (err) {
        this.logger.warn(
          `Fallback determinista en evaluación de misión: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return result(false);
  }
}
