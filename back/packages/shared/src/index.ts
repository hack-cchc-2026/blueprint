import { z } from 'zod';

export const TenantRoles = [
  'TENANT_ADMIN',
  'OPERATIONS_MANAGER',
  'MEMBER',
] as const;
export type TenantRole = (typeof TenantRoles)[number];

export const ProjectRoles = [
  'SITE_ADMIN',
  'SITE_CHIEF',
  'FIELD_CHIEF',
  'MACHINERY_CHIEF',
  'BIM_COORDINATOR',
  'HSE_OFFICER',
  'WAREHOUSE_KEEPER',
  'PROCUREMENT',
  'OPERATOR',
  'FIELD_WORKER',
  'AUDITOR_ITO',
] as const;
export type ProjectRole = (typeof ProjectRoles)[number];

export const Categories4M = [
  'MANO_DE_OBRA',
  'MATERIALES',
  'MAQUINARIA',
  'METODO',
] as const;
export type Category4M = (typeof Categories4M)[number];

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'usa una hora válida en formato HH:MM');

const WorkingHoursFields = z.object({
  timezone: z.string().trim().refine(timeZone => {
    try {
      new Intl.DateTimeFormat('es-CL', { timeZone });
      return true;
    } catch {
      return false;
    }
  }, 'zona horaria desconocida').default('America/Santiago'),
  days: z
    .array(z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']))
    .min(1).max(7)
    .refine(days => new Set(days).size === days.length, 'no repitas días laborales')
    .default(['MON', 'TUE', 'WED', 'THU', 'FRI']),
  start: clockTime.default('08:00'),
  end: clockTime.default('18:00'),
  holidays: z.array(z.string().date('usa fechas válidas en formato AAAA-MM-DD')).default([]),
}).strict();
// Partial changes are validated against the site's saved policy before applying defaults.
export const WorkingHoursPatchSchema = WorkingHoursFields.partial();
export const WorkingHoursSchema = WorkingHoursFields.refine(hours => hours.start !== hours.end, {
  path: ['end'], message: 'debe ser distinta de la hora de inicio',
});
export type WorkingHoursPolicy = z.infer<typeof WorkingHoursSchema>;

export const DEFAULT_WORKING_HOURS: WorkingHoursPolicy = {
  timezone: 'America/Santiago',
  days: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
  start: '08:00',
  end: '18:00',
  holidays: [],
};

export const WA_QUEUES = {
  INBOUND: 'wa-in',
  OUTBOUND: 'wa-out',
} as const;

// A deployment owns one WhatsApp account. Both processes must agree on its owner and client.
export function getWaConfig() {
  const tenantSlug = z.string().regex(/^[a-z0-9-]+$/).parse(process.env.WA_DEFAULT_TENANT_SLUG || 'andes');
  const clientId = z.string().regex(/^[-_a-zA-Z0-9]+$/).parse(process.env.WA_CLIENT_ID || 'destraba-main');
  const prefix = `destraba:wa:${tenantSlug}:${clientId}`;
  const redisUrl = process.env.REDIS_URL || `redis://${process.env.REDIS_HOST || 'localhost'}:${process.env.REDIS_PORT || '6379'}`;
  return { tenantSlug, clientId, prefix, redisUrl, statusKey: `${prefix}:status` };
}

export const WaStatusSchema = z.object({
  status: z.enum(['STARTING', 'QR_READY', 'AUTHENTICATING', 'CONNECTED', 'DISCONNECTED', 'AUTH_FAILURE', 'OFFLINE']),
  qrDataUrl: z.string().nullable(),
  info: z.object({ pushname: z.string(), number: z.string() }).nullable(),
  sessionId: z.string().min(1).optional(),
  updatedAt: z.string().datetime(),
});
export type WaStatus = z.infer<typeof WaStatusSchema>;

export const WaSendSchema = z.object({
  to: z.string().trim().max(40).regex(/^\+?[0-9 ()-]+$/)
    .transform(value => value.replace(/\D/g, ''))
    .pipe(z.string().regex(/^[1-9]\d{7,14}$/)),
  message: z.string().trim().min(1).max(2000),
  projectId: z.string().trim().min(1).optional(),
});

export const WA_MEDIA_MAX_BYTES = 10 * 1024 * 1024;

export type WaMediaKind = 'image' | 'audio' | 'document';

const WA_MEDIA_MIME_MAP: Record<string, { kind: WaMediaKind; ext: string }> = {
  'image/jpeg': { kind: 'image', ext: '.jpg' },
  'image/jpg': { kind: 'image', ext: '.jpg' },
  'image/png': { kind: 'image', ext: '.png' },
  'image/webp': { kind: 'image', ext: '.webp' },
  'image/gif': { kind: 'image', ext: '.gif' },
  'audio/ogg': { kind: 'audio', ext: '.ogg' },
  'audio/mpeg': { kind: 'audio', ext: '.mp3' },
  'audio/mp3': { kind: 'audio', ext: '.mp3' },
  'audio/mp4': { kind: 'audio', ext: '.m4a' },
  'audio/m4a': { kind: 'audio', ext: '.m4a' },
  'audio/wav': { kind: 'audio', ext: '.wav' },
  'audio/x-wav': { kind: 'audio', ext: '.wav' },
  'audio/webm': { kind: 'audio', ext: '.webm' },
  'audio/aac': { kind: 'audio', ext: '.aac' },
  'application/pdf': { kind: 'document', ext: '.pdf' },
};

export function classifyWaMediaMime(
  rawMime: string,
): { kind: WaMediaKind; mimetype: string; ext: string } | null {
  const normalized = rawMime.split(';')[0]?.trim().toLowerCase() || '';
  const match = WA_MEDIA_MIME_MAP[normalized];
  if (!match) return null;
  const canonicalMime =
    normalized === 'image/jpg'
      ? 'image/jpeg'
      : normalized === 'audio/mp3'
        ? 'audio/mpeg'
        : normalized === 'audio/m4a'
          ? 'audio/mp4'
          : normalized === 'audio/x-wav'
            ? 'audio/wav'
            : normalized;
  return { kind: match.kind, mimetype: canonicalMime, ext: match.ext };
}

export interface WaInboundMedia {
  kind: WaMediaKind;
  mimetype: string;
  filename?: string;
  dataBase64: string;
  filesize: number;
}

export interface WaMediaMetadata {
  kind: WaMediaKind;
  mimetype: string;
  filename: string;
  filesize: number;
  caption?: string;
  aiText?: string;
  aiStatus: 'COMPLETED' | 'SKIPPED' | 'FAILED';
  aiModel?: string;
}

export interface WaInboundJob {
  projectCode?: string;
  externalId: string;
  from: string;
  chatName: string;
  isGroup: boolean;
  author?: string;
  body: string;
  media?: WaInboundMedia;
  timestampIso: string;
}

export interface WaOutboundMedia {
  kind: WaMediaKind;
  mimetype: string;
  filename?: string;
  dataBase64: string;
}

export interface WaOutboundJob {
  sessionId: string;
  tenantId: string;
  projectId?: string;
  // Never displayed to the recipient. Used only to bind direct answers.
  supplyReference?: string;
  supplyStepId?: string;
  supplyFollowUp?: boolean;
  to: string;
  chatId?: string;
  message: string;
  media?: WaOutboundMedia;
  requestedByUserId: string;
}

export const TENANT_ROLE_LABELS: Record<TenantRole, string> = {
  TENANT_ADMIN: 'Administrador de Constructora',
  OPERATIONS_MANAGER: 'Gerente de Operaciones',
  MEMBER: 'Integrante de Obra',
};

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  SITE_ADMIN: 'Administrador de Obra',
  SITE_CHIEF: 'Jefe de Obra / Oficina Técnica',
  FIELD_CHIEF: 'Jefe de Terreno',
  MACHINERY_CHIEF: 'Jefe de Maquinaria',
  BIM_COORDINATOR: 'Coordinador BIM',
  HSE_OFFICER: 'Prevencionista de Riesgos',
  WAREHOUSE_KEEPER: 'Bodeguero',
  PROCUREMENT: 'Adquisiciones',
  OPERATOR: 'Operador de Máquina',
  FIELD_WORKER: 'Obrero',
  AUDITOR_ITO: 'Auditor / ITO (Solo lectura)',
};

export { schedule } from './planning/cpm';
export { PlanInputSchema } from './planning/contracts';
export type { PlanInput, PlanTask, Schedule, ScheduledTask, StartReason } from './planning/contracts';
export { budgetBalanceClp, clpToUf, ufToClp } from './finance/money';
export { ScenarioInputSchema } from './finance/contracts';
export type { PlanningConstraint, ScenarioInput } from './finance/contracts';
export { simulate } from './finance/scenario';
export type { Scenario } from './finance/scenario';

export * from './automations/types';
export * from './automations/catalog';
export * from './automations/evaluator';
export * from './contact-phone';
export * from './voice-trial';

export { assistantCredential } from './assistant';
