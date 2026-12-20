// The private launcher supplies a fragment once, before React Router starts.
// Keep it out of the router, logs, web storage and the workspace API client.
let operator = '';
export function takeDemoLink() {
  const legacy = location.pathname === '/automatizaciones' && new URLSearchParams(location.search).get('demo') === 'obra';
  if (!legacy && !/^\/live-demo\/?$/.test(location.pathname)) return;
  const value = location.hash.startsWith('#operador=') ? location.hash.slice('#operador='.length) : '';
  if (legacy || location.hash.startsWith('#operador=')) history.replaceState(history.state, '', '/live-demo');
  if (/^[a-f0-9]{64}$/.test(value)) operator = value;
}
export const demoOperator = () => operator;
export function setDemoOperator(value: string) {
  operator = value;
}

export type DemoAction = 'reset' | 'start' | 'pause' | 'retry-busy';
export type DemoStep = {
  stage: string;
  channel: string;
  at: string;
  status: string;
  detail?: string;
  message?: { text: string; at: string; delivered: boolean };
  evidence: boolean;
};
export type DemoReply = {
  role: string;
  text: string;
  quantity?: { value: number; unit: string; label: string; comparable: boolean };
};
export type DemoStatus = {
  runId: string;
  canReset: boolean;
  hasPrevious: boolean;
  connected: boolean;
  qr: string | null;
  sender: string;
  enabled: boolean;
  closed: boolean;
  finished: boolean;
  created?: string;
  expires: string;
  warning: boolean;
  voiceReady: boolean;
  work: {
    name: string;
    material: string;
    task: string;
    required: number;
    stock: number;
    schedule?: { wbs: string; start: string; durationDays: number };
  };
  skipField: boolean;
  followup: boolean;
  people: Record<'store' | 'chief' | 'supplier', string>;
  cases: { stage: string; owner: string; steps: DemoStep[] }[];
  calls: {
    status: string;
    summary?: string;
    at: string;
    connectedAt?: string;
    transcript?: { role: 'assistant' | 'user'; text: string }[];
    ended?: string;
    reply: boolean;
    audioIn: boolean;
    audioOut: boolean;
  }[];
};

export function demoRequest(key: string, path: 'status', signal?: AbortSignal): Promise<DemoStatus>;
export function demoRequest(key: string, path: 'report', signal?: AbortSignal): Promise<DemoReply[]>;
export function demoRequest(key: string, path: DemoAction, runId: string): Promise<void>;
export async function demoRequest(
  key: string,
  path: 'status' | 'report' | DemoAction,
  scope?: AbortSignal | string,
): Promise<DemoStatus | DemoReply[] | void> {
  const read = path === 'status' || path === 'report';
  const signal = typeof scope === 'string' ? undefined : scope;
  const timeout = AbortSignal.timeout(path === 'reset' ? 90000 : 15000);
  const response = await fetch('/demo-obra/' + path, {
    method: read ? 'GET' : 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + key, ...(typeof scope === 'string' && { 'X-Demo-Run': scope }) },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401) throw new Error('Llave de operador incorrecta.');
  if (response.status === 409) throw new Error('La operación no está disponible. Revisa el estado del ensayo.');
  if (!response.ok) throw new Error('El servicio de la demo no está disponible.');
  return read ? response.json() : undefined;
}
