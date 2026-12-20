import { chiefEnabled, chiefQuestions } from './supply-chief';
import { ForbiddenException } from '@nestjs/common';
import type { AuthUserContext } from '../common/tenant-context';
import type { PrismaService } from '../prisma/prisma.service';

export const pilot = () => process.env.SUPPLY_PILOT === 'true';

export const hostedPilot = () => pilot() && process.env.HOSTED_PILOT === 'true';
export const skipField = () => hostedPilot() && process.env.SUPPLY_SKIP_FIELD === 'true';
export const PILOT_POLL_MS = 1_000;

// The project and shortage alone can match both a weekly and a purchase-order rule.
export function inPilotScope(projectId?: string | null, ruleId?: string) {
  return !!projectId && !!ruleId && projectId === process.env.SUPPLY_PROJECT_ID &&
    ruleId === process.env.SUPPLY_RULE_ID && !!process.env.SUPPLY_CONSTRAINT_ID;
}

// Compare with the wall clock, independently of a scheduled scan's effective date.
export function pilotActive() {
  const utc = process.env.SUPPLY_PILOT_EXPIRES_AT || '';
  const expiry = Date.parse(utc);
  return Number.isFinite(expiry) && Date.now() < expiry &&
    new Date(expiry).toISOString() === utc.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
}

export function assertPilotActive() {
  if (pilot() && !pilotActive()) throw new ForbiddenException('La ventana autorizada del piloto no está vigente.');
}

export function pilotRecipient(channel: 'CALL' | 'WHATSAPP', phone: string) {
  const env = process.env;
  const crew = skipField() ? [env.SUPPLY_WAREHOUSE_KEEPER_PHONE, env.SUPPLY_SITE_CHIEF_PHONE]
    : [env.SUPPLY_FIELD_WORKER_PHONE, env.SUPPLY_WAREHOUSE_KEEPER_PHONE, env.SUPPLY_SITE_CHIEF_PHONE];
  const phones = [...crew, env.SUPPLY_SUPPLIER_PHONE];
  return phones.every(value => /^\+[1-9]\d{7,14}$/.test(value || '')) &&
    new Set(phones).size === phones.length && !crew.includes(env.SUPPLY_WHATSAPP_SENDER) &&
    (channel === 'CALL'
      ? phone === env.SUPPLY_SUPPLIER_PHONE && phone === env.VOICE_ALLOWED_DESTINATION
      : crew.includes(phone));
}

type ReplyScope = {
  tenantId: string; projectId?: string; fromPhone: string; capturedAt: Date; reference?: string;
};

type Question =
  | { kind: 'supply'; projectId: string; id: string; stage?: string; coordination?: { material: string; unit: string } }
  | { kind: 'mission'; projectId: string; id: string; missionId: string; actorUserId: string; updatedAt: Date };

// WhatsApp timestamps have one-second resolution. Never let an older text
// match a later question when the queue catches up after a restart.
const endOfSecond = (date: Date) => new Date(Math.floor(+date / 1000) * 1000 + 999);

