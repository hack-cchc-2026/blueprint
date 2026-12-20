import { request, type AuthUser } from './api';

export interface HseAlert {
  id: string;
  constraintId?: string | null;
  lookaheadConstraintId?: string | null;
  projectId: string | null;
  projectName: string | null;
  folio: string;
  source: 'WEB' | 'WHATSAPP' | 'AUTOMATION';
  front: string;
  description: string;
  reporterName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  createdAt: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolution: string | null;
}

export interface HseDraft {
  projectId?: string;
  constraintId?: string;
  lookaheadConstraintId?: string;
  front?: string;
  description?: string;
}

export function openHseReport(draft: HseDraft = {}) {
  window.dispatchEvent(new CustomEvent('destraba:report-hse', { detail: draft }));
}

export function canReportHse(user: AuthUser, projectId?: string | null) {
  return user.tenantRole !== 'MEMBER' || canSignHse(user, projectId);
}

export function canSignHse(user: AuthUser, projectId?: string | null) {
  return user.projectRoles.some(role =>
    (projectId === undefined || role.projectId === projectId) && ['SITE_ADMIN', 'HSE_OFFICER'].includes(role.role));
}

export function canResolveHse(user: AuthUser, alert: HseAlert) {
  return alert.constraintId || alert.lookaheadConstraintId
    ? canSignHse(user, alert.projectId) : canReportHse(user, alert.projectId);
}

const endpoint = '/events/hse';
export const hseApi = {
  list: () => request<HseAlert[]>(endpoint, { cache: 'no-store' }),
  publish: (body: HseDraft & Required<Pick<HseDraft, 'front' | 'description' | 'projectId'>> & {
    assigneeId: string; constraintId?: string; requestId: string;
  }) => request<HseAlert>(endpoint, { method: 'POST', body: JSON.stringify(body) }),
  acknowledge: (id: string) => request<HseAlert>(endpoint + '/' + encodeURIComponent(id) + '/ack', { method: 'POST' }),
  resolve: (id: string, reason: string) => request<HseAlert>(endpoint + '/' + encodeURIComponent(id) + '/resolve',
    { method: 'POST', body: JSON.stringify({ reason }) }),
};
