import type { SavedPlan, Publication } from '@shared/planning/publication';

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1';

export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  defaultCurrency: string;
  corporateFixedHrMonthlyClp?: number;
}

export interface ProjectRoleItem {
  projectId: string;
  projectName?: string;
  projectCode?: string;
  role: string;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  tenantRole: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
  tenant: TenantInfo;
  projectRoles: ProjectRoleItem[];
}

export interface WorkingHours {
  timezone: string;
  days: string[];
  start: string;
  end: string;
  holidays: string[];
}

export interface DispatchRecipient {
  previewVersion: string;
  contactId: string;
  name: string;
  phone: string;
  message: string;
  transportMode: 'real' | 'sim';
}

export type DispatchPreview = { recipient: DispatchRecipient; reason?: never } | { recipient?: never; reason: string };

export type MaterialReceipt = {
  quantity: number;
  material: { kind: 'new'; sku: string; name: string; unit: string }
    | { kind: 'existing'; resourceId: string };
};

type BuildingInput = { code: string; name: string; floors: number };

export interface ErpPreview {
  source: string;
  queriedAt: string;
  units?: Array<{ buildingCode: string; floor: number; code: string; sku: string }>;
  projectId: string;
  items: Array<{ sku: string; name: string; unit: string; availableQty: number }>;
  orders: Array<{
    poNumber: string;
    supplierName: string;
    sku: string;
    orderedQty: number;
    receivedQty: number;
    remainingQty: number;
  }>;
  shortages: Array<{
    wbsCode: string;
    materialName: string;
    unit: string;
    requiredQty: number;
    availableQty: number;
    shortageQty: number;
    poNumber: string | null;
  }> | null;
  unmatched: Array<{ wbsCode: string; materialName: string }> | null;
}

export interface ProjectItem {
  id: string;
  erpName?: string;
  updatedAt: string;
  code: string;
  name: string;
  location?: string | null;
  siteFixedDailyClp: number;
  workingHoursJson: Partial<WorkingHours>;
  buildings: Array<BuildingInput & { id: string; status: string; createdAt: string; updatedAt: string }>;
  resources?: Array<{ id: string; sku: string; name: string; unit: string }>;
  budgetAccounts: Array<{
    id: string;
    code: string;
    accountType: string;
    budgetClp: number | null;
    committedClp: number | null;
    spentClp: number | null;
  }>;
  stocks: Array<{
    id: string;
    onHandQty: number;
    reservedQty: number;
    availableQty: number;
    resource: { id: string; sku: string; name: string; resourceType: string; unit: string };
  }>;
  purchaseOrders: Array<{
    id: string;
    poNumber: string;
    supplierName: string;
    orderedQty: number;
    dispatchedQty: number;
    remainingQty: number;
    dispatchRequested: boolean;
    dispatchWaStatus: 'PENDING' | 'FAILED' | 'UNKNOWN' | 'SENT' | null;
    status: string;
    resource: { id: string; name: string; unit: string };
  }>;
}

export interface UserNotificationRule {
  eventType: 'HSE_CRITICAL' | 'STOCK_SHORTAGE' | 'SCHEDULE_BLOCKER' | 'DECISION_APPROVED';
  channel: 'WHATSAPP' | 'CALL';
  enabled: boolean;
}

export interface TenantUserItem {
  rolesVersion: number;
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  tenantRole: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
  isActive: boolean;
  projectRoles: ProjectRoleItem[];
  notificationRules?: UserNotificationRule[];
}

export interface WaStatusResponse {
  transportMode: 'real' | 'sim';
  status: string;
  canLink: boolean;
  canSend: boolean;
  qrDataUrl: string | null;
  info: { pushname?: string; number?: string; reason?: string } | null;
  updatedAt: string | null;
}

export interface WaMediaInfo {
  kind: 'image' | 'audio' | 'document';
  mimetype: string;
  filename: string;
  filesize: number;
  caption?: string;
  aiText?: string;
  aiStatus: 'COMPLETED' | 'SKIPPED' | 'FAILED';
  aiModel?: string;
}

export interface WaMessageItem {
  projectId?: string | null;
  id: string;
  channel: string;
  senderRef: string;
  extractedJson?: {
    chatName?: string;
    chatId?: string;
    direction?: 'inbound' | 'outbound';
    simulated?: boolean;
    to?: string;
    media?: WaMediaInfo;
  } | null;
  senderName: string | null;
  rawText: string;
  capturedAt: string;
}

// Credentials rotate together. Only an explicit login can change the page's identity.
const SESSION_KEY = 'destraba_session';
type Session = { id: string; accessToken: string; refreshToken: string };

function readSession(): Session | null {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return value?.id && value.accessToken && value.refreshToken ? value : null;
  } catch {
    return null;
  }
}

let pageId = readSession()?.id;
let lifetime = new AbortController();
let renewal: { token: string; result: Promise<string | null> } | undefined;

function currentSession() {
  const session = readSession();
  if (session?.id !== pageId) {
    lifetime.abort();
    throw new Error('La sesión cambió en otra pestaña.');
  }
  return session;
}

if (typeof window !== 'undefined') {
  localStorage.removeItem('destraba_access_token');
  localStorage.removeItem('destraba_refresh_token');
  const synchronize = () => {
    if (readSession()?.id !== pageId) {
      lifetime.abort();
      window.location.reload();
    }
  };
  window.addEventListener('storage', synchronize);
  window.addEventListener('pageshow', synchronize);
}

export function getAccessToken(): string | null {
  return currentSession()?.accessToken ?? null;
}

function changeSession(id?: string) {
  lifetime.abort();
  lifetime = new AbortController();
  renewal = undefined;
  pageId = id;
}

export function setTokens(accessToken: string, refreshToken: string) {
  currentSession();
  const id = crypto.randomUUID();
  localStorage.setItem(SESSION_KEY, JSON.stringify({ id, accessToken, refreshToken }));
  changeSession(id);
}

export function clearTokens() {
  if (readSession()?.id !== pageId) return;
  localStorage.removeItem(SESSION_KEY);
  changeSession();
}

// The backend consumes each refresh token once, even across different tabs.
async function renewAccess(session: Session, signal: AbortSignal): Promise<string | null> {
  const renew = () => rotateTokens(session, signal);
  return globalThis.navigator?.locks
    ? navigator.locks.request('destraba-refresh', renew)
    : renew();
}

async function rotateTokens(session: Session, signal: AbortSignal) {
  signal.throwIfAborted();
  const latest = currentSession();
  if (latest?.refreshToken !== session.refreshToken) return latest?.accessToken ?? null;
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
    signal,
  });
  const renewed = res.ok ? await res.json() : null;
  signal.throwIfAborted();
  const current = currentSession();
  if (current?.refreshToken !== session.refreshToken) return current?.accessToken ?? null;
  if (!renewed) {
    if (res.status === 401) {
      clearTokens();
      if (typeof window !== 'undefined') window.location.reload();
    }
    return null;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    id: session.id, accessToken: renewed.accessToken, refreshToken: renewed.refreshToken,
  }));
  return renewed.accessToken as string;
}

