import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { inProject, Prisma, scopedClient, snapshot } from '@destraba/database';
import { CostClpSchema, UfPriceSchema } from '@destraba/shared/dist/finance/money';
import { LocalDateSchema } from '@destraba/shared/dist/planning/calendar';
import { TaskSchema } from '@destraba/shared/dist/planning/contracts';
import { schedule } from '@destraba/shared/dist/planning/cpm';
import { GovernanceService } from '../governance/governance.service';
import { activeHse, assertHseClear, auditHseDenial, hseBlocks, withHseGates } from '../governance/hse-gates';
import { ProjectGuard } from '../auth/project.guard';
import type { AuthUserContext } from '../common/tenant-context';
import { validationMessages } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';

const PublicationSchema = z.object({
  expectedVersion: z.number().int().min(0).max(2147483646),
  calendar: z.literal('CALENDAR_DAYS'),
  startDate: LocalDateSchema,
  valuationDate: LocalDateSchema,
  siteFixedDailyClp: CostClpSchema.max(18),
  ufRate: z.object({
    clpPerUf: z.string().regex(/^\d{1,14}(\.\d{1,10})?$/, 'Valor UF fuera de rango').pipe(UfPriceSchema),
    source: z.string().trim().min(1).max(200),
  }).strict().nullable(),
  tasks: z.array(TaskSchema.extend({
    durationDays: z.number().int().min(0).max(2147483647),
    name: z.string().trim().min(1).max(160),
    wbs: z.string().trim().min(1).max(64).regex(/^[^,\s]+$/, 'Usa una WBS sin comas ni espacios'),
  })).min(1),
}).strict();

const include = { tasks: true } as const;
const published = { kind: { in: ['BASE', 'REVISION'] } };
const conflict = () => new ConflictException('Ya existe otra versión. Actualiza la obra antes de publicar.');

@Injectable()
export class PlanRepository {
  private readonly db;

  constructor(private readonly prisma: PrismaService, private readonly guard: ProjectGuard, private readonly governance: GovernanceService) {
    this.db = scopedClient(prisma);
  }

  async read(user: AuthUserContext, projectId: string) {
    const ctx = await this.guard.authorize(user, projectId, 'plan.read');
    return inProject(ctx, () => this.db.$transaction(async tx => {
      const project = await tx.project.findFirst();
      if (!project) throw new NotFoundException('Obra no disponible.');
      const first = await tx.planVersion.findFirst({ where: published, orderBy: { versionNumber: 'asc' }, include });
      const last = first && await tx.planVersion.findFirst({ where: published, orderBy: { versionNumber: 'desc' }, include });
      const byDate = { orderBy: { createdAt: 'desc' as const } };
      const baseline = first && snapshot(first);
      const current = last && snapshot(last);
      const alerts = await activeHse(tx, ctx.tenantId, projectId);
      const lookahead = alerts.some(a => a.lookaheadConstraintId)
        ? (await tx.lookaheadState.findMany({ select: { payload: true } })).map(row => row.payload) : [];
      const planningConstraints = withHseGates(await tx.planningConstraint.findMany(byDate), alerts, lookahead);
      const blocks = hseBlocks(planningConstraints, alerts, lookahead);
      const versions = [...new Set(planningConstraints
        .filter(c => c.status === 'OPEN' || c.status === 'CONFIRMED')
        .map(c => c.planVersion)
        .filter((v): v is number => v !== null && v !== baseline?.version && v !== current?.version))];
      const references = versions.length ? await tx.planVersion.findMany({
        where: { ...published, versionNumber: { in: versions } }, include,
      }) : [];
      const tasks = await tx.actionItem.findMany(byDate);
      // The signed material movement is the source of the guide and folio, even
      // after it scrolls out of the 15 newest audit entries.
      const movements = tasks.some(t => t.constraintId) ? await tx.auditLog.findMany({
        where: { action: 'MATERIAL_RECEIVED', NOT: { payloadJson: { path: ['allocations'], equals: [] } } },
        select: { folio: true, payloadJson: true, createdAt: true }, orderBy: { createdAt: 'asc' },
      }) : [];
      type Receipt = { folio: string | null; guide?: string; poNumber?: string; quantity: number; receivedAt: Date };
      const receipts = new Map<string, Receipt[]>();
      for (const movement of movements) {
        const data = movement.payloadJson as { guide?: string; poNumber?: string;
          allocations?: {constraintId: string; quantity: number}[] } | null;
        for (const a of data?.allocations ?? []) {
          const history = receipts.get(a.constraintId) ?? [];
          history.push({ folio: movement.folio, guide: data?.guide, poNumber: data?.poNumber,
            quantity: a.quantity, receivedAt: movement.createdAt });
          receipts.set(a.constraintId, history);
        }
      }
      const actionItems = tasks.map(t => ({ ...t, receipts: receipts.get(t.constraintId ?? '') ?? [] }));
      const decisions = await tx.planningDecision.findMany(byDate);
      return {
        ...project, canPublish: ctx.permissions.includes('plan.publish'),
        baseline, current, citedPlans: references.map(snapshot).filter(v => v !== null),
        planError: first && (!baseline || !current)
          ? 'Plan incompleto. Revisa las partidas y la fecha de inicio del plan importado.' : null,
        buildingsCount: await tx.projectBuilding.count(),
        budgetAccounts: await tx.budgetAccount.findMany({ orderBy: { code: 'asc' } }),
        planningConstraints, hseBlocks: alerts.map(a => a.folio),
        hseBlockedWbs: [...new Set(blocks.flatMap(b => b.wbsCode ? [b.wbsCode] : []))],
        planningDecisions: decisions.map(d => ({ ...d, actionItems: actionItems.filter(a => a.decisionId === d.id) })),
        actionItems, auditLogs: await tx.auditLog.findMany({ ...byDate, take: 15 }),
      };
    }, { isolationLevel: 'RepeatableRead' }));
  }

