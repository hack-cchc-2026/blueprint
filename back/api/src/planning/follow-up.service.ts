import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { LocalDateSchema } from '@destraba/shared/dist/planning/calendar';
import { z } from 'zod';
import { projectContext } from '../auth/project.guard';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import type { AuthUserContext } from '../common/tenant-context';
import { validationError } from '../common/validation';
import { GovernanceService } from '../governance/governance.service';
import { assertHseClear, auditHseDenial } from '../governance/hse-gates';
import { lockProject } from '../projects/warehouse.service';
import { PrismaService } from '../prisma/prisma.service';

const evidence = z.string().trim().min(2, 'Indica el respaldo de la acción.').max(1000);
const actionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('commit'), evidence, promisedDate: LocalDateSchema }).strict(),
  z.object({ action: z.literal('complete'), evidence }).strict(),
  z.object({ action: z.literal('verify'), evidence }).strict(),
]);
const estimateInput = z.object({
  wbsCode: z.string().trim().min(1).max(64), evidence, expectedUpdatedAt: z.string().datetime(),
  slipDays: z.number().int().min(0).max(365),
}).strict();

@Injectable()
export class FollowUpService {
  constructor(private readonly prisma: PrismaService, private readonly governance: GovernanceService) {}

  async estimate(ctx: AuthUserContext, projectId: string, constraintId: string, body: unknown) {
    projectContext(ctx, projectId, 'plan.publish');
    const parsed = estimateInput.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error);
    const { wbsCode, slipDays, evidence: estimateEvidence, expectedUpdatedAt } = parsed.data;
    const scope = { tenantId: ctx.tenantId, projectId };
    return this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const old = await tx.planningConstraint.findFirst({
        where: { ...scope, id: constraintId, status: { in: ['OPEN','CONFIRMED'] },
          updatedAt: new Date(expectedUpdatedAt), decisions: { none: { status: 'APPROVED' } } },
      });
      if (!old || old.supplyState === 'RECEIVED') {
        throw new ConflictException('La traba cambió o ya tiene una decisión aprobada. Actualiza la obra.');
      }
      const plan = await tx.planVersion.findFirst({
        where: { ...scope, kind: { in: ['BASE','REVISION'] } }, orderBy: { versionNumber: 'desc' },
        select: { versionNumber: true, tasks: { where: { wbsCode }, select: { id: true } } },
      });
      if (!plan?.tasks.length) throw new BadRequestException('Elige una partida de la planificación vigente.');
      await assertHseClear(tx, ctx, projectId, 'ESTIMATE', { constraintId, wbsCode: old.wbsCode });
      if (wbsCode !== old.wbsCode) await assertHseClear(tx, ctx, projectId, 'ESTIMATE', { constraintId, wbsCode });
      const result = await tx.planningConstraint.update({
        where: { ...scope, id: constraintId },
        data: { wbsCode, slipDays, slipKnown: true, estimateEvidence, planVersion: plan.versionNumber },
      });
      await this.governance.appendAuditEntry(tx, {
        ...scope, actorUserId: ctx.userId, actorEmail: ctx.email, folioPrefix: 'PLN', action: 'CONSTRAINT_ESTIMATED',
        payload: { constraintId, planVersion: plan.versionNumber, wbsCode, slipDays, estimateEvidence,
          previousWbs: old.wbsCode, previousDays: old.slipKnown ? old.slipDays : null },
      });
      return result;
    }).catch(error => auditHseDenial(error, this.prisma, this.governance));
  }

  async act(ctx: AuthUserContext, projectId: string, id: string, body: unknown) {
    authorizeProjectAccess(ctx, projectId, 'write');
    const parsed = actionInput.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error);
    const input = parsed.data;
    const role = (name: string) => ctx.projectRoles.some(r => r.projectId === projectId && r.role === name);
    const scope = { tenantId: ctx.tenantId, projectId };
    return this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const task = await tx.actionItem.findFirst({ where: { ...scope, id }, include: { constraint: true } });
      if (!task) throw new NotFoundException('Tarea no encontrada en esta obra.');
      const c = task.constraint;
      const verify = input.action === 'verify';
      const owner = task.ownerRole === 'Adquisiciones' ? 'PROCUREMENT'
        : task.ownerRole === 'Jefe de Obra' ? 'SITE_CHIEF' : task.ownerRole;
      if (!role('SITE_ADMIN') && !role(verify ? 'SITE_CHIEF' : owner)) {
        throw new ForbiddenException('Esta acción requiere al responsable de la tarea o a la jefatura autorizada.');
      }
      if (task.status !== (verify ? 'DONE' : 'PENDING') || (input.action === 'commit' && task.commitment)) {
        throw new ConflictException('La tarea cambió o no admite esta acción. Actualiza el seguimiento.');
      }
      if (input.action === 'commit') {
        if (c?.supplyState === 'RECEIVED') throw new ConflictException('El material ya se recibió.');
        if (c?.supplyState === 'AUTHORIZED') {
          await tx.planningConstraint.update({ where: { ...scope, id: c.id }, data: { supplyState: 'COMMITTED' } });
        }
      } else if (c?.supplyState && c.supplyState !== 'RECEIVED') {
        throw new ConflictException('Todavía falta material. Registra la recepción antes de completar la tarea.');
      }
      if (verify) await assertHseClear(tx, ctx, projectId, 'TASK_VERIFY', { constraintId: c?.id, wbsCode: c?.wbsCode });
      const now = new Date();
      const updated = await tx.actionItem.update({
        where: { ...scope, id },
        data: input.action === 'commit' ? { commitment: input.evidence, promisedDate: input.promisedDate }
          : verify ? { status: 'VERIFIED', verificationEvidence: input.evidence, verifiedBy: ctx.email, verifiedAt: now }
          : { status: 'DONE', completionEvidence: input.evidence, completedBy: ctx.email, completedAt: now },
      });
      const close = verify && c && !await tx.actionItem.count({
        where: { ...scope, constraintId: c.id, status: { not: 'VERIFIED' } },
      });
      if (close && c) {
        await tx.planningConstraint.update({
          where: { ...scope, id: c.id },
          data: { status: 'RESOLVED', slipDays: 0, ...(c.supplyState && { supplyState: 'VERIFIED' }) },
        });
      }
      const audit = await this.governance.appendAuditEntry(tx, {
        ...scope, actorUserId: ctx.userId, actorEmail: ctx.email, folioPrefix: 'SEG',
        action: 'TASK_' + input.action.toUpperCase(),
        payload: { taskId: id, constraintId: task.constraintId, ...input, closed: !!close },
      });
      return { ...updated, folio: audit.folio };
    }).catch(error => auditHseDenial(error, this.prisma, this.governance));
  }
}
