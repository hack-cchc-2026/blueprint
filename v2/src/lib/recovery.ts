import OpenAI from 'openai';
import { dispatchAutomationStep } from './comms';
import type {
  AutomationChannel,
  AutomationFlow,
  AutomationStep,
  ChecklistItem,
  Contact,
  LookaheadTask,
  ProjectState,
} from './types';
import { getWaStatus } from './whatsapp';

export interface RecoveryOutcome {
  action: 'alternate_contact' | 'retry_channel' | 'escalate_chief' | 'none';
  newStep?: AutomationStep;
  newFlow?: AutomationFlow;
  detail: string;
}

function normalizeDigits(phone: string): string {
  const d = phone.replace(/[^\d]/g, '');
  if (d.startsWith('56')) return d;
  if (d.length === 9 && d.startsWith('9')) return `56${d}`;
  return d;
}

function isSelfWhatsApp(contact: Contact): boolean {
  const wa = getWaStatus();
  if (!wa.connectedPhone) return false;
  return normalizeDigits(contact.phone).slice(-8) === normalizeDigits(wa.connectedPhone).slice(-8);
}

function pickPreferredChannel(contact: Contact, preferred?: AutomationChannel): AutomationChannel {
  if (preferred === 'CALL') return 'CALL';
  if (isSelfWhatsApp(contact)) return 'CALL';
  return preferred || 'WHATSAPP';
}

async function generateRecoveryMessageWithAI(params: {
  projectName: string;
  taskTitle: string;
  plannedDate: string;
  failedContactName: string;
  failedContactRole: string;
  failureReason: string;
  nextContact: Contact;
  channel: AutomationChannel;
  action: 'alternate_contact' | 'retry_channel' | 'escalate_chief';
  blockedItems: ChecklistItem[];
}): Promise<string> {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  const itemsList = params.blockedItems.map((i) => i.label).join(', ');

  if (apiKey && apiKey.length > 10) {
    try {
      const client = new OpenAI({
        apiKey,
        baseURL: process.env.OPENAI_BASE_URL || undefined,
      });
      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'Eres Dextraba, agente autónomo de coordinación de obra en Chile. Redacta un mensaje breve, claro y concreto en español de Chile (máx 280 caracteres, sin markdown) para destrabar una restricción después de que un intento previo falló.',
          },
          {
            role: 'user',
            content: `Acción: ${params.action}. Canal: ${params.channel}. Obra: ${params.projectName}. Partida: ${params.taskTitle} (inicio ${params.plannedDate}). Destinatario: ${params.nextContact.name} (${params.nextContact.role}). Intento previo fallido con ${params.failedContactName} (${params.failedContactRole}): "${params.failureReason}". Restricciones bloqueadas: ${itemsList}.`,
          },
        ],
      });
      const text = completion.choices[0]?.message?.content?.trim();
      if (text) return text;
    } catch {
      // fallback below
    }
  }

  if (params.action === 'escalate_chief') {
    return `Escalamiento Dextraba (${params.projectName} · ${params.taskTitle}): no se logró destrabar "${itemsList}" tras gestionar con ${params.failedContactName} (${params.failureReason}). Se requiere decisión de Jefatura antes del ${params.plannedDate}.`;
  }
  if (params.action === 'retry_channel') {
    return `Hola ${params.nextContact.name}, reintentamos contacto desde Dextraba (${params.projectName}) por "${params.taskTitle}" (${params.plannedDate}). Necesitamos definir solución para: ${itemsList}.`;
  }
  return `Hola ${params.nextContact.name}, en obra ${params.projectName} (${params.taskTitle}, inicio ${params.plannedDate}) ${params.failedContactName} reportó impedimento ("${params.failureReason}") para: ${itemsList}. ¿Nos puedes ayudar con una alternativa?`;
}

/**
 * Agnostic recovery engine:
 * When an attempt to liberate a restriction fails (blocked reply, no response, or dispatch error),
 * it automatically decides the next recovery step:
 *  1) Contact an untried alternative person in the directory (matching role/category affinity), OR
 *  2) Retry the same contact via an alternate channel (WhatsApp <-> Call), OR
 *  3) Once recovery rounds are exhausted (or no alternative exists), escalate to the Project Chief (jefe_proyecto).
 *
 * It appends the recovery step directly into the active flow (visible live in Agente en vivo)
 * AND dispatches it autonomously.
 */