async function fetchAuthorized(path: string, options: RequestInit = {}, defaultHeaders: Record<string, string> = {}): Promise<{ res: Response; signal: AbortSignal }> {
  const session = currentSession();
  const signal = options.signal ? AbortSignal.any([options.signal, lifetime.signal]) : lifetime.signal;
  const headers = { ...defaultHeaders, ...options.headers };
  const send = (token?: string) => {
    signal.throwIfAborted();
    currentSession();
    return fetch(`${API_BASE}${path}`, {
      ...options, signal,
      headers: { ...headers, ...(token && { Authorization: `Bearer ${token}` }) },
    });
  };
  let res = await send(session?.accessToken);
  if (res.status === 401 && session && (!path.startsWith('/auth/') || path === '/auth/me')) {
    signal.throwIfAborted();
    const current = currentSession();
    let access = current?.accessToken;
    if (current?.refreshToken === session.refreshToken) {
      if (renewal?.token !== session.refreshToken) {
        const result = renewAccess(session, lifetime.signal).finally(() => {
          if (renewal?.result === result) renewal = undefined;
        });
        renewal = { token: session.refreshToken, result };
      }
      access = (await renewal.result) ?? undefined;
    }
    if (access) res = await send(access);
  }
  return { res, signal };
}

// Native EventSource cannot set an Authorization header. Reconnect through
// fetchAuthorized so a stream ending at JWT expiry uses the normal token rotation.
export function subscribeToEvents(onMessage: (data: string) => void) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, lifetime.signal]);
  let retry: ReturnType<typeof setTimeout> | undefined;
  async function connect() {
    if (signal.aborted) return;
    try {
      const { res } = await fetchAuthorized('/events/stream', { signal, headers: { Accept: 'text/event-stream' } });
      if (res.status === 401 || res.status === 403) return;
      if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
        throw new Error('No se pudo abrir el canal de eventos.');
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += value;
        const frames = pending.split(/\r?\n\r?\n/);
        pending = frames.pop() ?? '';
        for (const frame of frames) {
          const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart()).join('\n');
          if (data && !signal.aborted) onMessage(data);
        }
      }
    } catch {
      // Network loss is transient. Logout and unmount cancel both reads and retries.
    }
    if (!signal.aborted) retry = setTimeout(connect, 2000);
  }
  void connect();
  return () => { controller.abort(); clearTimeout(retry); };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  // The browser sets the multipart boundary when sending FormData.
  const headers = options.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' };
  const { res, signal } = await fetchAuthorized(path, options, headers);
  const data = res.ok ? await res.json() : await res.json().catch(() => ({}));
  signal.throwIfAborted();
  currentSession();
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new ApiError(message || 'No se pudo completar la solicitud.', res.status);
  }
  return data as T;
}

async function requestBlob(path: string, options: RequestInit = {}): Promise<Blob> {
  const { res, signal } = await fetchAuthorized(path, options);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    signal.throwIfAborted();
    currentSession();
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(message || 'No se pudo descargar el archivo.');
  }
  const blob = await res.blob();
  signal.throwIfAborted();
  currentSession();
  return blob;
}

