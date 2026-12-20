import OpenAI from 'openai';
import type { ChecklistItem } from './types';

export interface AiReplyAnalysis {
  intent: 'confirmed' | 'partial' | 'question' | 'blocked';
  liberatedItemIds: string[];
  blockedItemIds: string[];
  summaryNote: string;
  followUpReply: string;
  usedAi: boolean;
}

export async function analyzeContactReplyWithAI(params: {
  contactName: string;
  contactRole: string;
  projectName: string;
  taskTitle: string;
  taskZone: string;
  quantityNote?: string;
  plannedDate: string;
  originalPrompt: string;
  replyText: string;
  linkedItems: ChecklistItem[];
}): Promise<AiReplyAnalysis> {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  const itemIds = params.linkedItems.map((i) => i.id);

  if (apiKey && apiKey.length > 10) {
    try {
      const client = new OpenAI({
        apiKey,
        baseURL: process.env.OPENAI_BASE_URL || undefined,
      });

      const itemsContext = params.linkedItems
        .map((i) => `- id="${i.id}" | "${i.label}" | estado actual: ${i.status} | detalle: ${i.detail}`)
        .join('\n');

      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.15,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Eres Dextraba, un agente coordinador de planificación de obra (Last Planner System) en Chile.
Analiza la respuesta de WhatsApp o telefónica de un contacto sobre una o más restricciones de una partida.

Tu trabajo:
1. Determinar el intent:
   - "confirmed": confirma que TODOS los ítems consultados están listos / disponibles / aprobados.
   - "partial": confirma algunos ítems pero otros siguen pendientes o faltan (ej. "tengo los focos pero falta el fragüe").
   - "question": pide más contexto, cantidades, ubicación o aclaraciones sin confirmar todavía (ej. "pero tienes que decir cuántos").
   - "blocked": informa que NO está disponible, está atrasado o no llega a tiempo.
2. Indicar exactamente qué IDs de la lista de ítems quedan liberados ("liberatedItemIds") y cuáles quedan bloqueados ("blockedItemIds"). Si es "question", ambos arreglos deben ir vacíos [].
3. Escribir "summaryNote": resumen corto en español para el tablero de obra (máx 140 caracteres).
4. Escribir "followUpReply": respuesta natural, breve y profesional por WhatsApp en español de Chile para enviar al contacto:
   - Si es "question": responde con las cantidades exactas y contexto completo de la partida para que pueda confirmar.
   - Si es "partial": agradece lo confirmado y menciona exactamente qué queda pendiente.
   - Si es "confirmed": agradece y confirma que la restricción quedó liberada en Dextraba.
   - Si es "blocked": acusa recibo y avisa que se coordinará con proveedor/Jefatura.

Responde SOLO JSON válido con esta estructura exacta:
{
  "intent": "confirmed" | "partial" | "question" | "blocked",
  "liberatedItemIds": ["..."],
  "blockedItemIds": ["..."],
  "summaryNote": "...",
  "followUpReply": "..."
}`,
          },
          {
            role: 'user',
            content: `Obra: ${params.projectName}
Partida: ${params.taskTitle} (${params.taskZone}, ${params.quantityNote || '24 m²'}, inicio ${params.plannedDate})
Contacto: ${params.contactName} (${params.contactRole})
Mensaje que le enviamos: "${params.originalPrompt}"
Respuesta recibida del contacto: "${params.replyText}"

Ítems de restricción vinculados a este paso:
${itemsContext || '(sin ítems específicos)'}`,
          },
        ],
      });

      const raw = completion.choices[0]?.message?.content;
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AiReplyAnalysis>;
        const validIds = new Set(itemIds);
        const liberatedItemIds = Array.isArray(parsed.liberatedItemIds)
          ? parsed.liberatedItemIds.filter((id) => validIds.has(id))
          : [];
        const blockedItemIds = Array.isArray(parsed.blockedItemIds)
          ? parsed.blockedItemIds.filter((id) => validIds.has(id))
          : [];

        return {
          intent: parsed.intent || 'question',
          liberatedItemIds,
          blockedItemIds,
          summaryNote: parsed.summaryNote || `Respuesta de ${params.contactName}: "${params.replyText}"`,
          followUpReply:
            parsed.followUpReply ||
            `Gracias ${params.contactName}, registro tu respuesta en Dextraba.`,
          usedAi: true,
        };
      }
    } catch (err) {
      console.error('[AI Reply Analyzer] Error OpenAI:', err);
    }
  }

  // Minimal safe fallback only when OPENAI_API_KEY is missing or unreachable
  return {
    intent: 'question',
    liberatedItemIds: [],
    blockedItemIds: [],
    summaryNote: `Respuesta recibida de ${params.contactName}: "${params.replyText}" (requiere revisión).`,
    followUpReply: `Gracias ${params.contactName}, para ${params.taskTitle} (${params.taskZone}, ${params.quantityNote || '24 m²'}, inicio ${params.plannedDate}) necesitamos confirmar disponibilidad exacta de los insumos solicitados.`,
    usedAi: false,
  };
}