async function supplyQuestions(db: PrismaService, input: ReplyScope): Promise<Question[]> {
  const { tenantId, projectId, fromPhone, capturedAt, reference } = input;
  if (!db.supplyStep) return [];
  const env = process.env;
  if (pilot() && (!pilotActive() || !env.SUPPLY_PROJECT_ID || !env.SUPPLY_CONSTRAINT_ID || !env.SUPPLY_RULE_ID ||
      (projectId && projectId !== env.SUPPLY_PROJECT_ID) ||
      !pilotRecipient('WHATSAPP', '+' + fromPhone))) return [];
  // Previously issued codes can identify a correction even after a first
  // response. The private pilot always enforces its tighter reply window.
  if (reference && !pilot()) {
    const step = await db.supplyStep.findFirst({
      where: {
        tenantId, projectId, channel: 'WHATSAPP', reference,
        createdAt: { lte: endOfSecond(capturedAt) },
        coordination: {
          project: { status: 'ACTIVE' }, NOT: { caseKey: { startsWith: 'sim/' } },
          rule: { enabled: true, continuous: true },
        },
      },
      select: { id: true, projectId: true, destination: true },
    });
    return step?.destination === '+' + fromPhone ? [{ kind: 'supply', id: step.id, projectId: step.projectId }] : [];
  }
  const postCall = chiefEnabled();
  const chief = pilot() && '+' + fromPhone === env.SUPPLY_SITE_CHIEF_PHONE;
  if (chief && !postCall) return [];
  const matches = await db.supplyStep.findMany({
    where: {
      tenantId, projectId: pilot() ? env.SUPPLY_PROJECT_ID : projectId,
      channel: 'WHATSAPP', destination: '+' + fromPhone, reference: reference || { not: null },
      ...(skipField() && !chief && {stage:{startsWith:'WAREHOUSE_'}}),
      ...(chief && {stage:{in:chiefQuestions}}),
      status: { in: ['SENDING', 'PENDING', 'SENT', 'DELIVERED'] },
      createdAt: { lte: endOfSecond(capturedAt) },
      deadline: { gte: capturedAt },
      coordination: {
        project: { status: 'ACTIVE' }, NOT: { caseKey: { startsWith: 'sim/' } },
        // A discrepancy may reach the chief before the other crew member replies.
        // Keep only that unanswered, time-bounded question open during review.
        OR: [
          { stage: { in: ['CHECK_STOCK', 'CONTACT_SUPPLIER'] } },
          { stage: 'REVIEW', missionId: null },
          ...(postCall ? [{stage:'REVIEW',missionId:{not:null},steps:{some:{channel:'CALL',status:'REPLIED'}}}] : []),
        ],
        rule: { enabled: true, continuous: true, armedModes: { path: ['WHATSAPP'], equals: 'real' } },
        ...(pilot() && { ruleId: env.SUPPLY_RULE_ID, constraintIds: { equals: [env.SUPPLY_CONSTRAINT_ID!] } }),
      },
    },
    select: { id: true, projectId: true, stage: true, coordination: { select: { material: true, unit: true, missionId:true, stage:true } } },
    take: 2,
  });
  if (postCall && matches.some(s => {
    const review = s.coordination.stage === 'REVIEW' && !!s.coordination.missionId;
    return review !== chiefQuestions.includes(s.stage) || (chief && !review);
  })) return [];
  return matches.map(step => ({ kind: 'supply', ...step }));
}

