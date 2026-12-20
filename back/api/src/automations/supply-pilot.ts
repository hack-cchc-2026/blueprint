import { ForbiddenException } from '@nestjs/common';
import type { AuthUserContext } from '../common/tenant-context';
import type { PrismaService } from '../prisma/prisma.service';

export const pilot = () => process.env.SUPPLY_PILOT === 'true';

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
  const crew = [env.SUPPLY_FIELD_WORKER_PHONE, env.SUPPLY_WAREHOUSE_KEEPER_PHONE, env.SUPPLY_SITE_CHIEF_PHONE];
  const phones = [...crew, env.SUPPLY_SUPPLIER_PHONE];
  return phones.every(value => /^\+[1-9]\d{7,14}$/.test(value || '')) &&
    new Set(phones).size === 4 && !crew.includes(env.SUPPLY_WHATSAPP_SENDER) &&
    (channel === 'CALL'
      ? phone === env.SUPPLY_SUPPLIER_PHONE && phone === env.VOICE_ALLOWED_DESTINATION
      : crew.includes(phone));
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
      projectId !== process.env.SUPPLY_PROJECT_ID || !pilotRecipient(channel, destination) ||
      (input.channel === 'CALL'
        ? !input.requestId || !input.objective
        : !input.sender || '+' + input.sender !== process.env.SUPPLY_WHATSAPP_SENDER)) throw denied();
  const step = await db.supplyStep.findFirst({
    where: {
      id: stepId, tenantId: ctx.tenantId, projectId, channel, destination, status: 'SENDING', providerJobId: null,
      coordination: {
        constraintIds: { equals: [constraintId] }, NOT: { caseKey: { startsWith: 'sim/' } },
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
