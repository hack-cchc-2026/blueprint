import type {
  AgentMissionItem, AuthUser, AutomationCatalogResponse, AutomationRunResult,
  MissionAttemptItem, ProjectItem, SupplyCase, UpsertAutomationPayload,
} from './api';

export const supplyStages: Record<SupplyCase['stage'], string> = {
  CHECK_STOCK: 'Revisión de existencias', CONTACT_SUPPLIER: 'Consulta al proveedor',
  VALIDATE_COMMITMENT: 'Validación del compromiso', TRACK_RECEIPT: 'Recepción en bodega',
  VERIFY: 'Verificación de jefatura', CLOSED: 'Cerrada', REVIEW: 'Requiere revisión', CANCELLED: 'Cancelada',
};

export function supplyPreset(projectId: string): UpsertAutomationPayload {
  return {
    name: 'Coordinar faltantes de obra', projectId, continuous: true, enabled: false, respectWorkingHours: true,
    trigger: { id: 'shortage', type: 'WEEKLY_PLAN_SHORTAGE', params: { minShortageQty: 1 } },
    conditions: [],
    actions: [{
      id: 'delivery', type: 'AGENTIC_CONTACT_MISSION',
      params: {
        targetMode: 'PO_SUPPLIER_MATCH', contactType: 'SUPPLIER', slaMinutes: 15,
        channelLadder: ['CALL', 'ESCALATE_INTERNAL'], notifyChief: false,
      },
    }],
  };
}

export function canSchedule(user: AuthUser, projectId?: string | null) {
  return !!projectId && (user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER' ||
    user.projectRoles.some(r => r.projectId === projectId && r.role === 'SITE_ADMIN'));
}

export function canManageSupply(user: AuthUser, rule: UpsertAutomationPayload) {
  return canSchedule(user, rule.projectId) && (user.tenantRole !== 'MEMBER' ||
    !rule.actions.some(a => a.params.notifyChief === true));
}

export function canVerifyReceipt(user: AuthUser, item: SupplyCase) {
  return item.stage === 'VERIFY' && item.needsReceiptVerification === true &&
    user.projectRoles.some(r => r.projectId === item.projectId && (r.role === 'SITE_ADMIN' || r.role === 'SITE_CHIEF'));
}

export function commitmentFields(proposal?: SupplyCase['proposal']) {
  return proposal && !proposal.simulated ? { date:proposal.promisedDate, evidence:proposal.evidence } : {date:'',evidence:''};
}

export function proposalFor(cases: SupplyCase[], projectId: string, constraintId?: string | null) {
  if (!constraintId) return;
  const matches = cases.filter(c => c.projectId === projectId && c.constraintIds.includes(constraintId) &&
    c.proposal && c.stage === 'VALIDATE_COMMITMENT');
  if (matches.length !== 1) return;
  const { proposal, simulated } = matches[0];
  return proposal && simulated ? { ...proposal, simulated } : proposal ?? undefined;
}

export interface SupplyPreview { catalog: AutomationCatalogResponse; run: AutomationRunResult; project: ProjectItem }

export function samePreview(a: SupplyPreview, b: SupplyPreview) {
  const scope = ({ catalog, run, project }: SupplyPreview) => JSON.stringify([
    project.id, project.name, project.code, project.workingHoursJson,
    catalog.modes, catalog.senders, run.itemsMatched, run.supplyPreview, run.deferredByWorkingHours,
  ]);
  return scope(a) === scope(b);
}

export function maskPhone(value?: string | null) {
  const digits = value?.replace(/\D/g, '');
  return digits ? '••' + digits.slice(-4) : '';
}

const pending = (channel: string) => channel === 'CALL'
  ? 'Esperando el fin de la llamada' : 'Esperando confirmación de envío';

export function pendingMessage(mission: AgentMissionItem) {
  const last = mission.attempts.at(-1);
  if (mission.status === 'WAITING_REPLY' && last?.status === 'PENDING') return pending(last.channel);
}

const statuses: Record<string, string> = {
  QUEUED:'En cola', SENDING:'Envío en curso', REPLIED:'Respuesta recibida', SAFETY:'Alerta de seguridad',
  BALANCE:'Saldo actualizado', VERIFIED:'Recepción verificada', CORRECTION:'Respuesta corregida',
  OPT_OUT:'El destinatario pidió no recibir más comunicaciones', UNVERIFIED:'Falta respaldo',
  REPORT_DELIVERED:'WhatsApp entregado al jefe de obra', REPORT_READ:'WhatsApp leído por el jefe de obra',
  READ:'Leído', COMPLETED:'Completado', TIMEOUT:'Plazo vencido', INCOMPLETE:'Respuesta incompleta',
  CONFIRMED:'Confirmado', ACHIEVED:'Objetivo logrado', ESCALATED:'Escalado', CANCELLED:'Cancelado',
  REPORT_SENT: 'WhatsApp enviado al jefe de obra',
  REPORT_SIMULATED: 'WhatsApp simulado al jefe de obra',
  REPORT_FAILED: 'Falló el aviso al jefe de obra',
  REPORT_UNKNOWN: 'Aviso al jefe de obra sin confirmación de envío',
  WAITING_REPLY: 'Esperando respuesta', REPLIED_ACHIEVED: 'Respuesta confirmada',
  REPLIED_INCOMPLETE: 'Respuesta incompleta', FAILED: 'Falló el intento', SKIPPED: 'Canal omitido',
  NO_ANSWER: 'Sin respuesta', RETRIED: 'Reintentado', UNKNOWN: 'Sin confirmación',
  TASK_CREATED: 'Tarea creada', SIMULATED: 'Simulación', SENT: 'Enviado', DELIVERED: 'Entregado',
};

export function attemptText(attempt: Pick<MissionAttemptItem, 'status' | 'channelLabel'> & {channel:string}) {
  const { channel, status, channelLabel } = attempt;
  if (status.startsWith('REPORT_')) return statuses[status] ?? 'Aviso al jefe de obra pendiente';
  return [channelLabel, status === 'PENDING' ? pending(channel) : statuses[status] ?? status].join(' · ');
}
