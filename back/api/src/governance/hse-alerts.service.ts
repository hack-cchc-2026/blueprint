import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import type { LookaheadPlanRecord } from '../planning/lookahead.service';
import type { HseAlert, Prisma } from '@destraba/database';
import { z } from 'zod';
import type { AuthUserContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { GovernanceService } from './governance.service';
import { auditHseDenial, lockHse, projectHseBlocks, requireHseSigner } from './hse-gates';
import { closeCoveredDemands } from '../planning/supply-lifecycle';
import { RealtimeEventsService } from './realtime-events.service';

const field = (length: number) => z.string().trim().min(1).max(length);
const Report = z.object({
  projectId: field(128), front: field(160), description: field(2000),
  assigneeId: field(128), constraintId: field(128).optional(), lookaheadConstraintId: field(128).optional(),
  // A colon is reserved for internal, channel-qualified event IDs.
  requestId: field(128).regex(/^[\w-]+$/),
}).strict();
const Closure = z.object({ reason: field(1000) }).strict();

function canManage(user: AuthUserContext, projectId: string | null) {
  return user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER' ||
    user.projectRoles.some(role => role.projectId === projectId && ['HSE_OFFICER', 'SITE_ADMIN'].includes(role.role));
}

function visible(user: AuthUserContext): Prisma.HseAlertWhereInput {
  return {
    tenantId: user.tenantId,
    ...(user.tenantRole === 'MEMBER'
      ? { projectId: { in: user.projectRoles.map(r => r.projectId) }, project: { status: 'ACTIVE' } }
      : { OR: [{ projectId: null }, { project: { status: 'ACTIVE' } }] }),
  };
}

type ReportData = Omit<Prisma.HseAlertUncheckedCreateInput, 'folio'>;

@Injectable()
export class HseAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
    private readonly events: RealtimeEventsService,
  ) {}

  async list(user: AuthUserContext) {
    const scope = visible(user);
    // Keep every open case. Closed cases are a bounded history, never a limit on pending work.
    const [pending, closed] = await this.prisma.$transaction(async tx => Promise.all([
      tx.hseAlert.findMany({
        where: { ...scope, status: { not: 'RESOLVED' } }, orderBy: { createdAt: 'desc' },
      }),
      tx.hseAlert.findMany({
        where: { ...scope, status: 'RESOLVED' }, orderBy: { resolvedAt: 'desc' }, take: 20,
      }),
    ]), { isolationLevel: 'RepeatableRead' });
    return [...pending, ...closed];
  }

  async publish(user: AuthUserContext, input: unknown) {
    const parsed = Report.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Indica obra, frente, descripción y responsable válidos.');
    const body = parsed.data;
    if (!canManage(user, body.projectId)) throw new ForbiddenException('Solo Prevención o Administración de la obra pueden publicar urgencias.');
    const { alert } = await this.create({
      ...body, tenantId: user.tenantId, source: 'WEB',
      reporterId: user.userId, reporterName: user.fullName,
    }, user);
    return alert;
  }

  // The same inbound SiteEvent may trigger both the WhatsApp worker and an automation.
  async signal(input: {
    tenantId: string; projectId: string | null; eventKey: string; description: string;
    source: 'WHATSAPP' | 'AUTOMATION'; reporterName: string; actorId?: string;
  }) {
    return this.create({
      tenantId: input.tenantId, projectId: input.projectId, requestId: 'event:' + input.eventKey,
      source: input.source, reporterId: input.actorId ?? null, reporterName: input.reporterName,
      front: input.source === 'WHATSAPP' ? 'Aviso de WhatsApp' : 'Aviso automático',
      description: input.description.slice(0, 2000),
    });
  }

  private async create(data: ReportData, user?: AuthUserContext) {
    const { tenantId, requestId } = data;
    const projectId = data.projectId ?? null;
    const key = { tenantId, projectId, requestId };
    const retry = (alert: HseAlert) => {
      if (user && (alert.reporterId !== user.userId || alert.front !== data.front ||
        alert.description !== data.description || alert.assigneeId !== data.assigneeId ||
        (alert.lookaheadConstraintId ?? null) !== (data.lookaheadConstraintId ?? null) ||
        (alert.constraintId ?? null) !== (data.constraintId ?? null))) {
        throw new ConflictException('Este identificador ya se usó para otra urgencia.');
      }
      return { alert, created: false };
    };
    const result = await this.prisma.$transaction(async tx => {
      const project = projectId && await tx.project.findFirst({
        where: {
          id: projectId, tenantId, status: 'ACTIVE',
          tenant: { status: 'ACTIVE', ...(user && { users: { some: {
            id: user.userId, isActive: true, membership: { rolesVersion: user.rolesVersion },
          } } }) },
        },
        select: { name: true },
      });
      if (projectId && !project) throw new NotFoundException('Obra no disponible.');
      if (projectId && (data.lookaheadConstraintId || data.constraintId)) await lockHse(tx, projectId);
      const existing = await tx.hseAlert.findFirst({ where: key });
      if (existing) return retry(existing);
      if (user && projectId) {
        const lead = await tx.user.findFirst({
          where: {
            id: data.assigneeId!, tenantId, isActive: true, membership: { isNot: null },
            projectRoles: { some: { tenantId, projectId, role: { not: 'AUDITOR_ITO' } } },
          },
          select: { fullName: true },
        });
        if (!lead) throw new BadRequestException('El responsable debe estar activo y asignado a la obra.');
        data.assigneeName = lead.fullName;
        if (data.lookaheadConstraintId) {
          const plans = await tx.lookaheadState.findMany({ where: { tenantId, projectId },
            select: { planId: true, payload: true, version: true } });
          const row = plans.find(p => (p.payload as unknown as LookaheadPlanRecord).tasks.some(t =>
            t.constraints.some(c => c.id === data.lookaheadConstraintId)));
          const plan = row?.payload as unknown as LookaheadPlanRecord | undefined;
          const item = plan?.tasks.flatMap(task => task.constraints).find(item =>
            item.id === data.lookaheadConstraintId && item.category === 'SEGURIDAD' && item.approvalStatus === 'APPROVED');
          if (data.constraintId || !plan || !row || !item) throw new BadRequestException('Revisa la restricción de seguridad de esta obra.');
          // A new incident revokes any earlier sign-off, even across refreshes.
          item.releaseStatus = 'BLOQUEADA';
          item.updatedAt = plan.updatedAt = new Date().toISOString();
          plan.updatedBy = user.fullName;
          plan.version = row.version + 1;
          const result = await tx.lookaheadState.updateMany({
            where: { tenantId, projectId, planId: row.planId, version: row.version },
            data: { version: plan.version, payload: plan as unknown as Prisma.InputJsonValue },
          });
          await tx.lookaheadPlan.updateMany({
            where: { tenantId, projectId, id: row.planId }, data: { tasksJson: plan.tasks as unknown as Prisma.InputJsonValue },
          });
          if (!result.count) throw new ConflictException('Cambió el Lookahead. Actualiza la vista antes de publicar.');
        }
        if (data.constraintId && !await tx.planningConstraint.findFirst({
          where: { id: data.constraintId, tenantId, projectId }, select: { id: true },
        })) throw new BadRequestException('La restricción no pertenece a esta obra.');
      }
      const audit = await this.governance.appendAuditEntry(tx, {
        tenantId, projectId, actorUserId: data.reporterId, actorEmail: user?.email,
        action: 'HSE_PRIORITY_ALERT', folioPrefix: 'HSE',
        payload: { ...data },
      });
      const alert = await tx.hseAlert.create({
        data: { ...data, folio: audit.folio!, projectName: project ? project.name : null },
      });
      return { alert, created: true };
    }).catch(async error => {
      // A competing request may have committed after our read. Our audit rolls back too.
      if (error?.code !== 'P2002') throw error;
      const winner = await this.prisma.hseAlert.findFirst({ where: key });
      if (!winner) throw error;
      return retry(winner);
    });
    if (result.created) this.notify(result.alert);
    return result;
  }

  async ack(user: AuthUserContext, id: string) {
    return this.transition(user, id);
  }

  async resolve(user: AuthUserContext, id: string, input: unknown) {
    const parsed = Closure.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Indica el motivo de cierre de la urgencia.');
    return this.transition(user, id, parsed.data.reason);
  }

  private async transition(user: AuthUserContext, id: string, reason?: string) {
    const where = { ...visible(user), id };
    const { alert, changed } = await this.prisma.$transaction(async tx => {
      const current = await tx.hseAlert.findFirst({ where });
      if (!current) throw new NotFoundException('Urgencia no disponible.');
      const { projectId, tenantId } = current;
      const linked = projectId && (current.lookaheadConstraintId || current.constraintId);
      if (linked) await lockHse(tx, projectId);
      if (reason && linked) {
        await requireHseSigner(tx, user, projectId, 'HSE_RESOLVE', {
          constraintId: current.constraintId, lookaheadConstraintId: current.lookaheadConstraintId,
        }, [current.folio]);
      }
      const assigned = current.assigneeId === user.userId &&
        user.projectRoles.some(r => r.projectId === projectId && r.role !== 'AUDITOR_ITO');
      if (!canManage(user, projectId) && (reason || !assigned)) {
        throw new ForbiddenException('Tu rol no permite realizar esta acción.');
      }
      if (reason && current.status === 'OPEN') throw new ConflictException('Acusa recibo antes de resolver.');
      const blocks = linked && reason ? await projectHseBlocks(tx, { tenantId, projectId }) : [];
      const now = new Date();
      const result = await tx.hseAlert.updateMany({
        where: { ...where, status: reason ? 'ACKNOWLEDGED' : 'OPEN' },
        data: reason ? {
          status: 'RESOLVED', resolution: reason, resolvedAt: now,
          resolvedById: user.userId, resolvedByName: user.fullName,
        } : {
          status: 'ACKNOWLEDGED', acknowledgedAt: now,
          acknowledgedById: user.userId, acknowledgedByName: user.fullName,
        },
      });
      const updated = await tx.hseAlert.findFirst({ where });
      if (!updated) throw new NotFoundException('Urgencia no disponible.');
      if (!result.count) {
        if (reason && updated.resolution !== reason) throw new ConflictException('Ya se resolvió con otro motivo.');
        return { alert: updated, changed: false };
      }
      const covered = linked && reason ? await closeCoveredDemands(tx, { tenantId, projectId }, blocks, current.folio) : [];
      await this.governance.appendAuditEntry(tx, {
        tenantId, projectId, actorUserId: user.userId, actorEmail: user.email,
        folioPrefix: 'HSE', action: reason ? 'HSE_RESOLVED' : 'HSE_ACKNOWLEDGED',
        payload: { id, folio: updated.folio, status: updated.status, reason: reason ?? null, at: now.toISOString(),
          ...(covered.length && { covered }) },
      });
      return { alert: updated, changed: true };
    }).catch(error => auditHseDenial(error, this.prisma, this.governance));
    if (changed) this.notify(alert);
    return alert;
  }

  private notify(alert: HseAlert) {
    // Replicas publish a scoped invalidation only. Details are retrieved via authenticated GET.
    this.events.emit({
      type: 'hse_alert', tenantId: alert.tenantId, projectId: alert.projectId,
      alertId: alert.id, status: alert.status, folio: alert.folio,
      title: 'Urgencia de seguridad', detail: alert.status,
    });
  }
}