export async function triggerAgnosticRecovery(params: {
  state: ProjectState;
  flow: AutomationFlow;
  task: LookaheadTask;
  failedStep: AutomationStep;
  failureReason: string;
  blockedItems: ChecklistItem[];
  autoDispatch?: boolean;
}): Promise<RecoveryOutcome> {
  const { state, flow, task, failedStep, failureReason, blockedItems } = params;
  const now = new Date().toISOString();
  const maxRounds = flow.maxRecoveryRounds ?? 2;
  const currentRound = flow.recoveryRound ?? 0;

  // Avoid infinite loops if an escalation step itself already ran
  if (failedStep.channel === 'ESCALATE') {
    return { action: 'none', detail: 'Ya se encuentra en etapa de escalamiento a Jefatura.' };
  }

  const chief = state.contacts.find((c) => c.category === 'jefe_proyecto');
  const alreadyContactedIds = new Set(flow.steps.map((s) => s.contactId));

  // Role affinity table (agnostic to specific names — relies only on ContactRoleCategory)
  const primaryCategory = blockedItems[0]?.category || 'material';
  const rolePreference: Contact['category'][] =
    primaryCategory === 'material' || primaryCategory === 'herramienta'
      ? ['bodeguero', 'proveedor', 'obrero']
      : primaryCategory === 'prevencion' || primaryCategory === 'mano_obra'
        ? ['obrero', 'bodeguero', 'proveedor']
        : ['bodeguero', 'proveedor', 'obrero'];

  // Candidate 1: Untried non-chief contact with best role affinity
  let alternateContact: Contact | undefined;
  if (currentRound < maxRounds) {
    for (const roleCat of rolePreference) {
      const candidate = state.contacts.find(
        (c) =>
          c.category === roleCat &&
          c.id !== failedStep.contactId &&
          !alreadyContactedIds.has(c.id),
      );
      if (candidate) {
        alternateContact = candidate;
        break;
      }
    }
    // Fallback: any untried non-chief contact
    if (!alternateContact) {
      alternateContact = state.contacts.find(
        (c) =>
          c.category !== 'jefe_proyecto' &&
          c.id !== failedStep.contactId &&
          !alreadyContactedIds.has(c.id),
      );
    }
  }

  // Candidate 2: Retry same contact via alternate channel (e.g. if WhatsApp had no reply -> Call)
  const failedContact = state.contacts.find((c) => c.id === failedStep.contactId);
  const canRetryAlternateChannel =
    currentRound < maxRounds &&
    !alternateContact &&
    failedContact &&
    failedContact.category !== 'jefe_proyecto' &&
    !flow.steps.some(
      (s) =>
        s.contactId === failedContact.id &&
        s.channel !== failedStep.channel &&
        s.channel !== 'ESCALATE',
    );

  let action: RecoveryOutcome['action'] = 'escalate_chief';
  let targetContact: Contact | undefined = chief || state.contacts[0];
  let channel: AutomationChannel = 'ESCALATE';

  if (alternateContact) {
    action = 'alternate_contact';
    targetContact = alternateContact;
    channel = pickPreferredChannel(alternateContact, 'WHATSAPP');
  } else if (canRetryAlternateChannel && failedContact) {
    action = 'retry_channel';
    targetContact = failedContact;
    channel = failedStep.channel === 'WHATSAPP' ? 'CALL' : pickPreferredChannel(failedContact, 'WHATSAPP');
  } else if (chief) {
    // Check if we already escalated for this exact failure recently
    const alreadyEscalated = flow.steps.some(
      (s) => s.channel === 'ESCALATE' && s.status === 'waiting_reply',
    );
    if (alreadyEscalated) {
      return { action: 'none', detail: 'Ya existe un escalamiento activo a Jefatura.' };
    }
    action = 'escalate_chief';
    targetContact = chief;
    channel = 'ESCALATE';
  }

  if (!targetContact) {
    return { action: 'none', detail: 'No hay contactos disponibles para recuperación.' };
  }

  const message = await generateRecoveryMessageWithAI({
    projectName: state.project.name,
    taskTitle: task.title,
    plannedDate: task.plannedDate,
    failedContactName: failedStep.contactName,
    failedContactRole: failedStep.contactRole,
    failureReason,
    nextContact: targetContact,
    channel,
    action,
    blockedItems,
  });

  const nextRound = currentRound + 1;
  const newStep: AutomationStep = {
    id: `step-rec-${Date.now()}-${nextRound}`,
    order: flow.steps.length + 1,
    channel,
    contactId: targetContact.id,
    contactName: targetContact.name,
    contactRole: targetContact.role,
    phone: targetContact.phone,
    conditionLabel:
      action === 'alternate_contact'
        ? `Recuperación #${nextRound} · Contactar alternativa (${targetContact.role})`
        : action === 'retry_channel'
          ? `Recuperación #${nextRound} · Reintento por ${channel === 'CALL' ? 'Llamada' : 'WhatsApp'}`
          : `Escalamiento Final · Notificar a Jefe de Obra`,
    message,
    waitHours: action === 'escalate_chief' ? 1 : 2,
    targetChecklistItemIds: blockedItems.map((i) => i.id),
    status: 'pending',
  };

  flow.steps.push(newStep);
  flow.recoveryRound = nextRound;
  flow.status = 'waiting_reply';

  const labelAction =
    action === 'alternate_contact'
      ? `Contacto alternativo → ${targetContact.name} (${channel})`
      : action === 'retry_channel'
        ? `Reintento canal alternativo → ${targetContact.name} (${channel})`
        : `Escalamiento final a Jefe de Obra → ${targetContact.name}`;

  flow.logs.unshift({
    timestamp: now,
    text: `[AUTO-RECUPERACIÓN · Ronda ${nextRound}] Falló con ${failedStep.contactName} ("${failureReason}") → ${labelAction}.`,
    tone: action === 'escalate_chief' ? 'warn' : 'info',
  });

  if (params.autoDispatch !== false) {
    const dispatch = await dispatchAutomationStep(newStep, { flowId: flow.id });
    newStep.lastSentAt = now;
    newStep.externalRef = dispatch.externalRef;
    newStep.waDeepLink = dispatch.waDeepLink;
    newStep.status = dispatch.ok ? 'waiting_reply' : 'failed';
    flow.logs.unshift({
      timestamp: now,
      text: `[${channel}] ${dispatch.detail}`,
      tone: dispatch.ok ? 'success' : 'error',
    });
  }

  flow.updatedAt = now;
  return {
    action,
    newStep,
    detail: labelAction,
  };
}
