import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { HseAlert, Prisma, ScopedTransaction } from '@destraba/database';
import type { AuthUserContext } from '../common/tenant-context';
import type { LookaheadPlanRecord } from '../planning/lookahead.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { GovernanceService } from './governance.service';

type Transaction = Prisma.TransactionClient | ScopedTransaction;
type Alert = Pick<HseAlert, 'folio' | 'status' | 'constraintId' | 'lookaheadConstraintId'>;
type Constraint = { id: string; wbsCode: string };
type Target = { constraintId?: string | null; lookaheadConstraintId?: string | null; wbsCode?: string | null };

// Resolve the WBS using the same Gantt reference as the weekly import. An
// unlinked notification is informational and has no inferred work front.
export function hseBlocks(constraints: Constraint[], alerts: Alert[], lookaheadPayload: unknown) {
  const payloads = Array.isArray(lookaheadPayload) ? lookaheadPayload : [lookaheadPayload];
  const gantt = new Map(constraints.map(c => [c.id, c.wbsCode]));
  const lookahead = new Map(payloads.flatMap((p) => {
    const tasks = (p as LookaheadPlanRecord | null)?.tasks ?? [];
    return tasks.flatMap((t) => t.constraints.map((c) => [c.id, t.ganttRef || t.wbsCode] as const));
  }));
  return alerts.filter(a => a.status !== 'RESOLVED' && (a.constraintId || a.lookaheadConstraintId)).map(a => ({
    ...a, wbsCode: a.constraintId ? gantt.get(a.constraintId) : lookahead.get(a.lookaheadConstraintId!),
  }));
}

export function blocksTarget(block: ReturnType<typeof hseBlocks>[number], target: Target) {
  return Boolean((target.constraintId && target.constraintId === block.constraintId) ||
    (target.lookaheadConstraintId && target.lookaheadConstraintId === block.lookaheadConstraintId) ||
    (target.wbsCode && target.wbsCode === block.wbsCode));
}

export function withHseGates<T extends Constraint>(constraints: T[], alerts: Alert[], lookaheadPayload: unknown) {
  const blocks = hseBlocks(constraints, alerts, lookaheadPayload);
  return constraints.map(c => ({
    ...c, isHardGate: blocks.some(b => blocksTarget(b, { constraintId: c.id, wbsCode: c.wbsCode })),
  }));
}

// Acquire the project audit stream row before checking for hazards. Both a
// linked report and a guarded mutation hold this lock until their commit.
// Only the stream lock advances here, never a numbered folio.
export async function lockHse(tx: Transaction, projectId: string) {
  const id = 'project/' + projectId;
  await tx.auditCounter.upsert({ where: { id }, create: { id, sequence: 1 }, update: { sequence: { increment: 1 } } });
}

class HseDenial extends Error {
  constructor(readonly user: AuthUserContext, readonly projectId: string, readonly operation: string,
    readonly target: Target, readonly folios: string[], readonly forbidden = false) {
    super(forbidden ? 'Solo Prevención o Administración de la obra pueden firmar la liberación de seguridad.'
      : 'Bloqueo de seguridad ' + folios.join(', ') + '. Resuelve la urgencia antes de continuar.');
  }
}

export async function requireHseSigner(tx: Prisma.TransactionClient, user: AuthUserContext, projectId: string,
  operation: string, target: Target, folios: string[] = []) {
  // Verify the signer's current membership after waiting for the project lock.
  const signer = await tx.user.findFirst({
    where: { id: user.userId, tenantId: user.tenantId, isActive: true, tenant: { status: 'ACTIVE' },
      membership: { rolesVersion: user.rolesVersion },
      projectRoles: { some: { projectId, tenantId: user.tenantId, role: { in: ['SITE_ADMIN', 'HSE_OFFICER'] },
        project: { status: 'ACTIVE' } } } },
    select: { id: true },
  });
  if (!signer) {
    throw new HseDenial(user, projectId, operation, target, folios, true);
  }
}

export function activeHse(tx: Transaction, tenantId: string, projectId: string) {
  return tx.hseAlert.findMany({
    where: { tenantId, projectId, status: { not: 'RESOLVED' },
      OR: [{ constraintId: { not: null } }, { lookaheadConstraintId: { not: null } }] },
    select: { constraintId: true, lookaheadConstraintId: true, status: true, folio: true },
  });
}

export async function projectHseBlocks(tx: Transaction, scope: { tenantId: string; projectId: string }) {
  const alerts = await activeHse(tx, scope.tenantId, scope.projectId);
  if (!alerts.length) return [];
  const ids = alerts.flatMap(a => a.constraintId ? [a.constraintId] : []);
  const constraints = ids.length ? await tx.planningConstraint.findMany({
    where: { ...scope, id: { in: ids } }, select: { id: true, wbsCode: true },
  }) : [];
  const plans = alerts.some(a => a.lookaheadConstraintId)
    ? await tx.lookaheadState.findMany({ where: scope, select: { payload: true } }) : [];
  return hseBlocks(constraints, alerts, plans.map(p => p.payload));
}

export async function assertHseClear(tx: Transaction, user: AuthUserContext, projectId: string,
  operation: string, target: Target) {
  const scope = { tenantId: user.tenantId, projectId };
  await lockHse(tx, projectId);
  // Publishing replaces the whole plan, including tasks removed in the new
  // version. Checking only the submitted IDs would allow dropping a gate.
  const replace = ['PLAN_PUBLISH', 'LOOKAHEAD_PLAN_CREATED', 'LOOKAHEAD_PLAN_UPLOADED'].includes(operation);
  const active = await projectHseBlocks(tx, scope);
  if (!active.length) return;
  // A previous upload can point to the WBS that preceded a manual estimate.
  if (operation === 'WEEKLY_ACTION' && target.constraintId) {
    const current = await tx.planningConstraint.findFirst({
      where: { ...scope, id: target.constraintId }, select: { wbsCode: true },
    });
    if (current) target = { ...target, wbsCode: current.wbsCode };
  }
  const blocks = active.filter(b => replace || blocksTarget(b, target));
  if (blocks.length) throw new HseDenial(user, projectId, operation, target, blocks.map(b => b.folio));
}

// Persist the denial outside the transaction that was intentionally rolled back.
export async function auditHseDenial(error: unknown, prisma: PrismaService, governance: GovernanceService): Promise<never> {
  if (!(error instanceof HseDenial)) throw error;
  const { user, projectId, operation, target, folios, forbidden } = error;
  await governance.appendAuditEntry(prisma, {
    tenantId: user.tenantId, projectId, actorUserId: user.userId, actorEmail: user.email,
    action: 'HSE_GATE_DENIED', payload: { operation, ...target, folios, reason: forbidden ? 'ROLE' : 'ACTIVE_ALERT' },
  });
  throw forbidden ? new ForbiddenException(error.message) : new ConflictException(error.message);
}