async function missionQuestions(db: PrismaService, input: ReplyScope): Promise<Question[]> {
  if (pilot() || !db.agentMission) return [];
  const { tenantId, projectId, fromPhone, capturedAt, reference } = input;
  const open = await db.agentMission.findMany({
    where: {
      tenantId, projectId: projectId ?? { not: null }, project: { status: 'ACTIVE' },
      OR: [
        { rule: { enabled: true, continuous: false } },
        { ruleId: null, entityType: { in: ['LOOKAHEAD_TASK', 'LOOKAHEAD_CHECKIN'] }, lookaheadPlan: { tenantId, status: 'ACTIVE' } },
      ],
      simulated: false, currentChannel: 'WHATSAPP',
      status: 'WAITING_REPLY', targetPhone: { not: null }, nextRetryAt: { gte: capturedAt },
    },
    select: {
      id: true, actorUserId: true, projectId: true, targetPhone: true, currentStepIndex: true,
      updatedAt: true, nextRetryAt: true,
      attempts: {
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
        select: { id: true, channel: true, stepIndex: true, status: true, recipient: true,
          providerJobId: true, createdAt: true, outboundPayload: true },
      },
    },
  });
  const matches: Question[] = [];
  for (const m of open) {
    const a = m.attempts[0];
    if (!m.projectId || !m.actorUserId || !m.nextRetryAt || m.nextRetryAt < capturedAt ||
        m.targetPhone?.replace(/\D/g, '') !== fromPhone || a?.channel !== 'WHATSAPP' ||
        a.stepIndex !== m.currentStepIndex || a.recipient.replace(/\D/g, '') !== fromPhone ||
        !a.providerJobId || !['PENDING', 'WAITING_REPLY', 'REPLIED_INCOMPLETE'].includes(a.status) ||
        a.createdAt > endOfSecond(capturedAt) ||
        (reference && !a.outboundPayload.toUpperCase().match(/#D[A-F0-9]{8}\b/g)?.includes(reference))) continue;
    matches.push({ kind: 'mission', id: a.id, missionId: m.id, actorUserId: m.actorUserId,
      updatedAt: m.updatedAt, projectId: m.projectId });
    if (matches.length === 2) break;
  }
  return matches;
}

// A shared inbox can serve several sites. Resolve both workflows together,
// before a site is assigned or either workflow is allowed to consume a reply.
export async function openWhatsappQuestion(db: PrismaService, input: ReplyScope) {
  if (!Number.isFinite(+input.capturedAt) || !input.fromPhone) return;
  const [supply, standard] = await Promise.all([supplyQuestions(db, input), missionQuestions(db, input)]);
  const matches = [...supply, ...standard];
  if (matches.length > 1) return { kind: 'ambiguous' as const };
  return matches[0];
}

export async function openSupplyQuestion(db: PrismaService, input: ReplyScope) {
  const match = await openWhatsappQuestion(db, input);
  return match?.kind === 'supply' ? match : undefined;
}

type Reservation = {
  stepId?: string;
  projectId?: string;
  destination: string;
} & ({ channel: 'CALL'; requestId?: string; objective?: string } | { channel: 'WHATSAPP'; sender?: string });

// The step ID comes from SupplyMonitor, never an HTTP body. Verify its durable
// reservation too, so a generic call, a dispatch and a paused rule cannot send.
export async function assertPilotReservation(db: PrismaService, ctx: AuthUserContext, input: Reservation) {
  assertPilotActive();
  const denied = () => new ForbiddenException('Solo se permite la coordinación de abastecimiento autorizada.');
  const { stepId, projectId, channel, destination } = input;
  const constraintId = process.env.SUPPLY_CONSTRAINT_ID;
  if (ctx.tenantRole !== 'TENANT_ADMIN' || !stepId || !projectId || !constraintId ||
      projectId !== process.env.SUPPLY_PROJECT_ID || !process.env.SUPPLY_RULE_ID || !pilotRecipient(channel, destination) ||
      (input.channel === 'CALL'
        ? !input.requestId || !input.objective
        : !input.sender || '+' + input.sender !== process.env.SUPPLY_WHATSAPP_SENDER)) throw denied();
  const step = await db.supplyStep.findFirst({
    where: {
      ...(skipField() && channel === 'WHATSAPP' && (destination === process.env.SUPPLY_SITE_CHIEF_PHONE
        ? { OR: [{ stage: 'REPORT_REVIEW' }, { stage: { startsWith: 'CHIEF_' } }] }
        : { stage: { startsWith: 'WAREHOUSE_' } })),
      id: stepId, tenantId: ctx.tenantId, projectId, channel, destination, status: 'SENDING', providerJobId: null,
      coordination: {
        ruleId: process.env.SUPPLY_RULE_ID, constraintIds: { equals: [constraintId] }, NOT: { caseKey: { startsWith: 'sim/' } },
        rule: { enabled: true, continuous: true, armedByUserId: ctx.userId, armedModes: { path: ['pilot'], equals: true } },
        ...(input.channel === 'CALL' && {
          stage: 'CONTACT_SUPPLIER',
          mission: {
            actorUserId: ctx.userId, entityType: 'SUPPLY', simulated: false,
            targetPhone: destination, status: 'TRIAL_READY',
            attempts: { some: {
              id: input.requestId, recipient: destination, channel, status: 'PENDING',
              outboundPayload: input.objective, providerJobId: null,
            } },
          },
        }),
      },
    },
    select: { id: true },
  });
  if (!step) throw denied();
}
