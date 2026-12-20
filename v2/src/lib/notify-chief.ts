import type { AutomationFlow, LookaheadTask, ProjectState } from './types';
import { sendLiveWhatsAppMessage } from './whatsapp';

export async function notifyChiefSummary(params: {
  state: ProjectState;
  task: LookaheadTask;
  flow: AutomationFlow;
  triggerContactId: string;
  reason: 'all_liberated' | 'blocker_confirmed';
  detail: string;
}): Promise<void> {
  const claudio = params.state.contacts.find((c) => c.category === 'jefe_proyecto');
  if (!claudio) return;

  // Avoid sending a duplicate summary to Claudio if Claudio himself just replied on WhatsApp
  if (params.triggerContactId === claudio.id && params.reason === 'blocker_confirmed') {
    return;
  }

  const okCount = params.task.checklist.filter((c) => c.status === 'ok').length;
  const total = params.task.checklist.length;
  const pendingItems = params.task.checklist
    .filter((c) => c.status !== 'ok')
    .map((c) => c.label);

  const text =
    params.reason === 'all_liberated'
      ? `✅ Resumen Dextraba (${params.state.project.name}): "${params.task.title}" (${params.task.ganttCode || 'Lookahead'}) quedó 100% LIBERADA (${okCount}/${total}). Lista para partir el lunes ${params.task.plannedDate}.`
      : `⚠️ Alerta Dextraba (${params.state.project.name}): "${params.task.title}" (${params.task.ganttCode || 'Lookahead'}) tiene traba confirmada (${okCount}/${total} liberadas). Detalle: ${params.detail}. Pendientes: ${pendingItems.slice(0, 3).join('; ')}.`;

  const res = await sendLiveWhatsAppMessage(claudio.phone, text, claudio.name);
  const now = new Date().toISOString();
  params.flow.logs.unshift({
    timestamp: now,
    text: res.sent
      ? `[Resumen Jefatura] WhatsApp ejecutivo enviado a ${claudio.name} (${claudio.phone}).`
      : `[Resumen Jefatura] Preparado para ${claudio.name}: ${params.reason === 'all_liberated' ? '100% liberada' : 'traba confirmada'}.`,
    tone: res.sent ? 'success' : 'info',
  });
}
