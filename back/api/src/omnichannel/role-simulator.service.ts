import { Injectable, Logger } from '@nestjs/common';
import { createOpenAI } from '@ai-sdk/openai';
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

@Injectable()
export class RoleSimulatorService {
  private readonly logger = new Logger(RoleSimulatorService.name);

  constructor(private readonly prisma: PrismaService) {}

  private getModel() {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) return null;
    const baseURL = (process.env.OPENAI_BASE_URL || '').trim() || undefined;
    const provider = createOpenAI({ apiKey, baseURL });
    return provider(process.env.OPENAI_MODEL || 'gpt-4o-mini');
  }

  private async resolveRecipientPersona(tenantId: string, toPhone: string) {
    const cleaned = toPhone.replace(/[\s\-()]/g, '');
    const users = await this.prisma.user.findMany({
      where: { tenantId },
      include: { projectRoles: { include: { project: true } } },
    });

    const match = users.find((u) => {
      if (!u.phone) return false;
      const p = u.phone.replace(/[\s\-()]/g, '');
      return p === cleaned || p.endsWith(cleaned.slice(-8)) || cleaned.endsWith(p.slice(-8));
    });

    if (!match) {
      return {
        name: 'Contacto de Obra',
        roleSummary: 'Integrante de terreno en obra de construcción en Chile',
      };
    }

    const roles = match.projectRoles
      .map((r) => `${r.role} en ${r.project.name}`)
      .join(', ');

    return {
      name: match.fullName,
      roleSummary: roles || match.tenantRole,
    };
  }

  async simulateVoiceDialogue(input: SimulateCallInput): Promise<{
    turns: Array<{ role: 'assistant' | 'user'; text: string }>;
    summary: string;
    endedReason: string;
    usedLlm: boolean;
  }> {
    const persona = await this.resolveRecipientPersona(input.tenantId, input.toPhone);
    const model = this.getModel();

    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: SimulatedCallSchema,
          prompt: [
            'Simula una llamada telefónica realista, breve y natural en español chileno entre:',
            `1) "assistant": Asistente de voz autónomo de Destraba llamando por ${input.tenantName}${input.projectName ? ` (obra: ${input.projectName})` : ''}.`,
            `2) "user": ${persona.name} (${persona.roleSummary}), respondiendo desde terreno/bodega de forma realista y breve.`,
            `Objetivo de la llamada: ${input.objective || 'Confirmar estado operativo y posibles bloqueos en obra.'}`,
            'Reglas:',
            '- 4 a 6 turnos alternados comenzando por "assistant".',
            '- El "user" debe dar información concreta y realista según su rol (por ejemplo, si es bodeguero confirmar el stock físico en bodega y mencionar si falta pedir despacho de la OC; si es jefe de obra agradecer el aviso y confirmar prioridad).',
            '- En el último turno el usuario se despide ("chao", "gracias") o acuerda cierre y el asistente confirma brevemente antes de cortar.',
            '- Genera también un "summary" ejecutivo de 1-2 frases y "endedReason" breve.',
          ].join('\n'),
        });

        return {
          turns: object.turns,
          summary: object.summary,
          endedReason: object.endedReason,
          usedLlm: true,
        };
      } catch (err) {
        this.logger.warn(`Fallback en simulación de llamada LLM: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Deterministic fallback when OpenAI is unavailable
    return {
      turns: [
        {
          role: 'assistant',
          text: `Hola ${persona.name}, te habla el asistente de Destraba${input.projectName ? ` por ${input.projectName}` : ''}. ${input.objective || 'Te llamo para validar un requerimiento de la planificación semanal.'}`,
        },
        {
          role: 'user',
          text: 'Hola, acabo de revisar acá en terreno y efectivamente el saldo físico coincide con sistema; falta gestionar el despacho urgente con el proveedor.',
        },
        {
          role: 'assistant',
          text: 'Perfecto, dejo registrado el faltante confirmado y la alerta para coordinación de despacho. Muchas gracias, ¡chao!',
        },
      ],
      summary: `${persona.name} confirmó el faltante físico en terreno y la necesidad de gestionar despacho urgente.`,
      endedReason: 'Confirmación completada y despedida del contacto',
      usedLlm: false,
    };
  }

  async simulateWhatsappReply(input: SimulateWhatsappInput): Promise<{
    senderName: string;
    replyText: string;
    usedLlm: boolean;
  }> {
    const persona = await this.resolveRecipientPersona(input.tenantId, input.toPhone);
    const model = this.getModel();

    if (model) {
      try {
        const { object } = await generateObject({
          model,
          schema: SimulatedWhatsappReplySchema,
          prompt: [
            `Eres ${persona.name} (${persona.roleSummary}) en una constructora en Chile.`,
            'Acabas de recibir este mensaje de WhatsApp del asistente preventivo Destraba:',
            '---',
            input.outboundMessage,
            '---',
            'Responde como un mensaje real de WhatsApp (1 a 2 frases cortas, tono chileno profesional de obra, acusando recibo y diciendo qué acción tomarás o preguntando un dato concreto).',
          ].join('\n'),
        });

        return {
          senderName: persona.name,
          replyText: object.reply.trim(),
          usedLlm: true,
        };
      } catch (err) {
        this.logger.warn(`Fallback en simulación de respuesta WA LLM: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return {
      senderName: persona.name,
      replyText: 'Recibido, gracias por el aviso preventivo. Voy a revisar la OC con adquisiciones ahora mismo para no parar la partida.',
      usedLlm: false,
    };
  }
}
