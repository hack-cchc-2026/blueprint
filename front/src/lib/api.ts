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

export interface ProjectItem {
  id: string;
  code: string;
  name: string;
  location?: string | null;
  siteFixedDailyClp: number;
  workingHoursJson: WorkingHours;
  buildings: Array<{ id: string; code: string; name: string; floors: number }>;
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
    status: string;
    resource: { id: string; name: string; unit: string };
  }>;
}

export interface TenantUserItem {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  tenantRole: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
  isActive: boolean;
  projectRoles: ProjectRoleItem[];
}

export interface WaStatusResponse {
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
  id: string;
  channel: string;
  senderRef: string;
  extractedJson?: { chatName?: string; media?: WaMediaInfo } | null;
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

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { res, signal } = await fetchAuthorized(path, options, { 'Content-Type': 'application/json' });
  const data = res.ok ? await res.json() : await res.json().catch(() => ({}));
  signal.throwIfAborted();
  currentSession();
  if (!res.ok) {
    const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
    throw new Error(message || 'No se pudo completar la solicitud.');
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
  createProject: (payload: { code: string; name: string; location?: string; siteFixedDailyClp: number }) =>
    request<ProjectItem>('/projects', { method: 'POST', body: JSON.stringify(payload) }),
  addBuilding: (projectId: string, payload: { code: string; name: string; floors: number }) =>
    request('/projects/' + projectId + '/buildings', { method: 'POST', body: JSON.stringify(payload) }),
  updateWorkingHours: (projectId: string, payload: WorkingHours) =>
    request('/projects/' + projectId + '/working-hours', { method: 'PATCH', body: JSON.stringify(payload) }),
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
      tenantRole?: 'TENANT_ADMIN' | 'OPERATIONS_MANAGER' | 'MEMBER';
      isActive?: boolean;
      phone?: string | null;
      projectAssignments?: Array<{ projectId: string; role: string }>;
    },
  ) => request(`/users/${userId}/roles`, { method: 'PATCH', body: JSON.stringify(payload) }),
  waStatus: (signal?: AbortSignal) => request<WaStatusResponse>('/whatsapp/status', { signal }),
  waMessages: (signal?: AbortSignal) => request<WaMessageItem[]>('/whatsapp/messages', { signal }),
  waMediaBlob: (eventId: string, signal?: AbortSignal) =>
    requestBlob(`/whatsapp/messages/${encodeURIComponent(eventId)}/media`, { signal }),
  waSendStatus: (jobId: string, signal?: AbortSignal) =>
    request<{ status: 'SENT' | 'FAILED' | 'PENDING' }>(`/whatsapp/send/${jobId}`, { signal }),
  waSend: (to: string, message: string, projectId?: string) =>
    request<{ queued: boolean; jobId: string }>('/whatsapp/send', {
      method: 'POST',
      body: JSON.stringify({ to, message, projectId }),
    }),
  aiStatus: () => request<{ configured: boolean; provider: string; model: string }>('/ai/status'),
  aiAsk: (question: string, projectId?: string) =>
    request<{ answer: string; model: string; contextProjectCount: number }>('/ai/ask', {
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
};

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
  resolutionStatus?: 'PENDING_APPROVAL' | 'APPROVED' | 'DISMISSED';
  resolvedAt?: string;
  actions: AlertActionLog[];
  createdAt: string;
}

export interface WeeklyUploadRecord {
  id: string;
  projectId: string;
  projectName: string;
  filename: string;
  planVersionNumber: number;
  rowCount: number;
  alertCount: number;
  uploadedBy: string;
  uploadedAt: string;
  alerts: PreventiveAlert[];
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
