import { createHash, randomUUID } from 'node:crypto';
import { assertHseClear, auditHseDenial } from '../governance/hse-gates';
import { PlanRepository } from './plan-repository';
import { projectScenario, addDays } from './projection';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  budgetBalanceClp,
  type Scenario,
} from '@destraba/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { GovernanceService } from '../governance/governance.service';
import { DecisionOutbox } from './decision-outbox';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import type { AuthUserContext } from '../common/tenant-context';

const ACCOUNT_TYPE_NAMES: Record<string, string> = {
  MATERIALES: 'Materiales',
  SUBCONTRATOS: 'Subcontratos',
  PERSONAL: 'Personal',
  MAQUINARIA_PROPIA: 'Maquinaria Propia',
  OTROS_EXPLOTACION: 'Otros Costos de Explotación',
  GASTOS_GENERALES: 'Gastos Generales',
  OTROS_ADMIN: 'Otros Gastos de Administración',
};

const SimulateSchema = z.object({
  constraintId: z.string().min(1),
  costClp: z.string().regex(/^(0|[1-9]\d{0,14})$/, 'Costo CLP inválido'),
  recoverDays: z.number().int().nonnegative(),
});

const DecideSchema = SimulateSchema.extend({
  title: z.string().trim().min(2).max(200).optional(),
  status: z.enum(['APPROVED', 'REJECTED']),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Plan versions and decisions are immutable. Constraints also change in place.
function revision(version: number | undefined, constraints: {
  id: string; updatedAt: Date; status: string; slipDays: number;
}[], decisions: { id: string }[]) {
  return digest([version, constraints.map(c => [c.id, c.updatedAt, c.status, c.slipDays])
    .sort(([a], [b]) => String(a).localeCompare(String(b))), decisions.map(d => d.id).sort()]);
}

@Injectable()
export class PlanningApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: PlanRepository,
    private readonly governance: GovernanceService,
    private readonly outbox: DecisionOutbox,
  ) {}

  private async loadAndComputeProject(
    ctx: AuthUserContext,
    projectId: string,
    intervention?: { constraintId: string; costClp: string; recoverDays: number },
  ) {
    const project = await this.plans.read(ctx, projectId);
    return this.computeProject(project, intervention);
  }

  private computeProject(
    project: Awaited<ReturnType<PlanRepository['read']>>,
    intervention?: z.infer<typeof SimulateSchema>,
  ) {
    const { baseline, current, canPublish } = project;
    const ufRate = current?.ufRate ? { ...current.ufRate, date: current.valuationDate } : null;
    const taskNames = Object.fromEntries((current?.tasks ?? []).map(task => [task.wbs, task.name]));
    const accounts = project.budgetAccounts.map((acc) => {
      const budgetStr = acc.budgetClp !== null ? String(acc.budgetClp) : null;
      const committedStr = acc.committedClp !== null ? String(acc.committedClp) : null;
      const spentStr = acc.spentClp !== null ? String(acc.spentClp) : null;
      const balance = budgetBalanceClp({
        budgetClp: budgetStr,
        committedClp: committedStr,
        spentClp: spentStr,
      });
      return {
        code: acc.code,
        name: ACCOUNT_TYPE_NAMES[acc.accountType] || acc.accountType,
        budgetClp: budgetStr,
        committedClp: committedStr,
        spentClp: spentStr,
        balance,
      };
    });

    let scenario: Scenario | null = null;
    let planError = project.planError;

    if (baseline && current) {
      try {
        scenario = projectScenario(project.id, baseline, current, project.planningConstraints, project.planningDecisions, intervention, project.citedPlans);
      } catch (err) {
        if (intervention) throw new BadRequestException(
          err instanceof Error ? err.message : 'No se pudo simular el escenario con el motor CPM.',
        );
        if (!(err instanceof RangeError || err instanceof z.ZodError)) throw err;
        planError = 'No se pudo calcular el plan. Revisa las fechas, las partidas y sus dependencias.';
      }
    }

    return {
      baseline, current, planError, canPublish: canPublish && !planError, canDecide: canPublish && !planError,
      id: project.id,
      code: project.code,
      name: project.name,
      location: project.location,
      siteFixedDailyClp: current?.siteFixedDailyClp ?? String(project.siteFixedDailyClp),
      buildingsCount: project.buildingsCount,
      ufRate,
      taskNames,
      scenario,
      accounts,
      constraints: project.planningConstraints,
      hseBlocks: project.hseBlocks,
      hseBlockedWbs: project.hseBlockedWbs,
      revision: revision(current?.version, project.planningConstraints, project.planningDecisions),
      decisions: project.planningDecisions.map(({ idempotencyKey, requestFingerprint, ...d }) => d),
      actionItems: project.actionItems,
      auditLogs: project.auditLogs.map((a) => ({
        id: a.id,
        folio: a.folio,
        action: a.action,
        actorEmail: a.actorEmail,
        prevHash: a.prevHash,
        entryHash: a.entryHash,
        payloadJson: a.action === 'AI_ASK' ? null : a.payloadJson,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async getPortfolio(ctx: AuthUserContext) {
    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';

    const projects = await this.prisma.project.findMany({
      where: {
        tenantId: ctx.tenantId, status: 'ACTIVE',
        ...(!isElevated
          ? { id: { in: ctx.projectRoles.map((r) => r.projectId) } }
          : {}),
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });

    const computed = await Promise.all(
      projects.map((p) => this.loadAndComputeProject(ctx, p.id)),
    );

    return computed.sort((a, b) => {
      if (a.scenario && !b.scenario) return -1;
      if (!a.scenario && b.scenario) return 1;
      if (a.scenario && b.scenario) {
        const diff = BigInt(b.scenario.totalClp ?? '0') - BigInt(a.scenario.totalClp ?? '0');
        if (diff !== 0n) return diff > 0n ? 1 : -1;
        const delayDiff = (b.scenario.delayDays ?? 0) - (a.scenario.delayDays ?? 0);
        if (delayDiff !== 0) {
          return delayDiff;
        }
      }
      return a.name.localeCompare(b.name);
    });
  }

  async getProjectDetail(ctx: AuthUserContext, projectId: string) {
    return this.loadAndComputeProject(ctx, projectId);
  }

  async simulateDecision(ctx: AuthUserContext, projectId: string, body: unknown) {
    authorizeProjectAccess(ctx, projectId, 'read');
    const parsed = SimulateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message || 'Parámetros de simulación inválidos.',
      );
    }

    const project = await this.plans.read(ctx, projectId);
    if (project.planningConstraints.some(c => c.id === parsed.data.constraintId && c.isHardGate)) {
      throw new ConflictException('Partida bloqueada por seguridad. Resuelve la urgencia antes de simular.');
    }
    const detail = this.computeProject(project, parsed.data);

    if (!detail.scenario) throw new BadRequestException('La obra no tiene una planificación base publicada.');
    return {
      revision: detail.revision,
      projectId: detail.id,
      scenario: detail.scenario,
    };
  }

  async resolveDecision(ctx: AuthUserContext, projectId: string, body: unknown) {
    authorizeProjectAccess(ctx, projectId, 'write');
    if (!ctx.projectRoles.some(r => r.projectId === projectId && r.role === 'SITE_ADMIN')) {
      throw new ForbiddenException(
        'Solo el administrador de esta obra puede aprobar o rechazar decisiones.',
      );
    }
    const parsed = DecideSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message || 'Datos de decisión inválidos.',
      );
    }

    const input = parsed.data;
    const { tenantId, userId: decidedByUserId } = ctx;
    const scope = { tenantId, projectId };
    const { idempotencyKey, expectedRevision, constraintId, costClp, recoverDays, status } = input;
    const requestFingerprint = digest(input);
    const project = await this.plans.read(ctx, projectId);
    if (!project.canPublish) throw new ForbiddenException();
    const stale = () => new ConflictException('La obra cambió. Actualiza y vuelve a simular antes de decidir.');

    const result = await this.prisma.$transaction(async tx => {
      // Serialize reviewers per project. A retry may already have resolved the
      // constraint, so return its original receipt before running a new simulation.
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} AND "tenantId" = ${tenantId} FOR NO KEY UPDATE`;
      const authorized = await tx.user.findFirst({
        where: { id: decidedByUserId, tenantId, isActive: true, tenant: { status: 'ACTIVE' },
          projectRoles: { some: { projectId, role: 'SITE_ADMIN', project: { status: 'ACTIVE' } } } },
        select: { id: true },
      });
      if (!authorized) throw new ForbiddenException();
      if (idempotencyKey) {
        const existing = await tx.planningDecision.findFirst({
          where: { ...scope, decidedByUserId, idempotencyKey },
          select: { id: true, folio: true, requestFingerprint: true },
        });
        if (existing) {
          if (existing.requestFingerprint !== requestFingerprint) throw stale();
          return { receipt: { id: existing.id, folio: existing.folio }, created: false };
        }
      }
      const constraint = project.planningConstraints.find(c => c.id === constraintId);
      if (!constraint) throw new NotFoundException('Restricción no encontrada en esta obra.');
      if (!['OPEN', 'CONFIRMED'].includes(constraint.status)) throw stale();
      // Legacy clients without a revision may make the first decision only.
      if (!expectedRevision && project.planningDecisions.some(d => d.constraintId === constraintId)) throw stale();

      const latest = await tx.planVersion.findFirst({
        where: { ...scope, kind: { in: ['BASE', 'REVISION'] } },
        orderBy: { versionNumber: 'desc' }, select: { versionNumber: true },
      });
      const constraints = await tx.planningConstraint.findMany({ where: scope,
        select: { id: true, updatedAt: true, status: true, slipDays: true } });
      const decisions = await tx.planningDecision.findMany({ where: scope, select: { id: true } });
      const current = revision(latest?.versionNumber, constraints, decisions);
      if ((expectedRevision && current !== expectedRevision) ||
          current !== revision(project.current?.version, project.planningConstraints, project.planningDecisions)) throw stale();

      if (status === 'APPROVED') await assertHseClear(tx, ctx, projectId, 'DECISION', { constraintId, wbsCode: constraint.wbsCode });
      const simulated = this.computeProject(project, { constraintId, costClp, recoverDays });
      if (!simulated.scenario) throw new BadRequestException('La obra no tiene una planificación base publicada.');
      const projectedBenefitClp = simulated.scenario.projectedBenefitClp ?? '0';
      const title = input.title || (status === 'APPROVED'
        ? `Gestionar despacho urgente para ${constraint.taskName}`
        : `Rechazar medida sobre ${constraint.taskName}`);
      const remainingSlip = constraint.slipDays - recoverDays;
      const claimed = await tx.planningConstraint.updateMany({
        where: { ...scope, id: constraintId, status: constraint.status, updatedAt: constraint.updatedAt, slipDays: constraint.slipDays },
        data: status === 'APPROVED'
          ? { slipDays: remainingSlip, status: 'CONFIRMED', ...(constraint.supplyState === 'PENDING' && { supplyState: 'AUTHORIZED' }) }
          : { updatedAt: new Date() },
      });
      if (claimed.count !== 1) throw stale();
      const id = randomUUID();
      const audit = await this.governance.appendAuditEntry(tx, {
        ...scope, actorUserId: decidedByUserId, actorEmail: ctx.email, folioPrefix: 'DEC',
        action: 'PLANNING_DECISION_' + status,
        payload: folio => ({ decisionId: id, folio, constraintId, wbsCode: constraint.wbsCode,
          costClp, recoverDays, projectedBenefitClp }),
      });
      const receipt = await tx.planningDecision.create({
        data: { ...scope, id, constraintId, folio: audit.folio!, wbsCode: constraint.wbsCode, title,
          costClp, recoverDays, projectedBenefitClp, status, decidedByUserId, decidedByEmail: ctx.email,
          idempotencyKey, requestFingerprint },
        select: { id: true, folio: true },
      });
      if (status === 'APPROVED') {
        await tx.actionItem.create({
          data: { ...scope, constraintId, decisionId: id, title, ownerRole: 'Adquisiciones',
            dueDate: addDays(new Date().toISOString().slice(0, 10), 1), status: 'PENDING' },
        });
        await tx.decisionNotification.create({
          data: { ...scope, decisionId: id, ...this.outbox.modes(tenantId) },
        });
      }
      return { receipt, created: true };
    }).catch(error => auditHseDenial(error, this.prisma, this.governance));

    if (result.created && status === 'APPROVED') this.outbox.wake();

    return { ...await this.getProjectDetail(ctx, projectId), receipt: result.receipt };
  }
}