  async publish(user: AuthUserContext, projectId: string, body: unknown) {
    const ctx = await this.guard.authorize(user, projectId, 'plan.publish');
    const parsed = PublicationSchema.safeParse(body);
    if (!parsed.success) throw new UnprocessableEntityException(validationMessages(parsed.error));
    const { expectedVersion, ...plan } = parsed.data;
    const version = expectedVersion + 1;
    try {
      schedule({
        projectId, version, calendar: plan.calendar, startDate: plan.startDate,
        tasks: plan.tasks.map(({ name, ...task }) => task),
      });
    } catch (error) {
      if (error instanceof RangeError) throw new UnprocessableEntityException(error.message);
      throw error;
    }
    const { tenantId, actorId } = ctx;
    try {
      return await inProject(ctx, () => this.db.$transaction(async tx => {
        const project = await tx.project.findFirst({ select: { demoKey: true, workingHoursJson: true } });
        if (!project) throw new ForbiddenException('No se puede publicar en esta obra.');
        const latest = await tx.planVersion.aggregate({ where: published, _max: { versionNumber: true } });
        if ((latest._max.versionNumber ?? 0) !== expectedVersion) throw conflict();
        await assertHseClear(tx, user, projectId, 'PLAN_PUBLISH', {});
        // Weekly imports share the sequence but never replace a published plan.
        const all = await tx.planVersion.aggregate({ _max: { versionNumber: true } });
        const versionNumber = (all._max.versionNumber ?? 0) + 1;
        const created = await tx.planVersion.create({ data: {
          tenantId, projectId, versionNumber, authorId: actorId,
          label: expectedVersion ? 'Revisión v' + versionNumber : 'Línea base',
          kind: expectedVersion ? 'REVISION' : 'BASE',
          startDate: plan.startDate, valuationDate: plan.valuationDate,
          calendarJson: {
            calendar: plan.calendar, workingHours: project.workingHoursJson,
            sameDayHandoffs: plan.tasks.flatMap(t => t.sameDayPredecessors?.length
              ? [{ wbs: t.wbs, predecessors: t.sameDayPredecessors }] : []),
          },
          siteFixedDailyClp: BigInt(plan.siteFixedDailyClp), ufRateJson: plan.ufRate ?? Prisma.DbNull,
        } });
        await tx.ganttTask.createMany({ data: plan.tasks.map(task => ({
          tenantId, projectId, planVersionId: created.id, wbsCode: task.wbs, name: task.name,
          durationDays: task.durationDays, predecessorsJson: task.predecessors,
          plannedStart: task.earliestStart, progressJson: task.progress,
        })) });
        await this.governance.appendAuditEntry(tx, {
          tenantId, projectId, actorUserId: actorId, actorEmail: user.email, action: 'PLAN_PUBLISHED',
          payload: { version: versionNumber, rolesVersion: ctx.rolesVersion, correlationId: ctx.correlationId },
        });
        return { version: versionNumber };
      }, { isolationLevel: 'RepeatableRead' }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) {
        throw conflict();
      }
      return auditHseDenial(error, this.prisma, this.governance);
    }
  }
}