export const api = {
  health: () => request<{ demo: boolean }>('/health'),
  publish: (projectId: string, plan: Publication & { expectedVersion: number }) =>
    request<{ version: number }>('/planning/projects/' + projectId + '/plans', {
      method: 'POST', body: JSON.stringify(plan),
    }),
  login: (email: string, password: string) =>
    request<{ accessToken: string; refreshToken: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  registerTenant: (payload: {
    companyName: string;
    companySlug: string;
    fullName: string;
    email: string;
    password: string;
    initialProjectName?: string;
  }) =>
    request<{ accessToken: string; refreshToken: string; user: AuthUser }>('/auth/register-tenant', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () =>
    request<{ ok: boolean }>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: currentSession()?.refreshToken }),
    }),
  me: () => request<AuthUser>('/auth/me'),
  listProjects: () => request<ProjectItem[]>('/projects'),
  erpPreview: (projectId: string, file: File | null, signal: AbortSignal) => {
    const body = new FormData();
    if (file) body.append('file', file);
    return request<ErpPreview>(`/projects/${encodeURIComponent(projectId)}/erp/preview`, {
      method: 'POST', body, signal,
    });
  },
  createProject: (payload: { code: string; name: string; location?: string; siteFixedDailyClp: number }) =>
    request<ProjectItem>('/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (projectId: string, payload: Pick<ProjectItem, 'name' | 'siteFixedDailyClp'>, expectedUpdatedAt?: string) =>
    request('/projects/' + projectId, { method: 'PATCH', body: JSON.stringify({ ...payload, expectedUpdatedAt }) }),
  updateBuilding: (projectId: string, buildingId: string, payload: BuildingInput, expectedUpdatedAt?: string) =>
    request(`/projects/${projectId}/buildings/${buildingId}`, {
      method: 'PATCH', body: JSON.stringify({ ...payload, expectedUpdatedAt }),
    }),
  deleteBuilding: (projectId: string, buildingId: string, expectedUpdatedAt?: string) => {
    const query = expectedUpdatedAt ? '?expectedUpdatedAt=' + encodeURIComponent(expectedUpdatedAt) : '';
    return request(`/projects/${projectId}/buildings/${buildingId}${query}`, { method: 'DELETE' });
  },
  addBuilding: (projectId: string, payload: BuildingInput) =>
    request('/projects/' + projectId + '/buildings', { method: 'POST', body: JSON.stringify(payload) }),
  receiveMaterial: (projectId: string, payload: MaterialReceipt, idempotencyKey?: string) =>
    request(`/projects/${projectId}/material-receipts`, {
      method: 'POST', body: JSON.stringify({ ...payload, idempotencyKey }),
    }),
  dispatchPreview: (projectId: string, orderId: string) =>
    request<DispatchPreview>(`/projects/${projectId}/purchase-orders/${orderId}/dispatch-preview`),
  requestDispatch: (projectId: string, orderId: string, expectedRemainingQty: number, recipient?: DispatchRecipient) =>
    request<{ status: 'INTERNAL' | 'SIMULATED' | 'PENDING' | 'UNKNOWN' }>(
      `/projects/${projectId}/purchase-orders/${orderId}/dispatch-request`, {
        method: 'PATCH',
        body: JSON.stringify({ expectedRemainingQty, whatsapp: recipient && {
          contactId: recipient.contactId, phone: recipient.phone,
          previewVersion: recipient.previewVersion,
          message: recipient.message, transportMode: recipient.transportMode,
        } }),
      }),
  updateWorkingHours: (projectId: string, payload: Partial<WorkingHours>, expectedUpdatedAt?: string) =>
    request('/projects/' + projectId + '/working-hours', {
      method: 'PATCH', body: JSON.stringify({ ...payload, expectedUpdatedAt }),
    }),
  listUsers: () => request<TenantUserItem[]>('/users'),
  createUser: (payload: {
    fullName: string;
    email: string;
    password: string;
    phone?: string;
    tenantRole: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
    projectAssignments: Array<{ projectId: string; role: string }>;
  }) => request('/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUserRoles: (
    userId: string,
    payload: {
      expectedRolesVersion?: number;
      tenantRole?: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
      isActive?: boolean;
      phone?: string | null;
      projectAssignments?: Array<{ projectId: string; role: string }>;
    },
  ) => request(`/users/${userId}/roles`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateUserNotifications: (
    userId: string,
    rules: Array<{
      eventType: 'HSE_CRITICAL' | 'STOCK_SHORTAGE' | 'SCHEDULE_BLOCKER' | 'DECISION_APPROVED';
      channel: 'WHATSAPP' | 'CALL';
      enabled: boolean;
    }>,
  ) =>
    request<{ ok: boolean; notificationRules: UserNotificationRule[] }>(
      `/users/${userId}/notifications`,
      { method: 'PATCH', body: JSON.stringify({ rules }) },
    ),
  waStatus: (signal?: AbortSignal) => request<WaStatusResponse>('/whatsapp/status', { signal }),
  waMessages: (signal?: AbortSignal) => request<WaMessageItem[]>('/whatsapp/messages', { signal }),
  waMediaBlob: (eventId: string, signal?: AbortSignal) =>
    requestBlob(`/whatsapp/messages/${encodeURIComponent(eventId)}/media`, { signal }),
  waSendStatus: (jobId: string, signal?: AbortSignal) =>
    request<{ status: 'SENT' | 'FAILED' | 'PENDING' }>(`/whatsapp/send/${jobId}`, { signal }),
  waSend: (to: string, message: string, projectId?: string, transportMode?: 'real' | 'sim') =>
    request<{ queued: boolean; jobId: string }>('/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ to, message, projectId, transportMode }),
    }),
  aiStatus: () => request<{ configured: boolean; provider: string; model: string }>('/ai/status'),
  aiAsk: (question: string, projectId?: string) =>
    request<{
      answer: string;
      model: string;
      contextProjectCount: number;
      citations?: Array<{
        label: string;
        path: string;
        section: 'planning' | 'decisions' | 'control';
        detail: string;
      }>;
      vectorMatches?: Array<{
        sourceType: string;
        title: string;
        similarity: number;
        excerpt: string;
      }>;
    }>('/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ question, projectId }),
    }),
  aiClassify: (text: string) =>
    request<{
      model: string;
      classification: {
        category4m: string;
        isHseCritical: boolean;
        summary: string;
        suggestedAction: string;
      };
    }>('/ai/classify', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  voiceStatus: () =>
    request<{
      configured: boolean;
      transportMode?: 'real' | 'sim';
      openaiConfigured: boolean;
      accountSid: string | null;
      twimlAppSid: string | null;
      phoneNumber: string | null;
      publicBaseUrl: string | null;
      incomingWebhookUrl: string;
      mediaStreamUrl: string;
      realtimeModel: string;
      recentCalls: Array<{
        id: string;
        tenantName: string;
        projectName?: string;
        objective?: string;
        voice: string;
        direction: 'outbound' | 'inbound';
        to: string;
        from: string;
        callSid?: string;
        streamSid?: string;
        status: string;
        summary?: string;
        endedReason?: string;
        createdAt: string;
        endedAt?: string;
        transcript: Array<{
          role: 'user' | 'assistant';
          text: string;
          timestamp: string;
        }>;
        logs: Array<{
          timestamp: string;
          source: 'twilio' | 'openai' | 'system';
          event: string;
          detail?: string;
        }>;
      }>;
    }>('/voice/status'),
  voiceCall: (payload: {
    transportMode?: 'real' | 'sim';
    to: string;
    projectId?: string;
    objective?: string;
    voice?: string;
  }) =>
    request<{
      id: string;
      callSid?: string;
      status: string;
      to: string;
      from: string;
      createdAt: string;
    }>('/voice/call', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  voiceHangup: (id: string) =>
    request<{ id: string; status: string }>(`/voice/calls/${id}/hangup`, {
      method: 'POST',
    }),
  voiceSetMode: (mode: 'real' | 'sim') =>
    request<{ transportMode: 'real' | 'sim' }>('/voice/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  waSetMode: (mode: 'real' | 'sim') =>
    request<{ transportMode: 'real' | 'sim' }>('/whatsapp/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  listWeeklyAlerts: (projectId?: string) =>
    request<WeeklyUploadRecord[]>(
      `/planning/weekly/alerts${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
    ),
  listLookaheadTemplates: () =>
    request<LookaheadChecklistTemplate[]>('/planning/lookahead/templates'),
  getLookaheadSampleCsv: (startDate?: string) =>
    request<{ filename: string; csv: string }>(
      `/planning/lookahead/sample-csv${startDate ? `?startDate=${encodeURIComponent(startDate)}` : ''}`,
    ),
  getLookaheadDirectory: (projectId: string) =>
    request<LookaheadDirectoryResponse>(
      `/planning/lookahead/directory?projectId=${encodeURIComponent(projectId)}`,
    ),
  listLookaheadPlans: (projectId?: string, buildingId?: string) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set('projectId', projectId);
    if (buildingId) qs.set('buildingId', buildingId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<LookaheadPlanRecord[]>(`/planning/lookahead/plans${suffix}`);
  },
  getLookaheadPlan: (planId: string) =>
    request<LookaheadPlanRecord>(`/planning/lookahead/plans/${encodeURIComponent(planId)}`),
  getLookaheadControlSummary: (params: {
    projectId: string;
    buildingId?: string;
    planId?: string;
  }) => {
    const qs = new URLSearchParams({ projectId: params.projectId });
    if (params.buildingId) qs.set('buildingId', params.buildingId);
    if (params.planId) qs.set('planId', params.planId);
    return request<LookaheadControlSummary>(`/planning/lookahead/control?${qs.toString()}`);
  },
  createBathroomDemoPlan: (
    projectId: string,
    options?: { buildingId?: string; startDate?: string; endDate?: string; title?: string },
  ) =>
    request<LookaheadPlanRecord>('/planning/lookahead/demo-bathroom', {
      method: 'POST',
      body: JSON.stringify({ projectId, ...options }),
    }),
  uploadLookaheadPlan: async (
    projectId: string,
    file: File,
    options?: { buildingId?: string; startDate?: string; endDate?: string; title?: string },
  ) => {
    const form = new FormData();
    form.append('projectId', projectId);
    if (options?.buildingId) form.append('buildingId', options.buildingId);
    if (options?.startDate) form.append('startDate', options.startDate);
    if (options?.endDate) form.append('endDate', options.endDate);
    if (options?.title) form.append('title', options.title);
    form.append('file', file);
    const { res, signal } = await fetchAuthorized('/planning/lookahead/upload', {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let message = 'No se pudo procesar la planificación.';
      try {
        const parsed = JSON.parse(text) as { message?: string | string[] };
        if (Array.isArray(parsed.message)) message = parsed.message.join('. ');
        else if (parsed.message) message = parsed.message;
      } catch {
        if (text) message = text;
      }
      throw new Error(message);
    }
    void signal;
    return (await res.json()) as LookaheadPlanRecord;
  },
  activateLookaheadPlan: (planId: string) =>
    request<{ plan: LookaheadPlanRecord; launchedCount: number }>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/activate`,
      { method: 'POST' },
    ),
  triggerLookaheadWeeklyCheckin: (planId: string, weekNumber?: number) =>
    request<{ plan: LookaheadPlanRecord; messageSent: string; targetName: string }>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/weekly-checkin`,
      {
        method: 'POST',
        body: JSON.stringify({ weekNumber }),
      },
    ),
  updateLookaheadTaskMode: (
    planId: string,
    taskId: string,
    executionMode: LookaheadExecutionMode,
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/mode`,
      {
        method: 'PATCH',
        body: JSON.stringify({ executionMode }),
      },
    ),
  updateLookaheadTaskCompletion: (
    planId: string,
    taskId: string,
    body: {
      completionStatus: LookaheadTaskCompletionStatus;
      delayReason?: string;
      moveToNextWeek?: boolean;
    },
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/completion`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    ),
  createLookaheadTaskAutomation: (
    planId: string,
    taskId: string,
    body: {
      constraintId?: string;
      name?: string;
      objectivePrompt?: string;
      channels?: LookaheadTaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      expectedFields?: string[];
      executionOwner?: LookaheadTaskAutomationOwner;
      generateWithAi?: boolean;
    },
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/automations`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  updateLookaheadTaskAutomation: (
    planId: string,
    taskId: string,
    autoId: string,
    body: {
      name?: string;
      description?: string;
      enabled?: boolean;
      executionOwner?: LookaheadTaskAutomationOwner;
      channels?: LookaheadTaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      objectivePrompt?: string;
      expectedFields?: string[];
      schedulePolicy?: LookaheadTaskAutomationSchedule;
    },
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/automations/${encodeURIComponent(autoId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    ),
  runLookaheadTaskAutomation: (planId: string, taskId: string, autoId: string) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/automations/${encodeURIComponent(autoId)}/run`,
      { method: 'POST' },
    ),
  advanceLookaheadTaskAutomation: (
    planId: string,
    taskId: string,
    autoId: string,
    body: {
      action: 'SIMULATE_CONTACT_REPLY' | 'NO_ANSWER_NEXT_CHANNEL';
      replyText?: string;
    },
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/automations/${encodeURIComponent(autoId)}/advance`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  resolveLookaheadConstraint: (
    planId: string,
    taskId: string,
    constraintId: string,
    released = true,
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/constraints/${encodeURIComponent(constraintId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ released }),
      },
    ),
  suggestLookaheadConstraints: (planId: string, taskId: string) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/suggest`,
      { method: 'POST' },
    ),
  addLookaheadConstraint: (
    planId: string,
    taskId: string,
    body: {
      category: LookaheadConstraintCategory;
      title: string;
      detail?: string;
      materialQuery?: string;
      requiredQty?: number;
      unit?: string;
      saveToTemplate?: boolean;
      createAutomation?: boolean;
      generateAutomationWithAi?: boolean;
    },
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/constraints`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  reviewLookaheadConstraint: (
    planId: string,
    taskId: string,
    constraintId: string,
    decision: 'APPROVE' | 'REJECT',
    saveToTemplate = true,
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/constraints/${encodeURIComponent(constraintId)}/review`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, saveToTemplate }),
      },
    ),
  triggerLookaheadUnblock: (
    planId: string,
    taskId: string,
    constraintId: string,
    action: LookaheadUnblockAction,
  ) =>
    request<LookaheadPlanRecord>(
      `/planning/lookahead/plans/${encodeURIComponent(planId)}/tasks/${encodeURIComponent(taskId)}/constraints/${encodeURIComponent(constraintId)}/unblock`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      },
    ),
  uploadWeeklyPlan: async (projectId: string, file: File, autoDispatch: boolean) => {
    const form = new FormData();
    form.append('projectId', projectId);
    form.append('autoDispatch', String(autoDispatch));
    form.append('file', file);
    const { res, signal } = await fetchAuthorized('/planning/weekly/upload', {
      method: 'POST',
      body: form,
    });
    const data = res.ok ? await res.json() : await res.json().catch(() => ({}));
    signal.throwIfAborted();
    currentSession();
    if (!res.ok) {
      const msg = Array.isArray(data.message) ? data.message.join(', ') : data.message;
      throw new Error(msg || 'No se pudo procesar la planificación semanal.');
    }
    return data as WeeklyUploadRecord;
  },
  executeWeeklyAlertAction: (
    alertId: string,
    action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager' | 'approve' | 'dismiss',
  ) =>
    request<AlertActionLog>(`/planning/weekly/alerts/${encodeURIComponent(alertId)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  planningPortfolio: () => request<RealPlanningProject[]>('/planning/portfolio'),
  planningProject: (projectId: string) =>
    request<RealPlanningProject>(`/planning/projects/${encodeURIComponent(projectId)}`),
  planningSimulate: (
    projectId: string,
    payload: { constraintId: string; costClp: string; recoverDays: number },
  ) =>
    request<{ projectId: string; scenario: RealScenario; revision: string }>(
      `/planning/projects/${encodeURIComponent(projectId)}/simulate`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  planningDecide: (
    projectId: string,
    payload: {
      constraintId: string;
      costClp: string;
      recoverDays: number;
      title?: string;
      idempotencyKey: string;
      expectedRevision: string;
      status: 'APPROVED' | 'REJECTED';
    },
  ) =>
    request<RealPlanningProject & { receipt: { id: string; folio: string } }>(
      `/planning/projects/${encodeURIComponent(projectId)}/decisions`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  recentHseAlerts: () => request<LiveHseEvent[]>('/events/hse'),
  dismissHseAlert: (id: string) =>
    request<{ ok: boolean }>(`/events/hse/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
    }),
  contactTypes: () =>
    request<Array<{ value: string; label: string; category4m: string }>>('/contacts/types'),
  listContacts: (params?: { projectId?: string; contactType?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.contactType) qs.set('contactType', params.contactType);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<ExternalContactItem[]>(`/contacts${suffix}`);
  },
  createContact: (payload: UpsertContactPayload) =>
    request<ExternalContactItem>('/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateContact: (id: string, payload: Partial<UpsertContactPayload>) =>
    request<ExternalContactItem>(`/contacts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteContact: (id: string) =>
    request<{ ok: boolean }>(`/contacts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  automationsCatalog: () => request<AutomationCatalogResponse>('/automations/catalog'),
  listAutomations: (projectId?: string) =>
    request<AutomationRuleItem[]>(
      `/automations${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
    ),
  createAutomation: (payload: UpsertAutomationPayload) =>
    request<AutomationRuleItem>('/automations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAutomation: (id: string, payload: Partial<UpsertAutomationPayload>) =>
    request<AutomationRuleItem>(`/automations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteAutomation: (id: string) =>
    request<{ ok: boolean }>(`/automations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  previewAutomation: (
    rule: UpsertAutomationPayload,
    options: { projectId?: string; ignoreWorkingHours?: boolean },
  ) => request<AutomationRunResult>('/automations/preview', {
    method: 'POST',
    body: JSON.stringify({ rule, ...options }),
  }),
  runAutomation: (
    id: string,
    payload: {
      dryRun: boolean;
      projectId?: string;
      ignoreWorkingHours?: boolean;
      autoSimulateReply?: boolean;
    },
  ) =>
    request<AutomationRunResult>(`/automations/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listAutomationRuns: (params?: { ruleId?: string; projectId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.ruleId) qs.set('ruleId', params.ruleId);
    if (params?.projectId) qs.set('projectId', params.projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<AutomationRunHistoryItem[]>(`/automations/runs${suffix}`);
  },
  listMissions: (params?: { projectId?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<AgentMissionItem[]>(`/automations/missions${suffix}`);
  },
  advanceMission: (
    id: string,
    payload: {
      action:
        | 'NO_ANSWER_NEXT_CHANNEL'
        | 'SIMULATE_CONTACT_REPLY'
        | 'RETRY_CURRENT_CHANNEL'
        | 'CANCEL';
      replyText?: string;
    },
  ) =>
    request<AgentMissionItem>(`/automations/missions/${encodeURIComponent(id)}/advance`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // ---- Vector Knowledge Base (pgvector RAG) ----
  vectorStats: (projectId?: string) => {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return request<VectorStatsResponse>(`/vector/stats${qs}`);
  },
  vectorDocuments: (params?: { projectId?: string; sourceType?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.sourceType) qs.set('sourceType', params.sourceType);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<VectorDocumentItem[]>(`/vector/documents${suffix}`);
  },
  vectorSearch: (
    query: string,
    opts?: { projectId?: string; sourceTypes?: string[]; limit?: number },
  ) =>
    request<VectorSearchHitItem[]>('/vector/search', {
      method: 'POST',
      body: JSON.stringify({ query, ...opts }),
    }),
  vectorSync: (projectId?: string) =>
    request<VectorSyncResponse>('/vector/sync', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    }),

  // ---- Internal Backoffice Onboarding SaaS ----
  backofficeListTenants: (backofficeKey?: string) =>
    backofficeRequest<{ actorMode: 'BACKOFFICE_KEY' | 'TENANT_ADMIN'; tenants: BackofficeTenantSummary[] }>(
      '/backoffice/tenants',
      { method: 'GET' },
      backofficeKey,
    ),
  backofficeTestErp: (erpConfig: BackofficeErpConfig, backofficeKey?: string) =>
    backofficeRequest<{
      ok: boolean;
      itemsCount: number;
      ordersCount: number;
      sampleItems: Array<{ sku: string; name: string; availableQty: number }>;
      error?: string;
    }>(
      '/backoffice/erp/test',
      { method: 'POST', body: JSON.stringify(erpConfig) },
      backofficeKey,
    ),
  backofficeOnboardCompany: (
    payload: BackofficeOnboardingPayload,
    ganttFile?: File | null,
    backofficeKey?: string,
  ) => {
    const form = new FormData();
    form.append('payload', JSON.stringify(payload));
    if (ganttFile) form.append('ganttFile', ganttFile);
    return backofficeRequest<BackofficeOnboardingResult>(
      '/backoffice/onboarding',
      { method: 'POST', body: form },
      backofficeKey,
    );
  },
  backofficeConfigureProjectErp: (
    tenantId: string,
    projectId: string,
    erpConfig: BackofficeErpConfig | null,
    backofficeKey?: string,
  ) =>
    backofficeRequest<{ ok: boolean; erpProvider: string | null; vectorSync: VectorSyncResponse }>(
      `/backoffice/tenants/${encodeURIComponent(tenantId)}/projects/${encodeURIComponent(projectId)}/erp`,
      { method: 'PUT', body: JSON.stringify({ erpConfig }) },
      backofficeKey,
    ),
  backofficeUploadProjectGantt: (
    tenantId: string,
    projectId: string,
    file: File,
    backofficeKey?: string,
  ) => {
    const form = new FormData();
    form.append('file', file);
    return backofficeRequest<{
      ok: boolean;
      tasksCount: number;
      versionNumber: number;
      vectorSync: VectorSyncResponse;
    }>(
      `/backoffice/tenants/${encodeURIComponent(tenantId)}/projects/${encodeURIComponent(projectId)}/gantt`,
      { method: 'POST', body: form },
      backofficeKey,
    );
  },
  backofficeSyncVector: (tenantId: string, projectId?: string, backofficeKey?: string) =>
    backofficeRequest<VectorSyncResponse>(
      `/backoffice/tenants/${encodeURIComponent(tenantId)}/vector/sync`,
      { method: 'POST', body: JSON.stringify({ projectId }) },
      backofficeKey,
    ),
};

async function backofficeRequest<T>(
  path: string,
  init: RequestInit,
  backofficeKey?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (backofficeKey?.trim()) {
    headers.set('x-backoffice-key', backofficeKey.trim());
  } else {
    const token = getAccessToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = `Error ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { message?: string | string[] };
      if (Array.isArray(parsed.message)) msg = parsed.message.join('. ');
      else if (parsed.message) msg = parsed.message;
    } catch {
      if (text) msg = text;
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

export interface VectorStatsResponse {
  totalDocuments: number;
  bySourceType: Record<string, number>;
  embeddingModel: string;
  openAiConfigured: boolean;
  engine: string;
  lastIndexedAt: string | null;
}

export interface VectorDocumentItem {
  id: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string;
  title: string;
  content: string;
  metadata: Record<string, unknown> | null;
  embeddingModel: string;
  updatedAt: string;
}

export interface VectorSearchHitItem {
  id: string;
  tenantId: string;
  projectId: string | null;
  sourceType: string;
  sourceId: string;
  title: string;
  content: string;
  metadata: Record<string, unknown> | null;
  similarity: number;
  updatedAt: string;
}

export interface VectorSyncResponse {
  tenantId: string;
  indexed: number;
  bySourceType: Record<string, number>;
  embeddingModel: string;
  durationMs: number;
}

export interface BackofficeErpConfig {
  provider: 'defontana' | 'cordillera';
  displayName?: string;
  baseUrl: string;
  client: string;
  user: string;
  password: string;
  companyId: string;
  businessCenterId: string;
  storageId: string;
  includeUnits?: boolean;
}

export interface BackofficeOnboardingPayload {
  companyName: string;
  companySlug?: string;
  rut?: string;
  corporateFixedHrMonthlyClp: number;
  adminFullName: string;
  adminEmail: string;
  adminPhone?: string;
  adminPassword: string;
  projectCode: string;
  projectName: string;
  projectLocation?: string;
  siteFixedDailyClp: number;
  workingDays: string[];
  workingStart: string;
  workingEnd: string;
  buildings: Array<{ code: string; name: string; floors: number }>;
  contacts: Array<{
    name: string;
    company?: string;
    contactType: 'SUPPLIER' | 'SUBCONTRACTOR' | 'INSPECTOR' | 'INTERNAL' | 'OTHER';
    specialty?: string;
    phone?: string;
    email?: string;
    preferredChannel: 'CALL' | 'WHATSAPP' | 'EMAIL';
  }>;
  erpConfig?: BackofficeErpConfig | null;
}

export interface BackofficeOnboardingResult {
  tenant: { id: string; slug: string; name: string };
  adminUser: { id: string; email: string; fullName: string };
  project: { id: string; code: string; name: string };
  buildingsCount: number;
  ganttTasksCount: number;
  contactsCount: number;
  erpConnected: boolean;
  vectorSync: VectorSyncResponse;
}

export interface BackofficeTenantSummary {
  id: string;
  slug: string;
  name: string;
  rut: string | null;
  corporateFixedHrMonthlyClp: number;
  createdAt: string;
  counts: {
    users: number;
    projects: number;
    externalContacts: number;
    vectorDocuments: number;
  };
  projects: Array<{
    id: string;
    code: string;
    name: string;
    location: string | null;
    siteFixedDailyClp: number;
    erpProvider: string | null;
    erpDisplayName: string | null;
    erpBaseUrl: string | null;
    buildingsCount: number;
    ganttTasksCount: number;
    lookaheadPlansCount: number;
  }>;
}

export interface LiveHseEvent {
  id: string;
  tenantId: string;
  projectId?: string | null;
  projectName?: string;
  type:
    | 'hse_alert'
    | 'constraint_created'
    | 'decision_resolved'
    | 'notifications_dispatched'
    | 'mission_updated';
  folio?: string;
  title: string;
  detail: string;
  createdAt: string;
}

export type MissionChannelType = 'CALL' | 'WHATSAPP' | 'EMAIL' | 'ESCALATE_INTERNAL';

export interface LinkedOpenPoSummary {
  id: string;
  poNumber: string;
  supplierName: string;
  resourceName: string;
  remainingQty: number;
  unit: string;
  dispatchRequested: boolean;
  projectName: string;
}

export interface ExternalContactItem {
  id: string;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  name: string;
  company: string | null;
  contactType: string;
  contactTypeLabel: string;
  category4m: string;
  specialty: string | null;
  roleLabel: string | null;
  phone: string | null;
  email: string | null;
  preferredChannel: 'CALL' | 'WHATSAPP' | 'EMAIL';
  slaMinutes: number;
  erpSupplierMatch: string | null;
  agentNotes: string | null;
  isActive: boolean;
  linkedOpenPos: LinkedOpenPoSummary[];
  activeMissionsCount: number;
  createdAt: string;
}

export interface UpsertContactPayload {
  projectId?: string | null;
  name: string;
  company?: string | null;
  contactType: string;
  specialty?: string | null;
  roleLabel?: string | null;
  phone?: string | null;
  email?: string | null;
  preferredChannel: 'CALL' | 'WHATSAPP' | 'EMAIL';
  slaMinutes: number;
  erpSupplierMatch?: string | null;
  agentNotes?: string | null;
}

export type SentenceTokenSpec =
  | { kind: 'text'; text: string }
  | {
      kind: 'param';
      key: string;
      label: string;
      inputType: 'select' | 'number' | 'text' | 'toggle' | 'textarea' | 'ladder';
      placeholder?: string;
      min?: number;
      max?: number;
      step?: number;
      suffix?: string;
      options?: Array<{ value: string; label: string }>;
    };

export interface CatalogBlockItem {
  type: string;
  title: string;
  summary: string;
  defaultParams: Record<string, unknown>;
  tokens: SentenceTokenSpec[];
  governanceNote?: string;
}

export interface AutomationStepItem {
  id: string;
  type: string;
  params: Record<string, unknown>;
}

export interface StarterTemplateItem {
  key: string;
  name: string;
  description: string;
  categoryLabel: string;
  respectWorkingHours: boolean;
  trigger: AutomationStepItem;
  conditions: AutomationStepItem[];
  actions: AutomationStepItem[];
}

export interface AutomationCatalogResponse {
  triggers: CatalogBlockItem[];
  conditions: CatalogBlockItem[];
  actions: CatalogBlockItem[];
  templates: StarterTemplateItem[];
  variables: Array<{ token: string; label: string; example: string }>;
  channels: Array<{ value: MissionChannelType; label: string }>;
}

export interface AutomationRuleItem {
  id: string;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  name: string;
  description: string | null;
  enabled: boolean;
  isStarter: boolean;
  starterKey: string | null;
  respectWorkingHours: boolean;
  trigger: AutomationStepItem;
  conditions: AutomationStepItem[];
  actions: AutomationStepItem[];
  lastRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertAutomationPayload {
  projectId?: string | null;
  name: string;
  description?: string | null;
  enabled?: boolean;
  respectWorkingHours?: boolean;
  trigger: AutomationStepItem;
  conditions: AutomationStepItem[];
  actions: AutomationStepItem[];
}

export interface StepExecutionTraceItem {
  stepId: string;
  stepKind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  stepType: string;
  label: string;
  countBefore: number;
  countAfter: number;
  passed: boolean;
  detail: string;
  sampleItems: Array<{
    id: string;
    title: string;
    subtitle: string;
    badge?: string;
  }>;
  simulatedPreviews?: string[];
}

export interface AutomationRunResult {
  runId: string;
  mode: 'DRY_RUN' | 'LIVE';
  status: string;
  summary: string;
  itemsEvaluated: number;
  itemsMatched: number;
  missionsCreated: number;
  deferredByWorkingHours: boolean;
  workingHoursReason?: string;
  bypassedWorkingHoursForHse: boolean;
  traces: StepExecutionTraceItem[];
  createdAt: string;
}

export interface AutomationRunHistoryItem {
  id: string;
  ruleId: string;
  ruleName: string;
  projectId: string | null;
  projectName: string | null;
  mode: 'DRY_RUN' | 'LIVE';
  triggerSource: string;
  status: string;
  itemsEvaluated: number;
  itemsMatched: number;
  missionsCreated: number;
  summary: string;
  traces: StepExecutionTraceItem[];
  createdAt: string;
}

export interface MissionAttemptItem {
  id: string;
  stepIndex: number;
  channel: MissionChannelType;
  channelLabel: string;
  recipient: string;
  outboundPayload: string;
  status: string;
  responseSummary: string | null;
  transcript: Array<{
    role: 'assistant' | 'user';
    text: string;
    timestamp: string;
  }> | null;
  createdAt: string;
}

export interface AgentMissionItem {
  simulated?: boolean;
  id: string;
  projectId: string | null;
  projectName: string | null;
  ruleId: string | null;
  ruleName: string;
  contactId: string | null;
  targetName: string;
  targetRoleOrType: string;
  targetPhone: string | null;
  targetEmail: string | null;
  entityType: string;
  entityId: string;
  entityTitle: string;
  objectivePrompt: string;
  expectedFields: string[];
  channelLadder: MissionChannelType[];
  currentStepIndex: number;
  currentChannel: MissionChannelType;
  slaMinutes: number;
  status: string;
  outcomeSummary: string | null;
  extractedData: Record<string, string> | null;
  nextRetryAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  attempts: MissionAttemptItem[];
}

export interface RealScheduledTask {
  wbs: string;
  earlyStart: string;
  earlyEndExclusive: string;
  lateStart: string;
  lateEndExclusive: string;
  floatDays: number;
  critical: boolean;
}

export interface RealSchedule {
  version: number;
  endExclusive: string;
  lastWorkDay: string | null;
  tasks: RealScheduledTask[];
  criticalWbs: string[];
  floatDays: Record<string, number>;
}

export interface RealScenario {
  unmodeledConstraintIds: string[];
  baseline: RealSchedule;
  current: RealSchedule;
  forecast: RealSchedule;
  delayDays: number;
  riskClp: string;
  interventionClp: string;
  totalClp: string;
  totalUf: string | null;
  recoveredDays: number;
  projectedBenefitClp: string;
  projectedBenefitUf: string | null;
  withoutAction: {
    endExclusive: string;
    delayDays: number;
    riskClp: string;
    interventionClp: string;
    totalClp: string;
  };
}

export interface RealPlanningConstraint {
  id: string;
  projectId: string;
  wbsCode: string;
  taskName: string;
  cause: string;
  sourceRef: string;
  sourceText: string;
  slipDays: number;
  materialName?: string | null;
  requiredQty?: number | null;
  availableQty?: number | null;
  shortageQty?: number | null;
  unit?: string | null;
  erpPoNumber?: string | null;
  erpSummary?: string | null;
  status: string;
  createdAt: string;
}

export interface RealPlanningProject {
  revision: string;
  planError: string | null;
  canPublish: boolean;
  baseline: SavedPlan | null;
  current: SavedPlan | null;
  id: string;
  code: string;
  name: string;
  location: string | null;
  siteFixedDailyClp: string;
  buildingsCount: number;
  canDecide?: boolean;
  ufRate: { date: string; clpPerUf: string; source: string } | null;
  taskNames: Record<string, string>;
  scenario: RealScenario | null;
  accounts: Array<{
    code: string;
    name: string;
    budgetClp: string | null;
    committedClp: string | null;
    spentClp: string | null;
    balance: string | null;
  }>;
  constraints: RealPlanningConstraint[];
  decisions: Array<{
    id: string;
    folio: string;
    wbsCode: string;
    title: string;
    costClp: string;
    recoverDays: number;
    projectedBenefitClp: string;
    status: string;
    decidedByEmail: string;
    createdAt: string;
  }>;
  actionItems: Array<{
    id: string;
    title: string;
    ownerRole: string;
    dueDate: string;
    status: string;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    folio: string | null;
    action: string;
    actorEmail: string | null;
    prevHash: string | null;
    entryHash: string | null;
    createdAt: string;
  }>;
}

export interface AlertActionLog {
  id: string;
  action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager';
  targetName: string;
  targetPhone: string;
  status: 'ok' | 'error';
  detail: string;
  summary?: string;
  replyText?: string;
  transcript?: Array<{ role: 'user' | 'assistant'; text: string; timestamp: string }>;
  timestamp: string;
}

export interface PreventiveAlert {
  notificationNote?: string;
  id: string;
  projectId: string;
  projectName: string;
  planVersionNumber: number;
  wbsCode: string;
  taskName: string;
  plannedStart: string;
  materialName: string;
  requiredQty: number;
  availableQty: number;
  shortageQty: number;
  unit: string;
  severity: 'HIGH' | 'MEDIUM';
  reason: string;
  erpCheck: {
    poNumber?: string;
    supplierName?: string;
    remainingQty?: number;
    dispatchRequested?: boolean;
    summary: string;
  };
  warehouseContact?: { name: string; phone: string };
  managerContact?: { name: string; phone: string };
  resolutionStatus?: 'PENDING_APPROVAL' | 'APPROVED' | 'DISMISSED' | 'COVERED';
  resolvedAt?: string;
  actions: AlertActionLog[];
  createdAt: string;
}

export type WeeklyCheckCategory =
  | 'MATERIALES'
  | 'HERRAMIENTAS'
  | 'PERSONAL'
  | 'CLIMA'
  | 'CALENDARIO';

export interface WeeklyValidationCheck {
  id: string;
  category: WeeklyCheckCategory;
  status: 'OK' | 'WARNING' | 'BLOCKER';
  wbsCode?: string;
  taskName?: string;
  date?: string;
  title: string;
  detail: string;
  simulated?: boolean;
}

export interface WeeklyUploadRecord {
  id: string;
  projectId: string;
  projectName: string;
  filename: string;
  planVersionNumber: number;
  rowCount: number;
  alertCount: number;
  erp?: {
    source: string;
    queriedAt: string;
    unmatched: Array<{ wbsCode: string; materialName: string }>;
  };
  uploadedBy: string;
  uploadedAt: string;
  alerts: PreventiveAlert[];
  validationChecks?: WeeklyValidationCheck[];
}

export type LookaheadConstraintCategory =
  | 'MATERIALES'
  | 'MANO_DE_OBRA'
  | 'SEGURIDAD'
  | 'TERRENO'
  | 'ARQUITECTURA';

export type LookaheadExecutionMode = 'POR_LA_CASA' | 'SUBCONTRATISTA';

export type LookaheadConstraintOrigin =
  | 'TEMPLATE'
  | 'AI_SUGGESTED'
  | 'MANUAL'
  | 'LEARNED';

export type LookaheadApprovalStatus = 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';

export type LookaheadReleaseStatus =
  | 'PENDIENTE'
  | 'EN_GESTION'
  | 'BLOQUEADA'
  | 'LIBERADA';

export type LookaheadUnblockAction =
  | 'VERIFY_ERP'
  | 'CALL_SUPPLIER'
  | 'WHATSAPP_SUBCONTRACTOR'
  | 'CALL_SUBCONTRACTOR'
  | 'CALL_FIELD_CHIEF'
  | 'WHATSAPP_FIELD_CHIEF'
  | 'MARK_RELEASED';

export interface LookaheadErpSnapshot {
  matched: boolean;
  sku?: string;
  resourceName?: string;
  budgetSpec?: string;
  requiredQty?: number;
  unit?: string;
  onHandQty?: number;
  availableQty?: number;
  shortageQty?: number;
  poNumber?: string;
  supplierName?: string;
  poRemainingQty?: number;
  budgetAccountLabel?: string;
  budgetRemainingClp?: number;
  summary: string;
}

export type LookaheadTaskAutomationChannel = 'WHATSAPP' | 'CALL' | 'EMAIL';

export type LookaheadTaskAutomationOwner = 'AGENT' | 'FIELD_CHIEF_REMINDER';

export type LookaheadTaskAutomationSchedule =
  | 'ON_PLAN_ACTIVATE'
  | 'DAILY_FOLLOWUP'
  | 'WEEKLY_THU_FRI_CHECKIN';

export type LookaheadTaskAutomationStatus =
  | 'DRAFT'
  | 'READY'
  | 'IN_PROGRESS'
  | 'WAITING_REPLY'
  | 'ACHIEVED'
  | 'ESCALATED'
  | 'SKIPPED';

export type LookaheadTaskCompletionStatus = 'PENDING' | 'COMPLETED' | 'DELAYED';

export type LookaheadPlanStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED';

export interface LookaheadAutomationLog {
  id: string;
  action: LookaheadUnblockAction | string;
  channel: 'ERP' | 'WHATSAPP' | 'CALL' | 'EMAIL' | 'MANUAL';
  targetName: string;
  targetPhone?: string;
  status: 'OK' | 'FALLBACK' | 'ERROR';
  detail: string;
  replyText?: string;
  timestamp: string;
}

export interface LookaheadTaskAutomation {
  id: string;
  constraintId?: string;
  origin: 'TEMPLATE' | 'AI_GENERATED' | 'MANUAL';
  name: string;
  description: string;
  enabled: boolean;
  executionOwner: LookaheadTaskAutomationOwner;
  channels: LookaheadTaskAutomationChannel[];
  targetType: 'ROLE' | 'CONTACT';
  targetRole?: string;
  targetContactId?: string;
  targetName: string;
  targetRoleLabel: string;
  targetPhone?: string;
  targetEmail?: string;
  objectivePrompt: string;
  expectedFields: string[];
  schedulePolicy: LookaheadTaskAutomationSchedule;
  status: LookaheadTaskAutomationStatus;
  linkedMissionId?: string;
  lastOutcome?: string;
  lastReplyText?: string;
  updatedAt: string;
}

export interface LookaheadConstraintItem {
  id: string;
  category: LookaheadConstraintCategory;
  title: string;
  detail: string;
  origin: LookaheadConstraintOrigin;
  approvalStatus: LookaheadApprovalStatus;
  releaseStatus: LookaheadReleaseStatus;
  learnedIntoTemplate?: boolean;
  materialQuery?: string;
  requiredQty?: number;
  unit?: string;
  riskDays: number;
  riskClp: number;
  automationId?: string;
  recommendedAction: LookaheadUnblockAction;
  erp?: LookaheadErpSnapshot;
  automationLogs: LookaheadAutomationLog[];
  updatedAt: string;
}

export interface LookaheadTask {
  id: string;
  wbsCode: string;
  weekNumber: number;
  calendarWeekNumber: number;
  name: string;
  zone: string;
  plannedStart: string;
  plannedEnd: string;
  executionMode: LookaheadExecutionMode;
  completionStatus: LookaheadTaskCompletionStatus;
  completedAt?: string;
  delayReason?: string;
  riskDays: number;
  riskClp: number;
  subcontractorName?: string;
  subcontractorPhone?: string;
  templateKey?: string;
  templateMatched: boolean;
  constraints: LookaheadConstraintItem[];
  automations: LookaheadTaskAutomation[];
}

export interface LookaheadErpProjectSummary {
  connected: boolean;
  systemName: string;
  lastSyncedAt: string;
  materialsBudgetClp: number;
  materialsAvailableClp: number;
  subcontractsBudgetClp: number;
  skuCount: number;
  openPoCount: number;
}

export interface LookaheadPlanRecord {
  id: string;
  tenantId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  buildingId: string | null;
  buildingName: string | null;
  title: string;
  sourceFilename: string;
  startDate: string;
  endDate: string;
  startWeekNumber: number;
  endWeekNumber: number;
  horizonWeeks: number;
  status: LookaheadPlanStatus;
  uploadedBy: string;
  uploadedAt: string;
  erpSummary: LookaheadErpProjectSummary;
  tasks: LookaheadTask[];
}

export interface LookaheadDirectoryResponse {
  roles: Array<{
    role: string;
    roleLabel: string;
    userId?: string;
    userName: string;
    phone?: string;
    email?: string;
  }>;
  contacts: Array<{
    id: string;
    name: string;
    company: string | null;
    contactType: string;
    roleLabel: string;
    phone: string | null;
    email: string | null;
    preferredChannel: LookaheadTaskAutomationChannel;
  }>;
}

export interface LookaheadControlRestrictionRow {
  planId: string;
  planTitle: string;
  taskId: string;
  taskWbs: string;
  taskName: string;
  weekNumber: number;
  calendarWeekNumber: number;
  executionMode: LookaheadExecutionMode;
  constraint: LookaheadConstraintItem;
  automation?: LookaheadTaskAutomation;
  mission?: {
    id: string;
    status: string;
    currentChannel: string;
    targetName: string;
    targetRoleOrType: string;
    outcomeSummary: string | null;
    updatedAt: string;
    attempts: Array<{
      id: string;
      channel: string;
      recipient: string;
      outboundPayload: string;
      status: string;
      responseSummary: string | null;
      createdAt: string;
    }>;
  };
}

export interface LookaheadControlSummary {
  projectId: string;
  projectName: string;
  buildingId: string | null;
  buildingName: string | null;
  siteFixedDailyClp: number;
  activePlan: LookaheadPlanRecord | null;
  plansHistory: Array<{
    id: string;
    title: string;
    status: LookaheadPlanStatus;
    startDate: string;
    endDate: string;
    startWeekNumber: number;
    endWeekNumber: number;
    horizonWeeks: number;
    uploadedAt: string;
    tasksCount: number;
  }>;
  openRestrictions: {
    agentManaged: LookaheadControlRestrictionRow[];
    humanManaged: LookaheadControlRestrictionRow[];
    unassigned: LookaheadControlRestrictionRow[];
    releasedCount: number;
    totalCount: number;
  };
  financialImpact: {
    siteFixedDailyClp: number;
    preventiveRiskDays: number;
    preventiveRiskClp: number;
    actualDelayDays: number;
    actualDelayClp: number;
    protectedClp: number;
    delayedTasksCount: number;
    blockedRestrictionsCount: number;
    cpmDecisions: Array<{
      id: string;
      folio: string;
      wbsCode: string;
      title: string;
      costClp: string;
      recoverDays: number;
      projectedBenefitClp: string;
      status: string;
      createdAt: string;
    }>;
  };
  weeklyProgress: Array<{
    weekNumber: number;
    calendarWeekNumber: number;
    calendarWeekLabel: string;
    startDate: string;
    endDate: string;
    plannedTasks: number;
    completedTasks: number;
    delayedTasks: number;
    pendingTasks: number;
    restrictionsTotal: number;
    restrictionsReleased: number;
  }>;
  weeklyCheckins: Array<{
    missionId: string;
    title: string;
    targetName: string;
    channel: string;
    status: string;
    outcomeSummary: string | null;
    createdAt: string;
  }>;
}

export interface LookaheadChecklistTemplate {
  key: string;
  name: string;
  keywords: string[];
  defaultExecutionMode: LookaheadExecutionMode;
  items: Array<{
    id: string;
    category: LookaheadConstraintCategory;
    title: string;
    detail: string;
    learned?: boolean;
  }>;
  learnedCount: number;
}

export const TENANT_ROLE_TEXT: Record<string, string> = {
  TENANT_ADMIN: 'Administrador de Constructora',
  OPERATIONS_MANAGER: 'Gerente de Operaciones',
  MEMBER: 'Integrante de Obra',
};

export const PROJECT_ROLE_TEXT: Record<string, string> = {
  SITE_ADMIN: 'Administrador de Obra',
  SITE_CHIEF: 'Jefe de Obra',
  FIELD_CHIEF: 'Jefe de Terreno',
  MACHINERY_CHIEF: 'Jefe de Maquinaria',
  BIM_COORDINATOR: 'Coordinador BIM',
  HSE_OFFICER: 'Prevencionista de Riesgos',
  WAREHOUSE_KEEPER: 'Bodeguero',
  PROCUREMENT: 'Adquisiciones',
  OPERATOR: 'Operador de Máquina',
  AUDITOR_ITO: 'Auditor / ITO',
};

export function formatClp(amount: number | null | undefined): string {
  if (amount === null || amount === undefined) return 'Sin datos';
  return `$${amount.toLocaleString('es-CL')}`;
}
