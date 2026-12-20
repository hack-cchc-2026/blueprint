import { readQuantity } from './supply-quantity';
import { chiefBrief, chiefEnabled, nextChiefStep } from './supply-chief';
import { questionStages, supplierQuestions, relatedReply, stopRequested, type CrewRole, type Reply } from './supply-dialogue';
import { supplyMessage } from './supply-message';
import { fieldAgent, warehouseAgent, procurementAgent, deliveryAgent } from './supply-agents';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { Prisma, type AutomationRule, type SupplyCase, type SupplyStep } from '@destraba/database';
import { evaluateWorkingHoursWindow, type AutomationRuleDefinition, type WorkingHoursPolicy } from '@destraba/shared';
import { sessionAllowed } from '../auth/demo-session';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import type { AuthUserContext } from '../common/tenant-context';
import { normalized } from '../common/normalized';
import { ContactsService } from '../contacts/contacts.service';
import { GovernanceService } from '../governance/governance.service';
import { blocksTarget, projectHseBlocks, lockHse } from '../governance/hse-gates';
import { RealtimeEventsService, detectHseCritical } from '../governance/realtime-events.service';
import { RoleSimulatorService } from '../omnichannel/role-simulator.service';
import { PrismaService } from '../prisma/prisma.service';
import { VoiceService } from '../voice/voice.service';
import { VoiceHistory } from '../voice/voice-history';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { supplyPriorities } from './supply-priority';
import { assertPilotActive, hostedPilot, skipField, inPilotScope, openSupplyQuestion, pilot, PILOT_POLL_MS } from './supply-pilot';
import { voiceResult } from './voice-result';
import {
  assertManager,
  businessDeadline,
  checkRule,
  checkedModes,
  digits,
  masked,
  sameUnit,
  supplierFields,
  unitLabel,
  type Audience,
  type Modes,
  type Proposal,
  type Role,
  type Scope,
} from './supply-policy';
import { candidates, definition, resolveAudience, supplyRoles, type Candidate } from './supply-source';

function bestPriority(ids: string[], map: Awaited<ReturnType<typeof supplyPriorities>>) {
  return ids.flatMap((id) => map.get(id) ?? []).sort((a, b) => b.priority - a.priority)[0];
}
const include = {
  rule: true,
  steps: { orderBy: { createdAt: 'asc' } },
  project: { select: { workingHoursJson: true, name: true, status: true } },
} satisfies Prisma.SupplyCaseInclude;
type Case = Prisma.SupplyCaseGetPayload<{ include: typeof include }>;
type Stage =
  | 'CHECK_STOCK'
  | 'CONTACT_SUPPLIER'
  | 'VALIDATE_COMMITMENT'
  | 'TRACK_RECEIPT'
  | 'VERIFY'
  | 'REVIEW'
  | 'CLOSED'
  | 'CANCELLED';
const owner: Record<Stage, string> = {
  CHECK_STOCK: 'Bodega',
  CONTACT_SUPPLIER: 'Proveedor',
  VALIDATE_COMMITMENT: 'Adquisiciones',
  TRACK_RECEIPT: 'Bodega',
  VERIFY: 'Jefatura',
  REVIEW: 'Jefatura',
  CLOSED: 'Jefatura',
  CANCELLED: 'Jefatura',
};
const scopeOf = ({ tenantId, projectId }: Scope) => ({ tenantId, projectId });
const hours = (c: Case) => c.project.workingHoursJson as unknown as WorkingHoursPolicy;
const params = (c: Case) => definition(c.rule).actions[0].params;
const people = (c: Case) => c.audience as unknown as Audience;
const json = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v));
const plus = (now: Date, ms = 15_000) => new Date(+now + ms);
const stopped = ['CLOSED', 'CANCELLED'];
const stockRespondents = () => skipField() ? ['WAREHOUSE_KEEPER'] : ['FIELD_WORKER', 'WAREHOUSE_KEEPER'];
const stepOf = (c: Case, stage: string) => c.steps.find((s) => s.stage === stage);
const accepted = ['SENT', 'DELIVERED', 'SIMULATED', 'REPLIED'];
type Incoming = Scope & {
  chatId: string; fromPhone: string; text: string; isGroup?: boolean;
  capturedAt?: Date; supplyStepId?: string;
};

// PostgreSQL owns all transitions. The lease only divides work between replicas.
// A permanent unique reservation for each outward effect protects against a
// process dying between provider acceptance and writing the acknowledgement.
@Injectable()
export class SupplyMonitor {
  private readonly log = new Logger(SupplyMonitor.name);
  constructor(
    private db: PrismaService,
    private contacts: ContactsService,
    @Inject(forwardRef(() => VoiceService)) private voice: VoiceService,
    @Inject(forwardRef(() => WhatsappService)) private wa: WhatsappService,
    private simulator: RoleSimulatorService,
    private realtime: RealtimeEventsService,
    private governance: GovernanceService,
  ) {}

  modes(tenantId: string): Modes {
    return { CALL: this.voice.getTransportMode(tenantId), WHATSAPP: this.wa.getTransportMode(tenantId) };
  }

  async arm(ctx: AuthUserContext, rule: AutomationRuleDefinition): Promise<Modes> {
    assertPilotActive();
    const modes = checkedModes(this.modes(ctx.tenantId));
    const projectId = rule.projectId!;
    if (pilot() && !inPilotScope(projectId, rule.id))
      throw new ForbiddenException('La obra o regla no está autorizada en este ensayo.');
    if (modes.CALL === 'sim') {
      if (pilot()) throw new ConflictException('Usa la simulación de vista previa antes del ensayo privado.');
      return modes;
    }
    const status = await this.wa.getStatus(ctx);
    const sender = status.info && 'number' in status.info && status.info.number;
    if (!status.readyToSend || !sender || !this.voice.isConfigured) {
      throw new ConflictException(
        'Se necesita una cuenta de WhatsApp de obra conectada y voz configurada antes de activar los canales reales.',
      );
    }
    if (this.voice.trialRequired && ctx.tenantRole !== 'TENANT_ADMIN')
      throw new ForbiddenException('El ensayo de voz requiere administración de empresa.');
    if (pilot()) {
      const config = rule.actions[0].params;
      const scope = { tenantId: ctx.tenantId, projectId };
      const matches = (await candidates(this.db, scope, rule, new Date())).filter(
        (item) => item.constraintIds.length === 1 && item.constraintIds[0] === process.env.SUPPLY_CONSTRAINT_ID,
      );
      if (
        matches.length !== 1 ||
        matches[0].blocked ||
        config.notifyChief !== true ||
        JSON.stringify(config.channelLadder) !== '["CALL","ESCALATE_INTERNAL"]' ||
        !['WEEKLY_PLAN_SHORTAGE', 'PO_DELAYED_OR_NO_DISPATCH'].includes(rule.trigger.type)
      )
        throw new ConflictException(
          'El ensayo requiere una demanda identificada, aviso a jefatura y una sola llamada.',
        );
      const audience = await resolveAudience(
        this.db,
        this.contacts,
        scope,
        matches[0].supplier,
        matches[0].material,
        config,
      );
      if (
        supplyRoles().some(
          (role) => audience[role].reason || audience[role].phone !== process.env['SUPPLY_' + role + '_PHONE'],
        )
      )
        throw new ConflictException('Revisa los participantes del ensayo antes de activarlo.');
      const targets = supplyRoles().map((role) => process.env['SUPPLY_' + role + '_PHONE'] ?? '');
      if (
        !this.voice.trialRequired ||
        process.env.SUPPLY_PROJECT_ID !== projectId ||
        !process.env.SUPPLY_CONSTRAINT_ID ||
        process.env.VOICE_ALLOWED_DESTINATION !== process.env.SUPPLY_SUPPLIER_PHONE ||
        !targets.every((t) => /^\+[1-9]\d{7,14}$/.test(t)) ||
        new Set(targets).size !== supplyRoles().length ||
        targets.some((t) => t !== process.env.SUPPLY_SUPPLIER_PHONE && digits(t) === digits(sender)) ||
        digits(process.env.SUPPLY_WHATSAPP_SENDER ?? '') !== digits(sender)
      )
        throw new ForbiddenException('Revisa la configuración privada del ensayo.');
      assertPilotActive();
    }
    return {
      ...modes,
      sender: digits(sender),
      caller: this.voice.phoneNumber,
      trial: this.voice.trialRequired,
      pilot: pilot(),
    };
  }

  private async actor(rule: AutomationRule) {
    assertPilotActive();
    if (pilot() && (!inPilotScope(rule.projectId, rule.id) || !(rule.armedModes as Modes | null)?.pilot))
      throw new ForbiddenException();
    if (!rule.enabled || !rule.continuous || !rule.armedByUserId || !rule.projectId) throw new ForbiddenException();
    const user = await this.db.user.findFirst({
      where: { id: rule.armedByUserId, tenantId: rule.tenantId, isActive: true, tenant: { status: 'ACTIVE' } },
      include: {
        membership: true,
        tenant: true,
        projectRoles: { where: { projectId: rule.projectId, project: { status: 'ACTIVE' } } },
      },
    });
    if (!user?.membership || !sessionAllowed(user)) throw new ForbiddenException();
    const ctx: AuthUserContext = {
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
      fullName: user.fullName,
      tenantName: user.tenant.name,
      tenantSlug: user.tenant.slug,
      tenantRole: user.membership.role,
      rolesVersion: user.membership.rolesVersion,
      projectRoles: user.projectRoles,
    };
    checkRule(ctx, definition(rule));
    const armed = rule.armedModes as Modes | null;
    const current = checkedModes(this.modes(rule.tenantId));
    if (
      !armed ||
      armed.CALL !== current.CALL ||
      armed.WHATSAPP !== current.WHATSAPP ||
      (armed.CALL === 'real' &&
        ((armed.pilot != null && armed.pilot !== pilot()) ||
          (armed.trial != null && armed.trial !== this.voice.trialRequired) ||
          (armed.caller && armed.caller !== this.voice.phoneNumber)))
    ) {
      throw new ConflictException('Cambió el transporte. Revisa los modos y vuelve a activar la regla.');
    }
    return ctx;
  }

  async preview(ctx: AuthUserContext, rule: AutomationRuleDefinition) {
    const scope = { tenantId: ctx.tenantId, projectId: rule.projectId! };
    const modes = this.modes(ctx.tenantId);
    const config = rule.actions[0].params;
    const items = (await candidates(this.db, scope, rule, new Date())).filter(
      (item) =>
        !pilot() || !inPilotScope(scope.projectId, rule.id) ||
        (item.constraintIds.length === 1 && item.constraintIds[0] === process.env.SUPPLY_CONSTRAINT_ID),
    );
    return Promise.all(
      items.map(async (item) => {
        const members = await resolveAudience(this.db, this.contacts, scope, item.supplier, item.material, config);
        const participants = supplyRoles()
          .filter((r) => r !== 'SITE_CHIEF' || config.notifyChief)
          .map((role) => {
            const channel = role === 'SUPPLIER' ? 'CALL' : 'WHATSAPP';
            const person = members[role];
            return {
              role,
              name: person.name || 'Sin asignar',
              phone: masked(person.phone) || '—',
              channel,
              mode: modes[channel],
              reason: person.reason || (item.blocked ? 'Restricción de seguridad o datos incompatibles.' : null),
            };
          });
        return { title: item.title, remaining: item.remaining, unit: item.unit, participants,
          ...(pilot() && { constraintIds: item.constraintIds, orderId: item.orderId }) };
      }),
    );
  }

  async list(ctx: AuthUserContext, projectId: string) {
    authorizeProjectAccess(ctx, projectId, 'read');
    const records = await this.db.supplyCase.findMany({
      where: { tenantId: ctx.tenantId, projectId, project: { status: 'ACTIVE' } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        caseKey: true,
        ruleId: true,
        projectId: true,
        missionId: true,
        constraintIds: true,
        title: true,
        remaining: true,
        unit: true,
        stage: true,
        owner: true,
        detail: true,
        nextCheckAt: true,
        proposal: true,
        folio: true,
        updatedAt: true,
        mission: { select: { status: true, targetPhone: true, actorUserId: true } },
        steps: {
          select: { stage: true, channel: true, status: true, detail: true, evidence: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const scope = { tenantId: ctx.tenantId, projectId };
    const priorities = await supplyPriorities(this.db, scope, new Date());
    const manual = new Set(
      (
        await this.db.planningConstraint.findMany({
          where: {
            ...scope,
            id: { in: records.filter((r) => r.stage === 'VERIFY').flatMap((r) => r.constraintIds) },
            supplyState: 'RECEIVED',
            tasks: { none: {} },
          },
          select: { id: true },
        })
      ).map((r) => r.id),
    );
    return records
      .map((record) => {
        const risk = bestPriority(record.constraintIds, priorities);
        const { caseKey, mission, ...visible } = record;
        const trialReady =
          ctx.tenantRole === 'TENANT_ADMIN' &&
          record.stage === 'CONTACT_SUPPLIER' &&
          mission?.actorUserId === ctx.userId &&
          mission.status === 'TRIAL_READY';
        const simulated = caseKey.startsWith('sim/');
        const needsReceiptVerification =
          record.stage === 'VERIFY' &&
          (!record.constraintIds.length || record.constraintIds.some((id) => manual.has(id))) &&
          !record.steps.some((step) => step.stage === 'RECEIPT_SIGNED');
        return {
          ...visible,
          simulated,
          needsReceiptVerification,
          trialReady,
          trialDestination: trialReady ? masked(mission?.targetPhone) : null,
          proposal: record.proposal ? { ...(record.proposal as Proposal), simulated } : null,
          priority: risk?.priority ?? 0,
          priorityReason: risk?.reason,
        };
      })
      .sort((a, b) => b.priority - a.priority);
  }

  private emit(c: SupplyCase) {
    this.realtime.emit({ ...scopeOf(c), type: 'mission_updated', title: c.title, detail: c.detail, status: c.stage });
  }

  private async verifyReceipt(ctx: AuthUserContext, c: Case, reason: string) {
    if (!ctx.projectRoles.some((r) => r.projectId === c.projectId && ['SITE_CHIEF', 'SITE_ADMIN'].includes(r.role)))
      throw new ForbiddenException();
    if (c.stage !== 'VERIFY' || c.remaining !== 0 || stepOf(c, 'RECEIPT_SIGNED'))
      throw new ConflictException('No hay una recepción pendiente de firma.');
    const scope = scopeOf(c);
    await this.db.$transaction(async (tx) => {
      await lockHse(tx, c.projectId);
      const rows = await tx.planningConstraint.findMany({
        where: { ...scope, id: { in: c.constraintIds } },
        include: { tasks: true },
      });
      const blocks = await projectHseBlocks(tx, scope);
      if (
        rows.length !== c.constraintIds.length ||
        rows.some(
          (r) =>
            r.status !== 'RESOLVED' ||
            r.shortageQty !== 0 ||
            blocks.some((b) => blocksTarget(b, { constraintId: r.id, wbsCode: r.wbsCode })) ||
            (r.tasks.length
              ? r.supplyState !== 'VERIFIED' || r.tasks.some((t) => t.status !== 'VERIFIED')
              : r.supplyState !== 'RECEIVED'),
        ) ||
        (rows.length && rows.every((r) => r.tasks.length))
      )
        throw new ConflictException('Revisa las tareas y la cobertura antes de verificar.');
      if (
        !rows.length &&
        (!c.orderId ||
          blocks.length ||
          !(await tx.purchaseOrder.count({
            where: { ...scope, id: c.orderId, status: 'CLOSED', remainingQty: 0 },
          })) ||
          !(await tx.auditLog.count({
            where: {
              ...scope,
              action: 'MATERIAL_RECEIVED',
              payloadJson: { path: ['purchaseOrderId'], equals: c.orderId },
            },
          })))
      )
        throw new ConflictException('Se necesita recepción registrada y sin bloqueos de seguridad.');
      const audit = await this.governance.appendAuditEntry(tx, {
        ...scope,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'ABA',
        action: 'SUPPLY_RECEIPT_SIGNED',
        payload: { caseId: c.id, reason },
      });
      await tx.supplyCase.update({
        where: { id: c.id, stage: 'VERIFY', updatedAt: c.updatedAt },
        data: { nextCheckAt: new Date(), folio: audit.folio },
      });
      await tx.supplyStep.create({
        data: {
          ...scope,
          caseId: c.id,
          stage: 'RECEIPT_SIGNED',
          status: 'VERIFIED',
          channel: 'INTERNAL',
          detail: reason,
        },
      });
    });
    this.emit(c);
  }

  async action(ctx: AuthUserContext, id: string, input: { action?: string; reason?: string }) {
    const c = await this.db.supplyCase.findFirst({ where: { tenantId: ctx.tenantId, id }, include });
    if (!c) throw new NotFoundException();
    authorizeProjectAccess(ctx, c.projectId, 'read');
    const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (
      !['CANCEL', 'RESUME', 'VERIFY_RECEIPT'].includes(input?.action || '') ||
      reason.length < 3 ||
      reason.length > 500
    )
      throw new BadRequestException('Indica acción y motivo de revisión.');
    if (stopped.includes(c.stage) || (c.leaseUntil && c.leaseUntil > new Date()))
      throw new ConflictException('Gestión cerrada o en proceso.');
    if (input.action === 'VERIFY_RECEIPT') {
      await this.verifyReceipt(ctx, c, reason);
      return { ok: true };
    }
    assertManager(ctx, c.projectId);
    if (input.action === 'CANCEL') {
      await this.move(c, ctx, 'CANCELLED', reason, new Date());
    } else {
      if (c.stage !== 'REVIEW') throw new ConflictException('La gestión no requiere revisión.');
      await this.actor(c.rule);
      const snapshot = await resolveAudience(this.db, this.contacts, scopeOf(c), c.supplier, c.material, params(c));
      if (supplyRoles().some((r) => (r !== 'SITE_CHIEF' || params(c).notifyChief) && snapshot[r].reason))
        throw new ConflictException('Corrige los contactos antes de reanudar.');
      // A human may take over an uncertain contact. A review never resets its one-shot reservation.
      if (
        c.steps.some((s) => s.status === 'SAFETY') &&
        (await this.db.hseAlert.count({ where: { ...scopeOf(c), status: { not: 'RESOLVED' } } }))
      )
        throw new ConflictException('Resuelve la señal con Prevención.');
      if (stepOf(c, 'FIELD_CLOSED'))
        throw new ConflictException('Comprueba el aviso de cierre en el historial. No se repetirá el envío.');
      const contacted = c.steps.some((s) => ['SUPPLIER_CALL', 'FIELD_WORKER', 'WAREHOUSE_KEEPER'].includes(s.stage));
      const next = !c.remaining ? 'VERIFY' : contacted ? 'VALIDATE_COMMITMENT' : 'CHECK_STOCK';
      const note =
        contacted && !c.proposal ? 'Seguimiento manual con Adquisiciones. Sin compromiso automático. ' : '';
      await this.move(c, ctx, next, note + reason, new Date(), { audience: json(snapshot) }, true);
    }
    return { ok: true };
  }

  async discover(rule: AutomationRule, now: Date, ids?: string[]) {
    const ctx = await this.actor(rule);
    const scope = { tenantId: rule.tenantId, projectId: rule.projectId! };
    const items = await candidates(this.db, scope, definition(rule), now);
    const handled: string[] = [];
    for (const item of items) {
      if (ids && !item.constraintIds.some((id) => ids.includes(id))) continue;
      if (
        pilot() &&
        (scope.projectId !== process.env.SUPPLY_PROJECT_ID ||
          item.constraintIds.length !== 1 ||
          item.constraintIds[0] !== process.env.SUPPLY_CONSTRAINT_ID)
      )
        continue;
      await this.openCase(rule, ctx, scope, item, now);
      handled.push(...item.constraintIds);
    }
    return handled;
  }

  private async openCase(rule: AutomationRule, ctx: AuthUserContext, scope: Scope, item: Candidate, now: Date) {
    const { blocked, ...data } = item;
    const audience = await resolveAudience(
      this.db,
      this.contacts,
      scope,
      item.supplier,
      item.material,
      definition(rule).actions[0].params,
    );
    const opened = await this.db
      .$transaction(async (tx) => {
        const key = { ...scope, caseKey: ((rule.armedModes as Modes).CALL === 'sim' ? 'sim/' : '') + item.caseKey };
        const episodes = await tx.supplyCase.findMany({
          where: { ...scope, OR: [{ caseKey: key.caseKey }, { caseKey: { startsWith: key.caseKey + '/' } }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, stage: true, constraintIds: true, sourceRuleIds: true },
        });
        const old = episodes.find((row) => !stopped.includes(row.stage)) ?? episodes[0];
        let caseKey = key.caseKey;
        if (old) {
          const fresh = item.constraintIds.filter(
            (id) => !episodes.some((episode) => episode.constraintIds.includes(id)),
          );
          if (stopped.includes(old.stage) && fresh.length) caseKey += '/' + fresh[0];
          else {
            if (!stopped.includes(old.stage) && (fresh.length || !old.sourceRuleIds.includes(rule.id))) {
              await tx.supplyCase.update({
                where: { id: old.id },
                data: {
                  constraintIds: [...new Set([...old.constraintIds, ...fresh])],
                  sourceRuleIds: [...new Set([...old.sourceRuleIds, rule.id])],
                },
              });
            }
            return;
          }
        }
        const created = await tx.supplyCase.create({
          data: {
            ...scope,
            ...data,
            caseKey,
            ruleId: rule.id,
            sourceRuleIds: [rule.id],
            audience: json(audience),
            owner: 'Bodega',
            detail: 'Contrastar el saldo con terreno y bodega.',
            nextCheckAt: now,
          },
        });
        const run = await tx.automationRun.create({
          data: {
            ...scope,
            ruleId: rule.id,
            actorUserId: ctx.userId,
            mode: 'LIVE',
            triggerSource: 'SCHEDULED',
            itemsEvaluated: 1,
            itemsMatched: 1,
            summary: 'Seguimiento abierto · ' + item.title,
            traceJson: [],
            deferredEntityIds: [created.id, ...item.constraintIds],
          },
        });
        const audit = await this.governance.appendAuditEntry(tx, {
          ...scope,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          folioPrefix: 'ABA',
          action: 'SUPPLY_OPENED',
          payload: { caseId: created.id, ruleId: rule.id, runId: run.id, remaining: item.remaining },
        });
        await tx.automationRule.update({
          where: { id: rule.id, enabled: true, continuous: true },
          data: { lastRunAt: now, runCount: { increment: 1 } },
        });
        return tx.supplyCase.update({ where: { id: created.id }, data: { folio: audit.folio } });
      })
      .catch((e) => {
        if (e.code !== 'P2002') throw e;
      });
    if (opened) this.emit(opened);
  }

  async scanDueSupply(now: Date = new Date()) {
    const due = await this.db.automationRule.findMany({
      where: { continuous: true, enabled: true, nextScanAt: { lte: now } },
      orderBy: [{ nextScanAt: 'asc' }, { id: 'asc' }],
      take: 25,
    });
    for (const rule of due) {
      const claim = await this.db.automationRule.updateMany({
        where: {
          id: rule.id,
          enabled: true,
          continuous: true,
          nextScanAt: rule.nextScanAt,
          updatedAt: rule.updatedAt,
        },
        data: { nextScanAt: plus(now, 60_000) },
      });
      if (!claim.count) continue;
      try {
        await this.discover(rule, now);
      } catch (error) {
        if (error instanceof ForbiddenException || error instanceof ConflictException) {
          await this.db.automationRule.updateMany({
            where: { id: rule.id, armedByUserId: rule.armedByUserId, nextScanAt: plus(now, 60_000) },
            data: { enabled: false, nextScanAt: null },
          });
          await this.db.automationRun.create({
            data: {
              tenantId: rule.tenantId,
              projectId: rule.projectId,
              ruleId: rule.id,
              mode: 'LIVE',
              status: 'FAILED',
              triggerSource: 'SCHEDULED',
              summary: 'Seguimiento pausado. Revisa permisos y modos de transporte.',
              traceJson: [],
            },
          });
        } else this.log.warn('Error de detección en la regla ' + rule.id);
      }
    }
    const cases = await this.db.supplyCase.findMany({
      where: {
        nextCheckAt: { lte: now },
        rule: { enabled: true, continuous: true },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      },
      orderBy: [{ nextCheckAt: 'asc' }, { id: 'asc' }],
      take: 25,
      select: { id: true, projectId: true, tenantId: true, constraintIds: true },
    });
    // Bound parallelism across independent worksites. A slow phone provider at
    // one project should not keep other teams waiting for a warehouse check.
    const queues = new Map<string, typeof cases>();
    for (const row of cases) {
      const queue = queues.get(row.projectId) ?? [];
      queue.push(row);
      queues.set(row.projectId, queue);
    }
    const sites = [...queues.values()];
    const next = async () => {
      while (sites.length) {
        const work = sites.shift()!;
        if (work.length > 1) {
          const risk = await supplyPriorities(this.db, scopeOf(work[0]), now);
          work.sort(
            (a, b) =>
              (bestPriority(b.constraintIds, risk)?.priority ?? 0) -
              (bestPriority(a.constraintIds, risk)?.priority ?? 0),
          );
        }
        for (const { id } of work) {
          try {
            await this.process(id, now);
          } catch (error) {
            this.log.warn('Revisión pendiente en ' + id + ' (' + (error as Error).name + ').');
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, sites.length) }, next));
  }

  private async move(
    c: Case,
    ctx: AuthUserContext,
    stage: Stage,
    detail: string,
    now: Date,
    extra: Prisma.SupplyCaseUncheckedUpdateInput = {},
    resume = false,
    availability = false,
  ) {
    const summary = await this.db.$transaction(async (tx) => {
      const result = await tx.supplyCase.update({
        where: { id: c.id, stage: c.stage, updatedAt: c.updatedAt },
        data: {
          stage,
          detail,
          owner: owner[stage],
          nextCheckAt: stopped.includes(stage) ? null : now,
          ...extra,
        },
      });
      await tx.supplyStep.create({
        data: {
          ...scopeOf(c),
          caseId: c.id,
          stage: availability ? 'AVAILABILITY_REQUEST' : stage + '/' + randomUUID(),
          channel: 'INTERNAL',
          status: stage,
          detail,
          createdAt: now,
        },
      });
      const audit = await this.governance.appendAuditEntry(tx, {
        ...scopeOf(c),
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'ABA',
        action: 'SUPPLY_' + stage,
        payload: { caseId: c.id, from: c.stage, detail, remaining: result.remaining },
      });
      await tx.supplyCase.update({ where: { id: c.id }, data: { folio: audit.folio } });
      if (c.missionId && ['VALIDATE_COMMITMENT', 'REVIEW', 'VERIFY', 'CANCELLED', 'CLOSED'].includes(stage)) {
        const proposal = result.proposal as Proposal | null;
        await tx.agentMission.updateMany({
          where: { id: c.missionId, status: { in: ['COORDINATING', 'TRIAL_READY', 'WAITING_REPLY'] } },
          data: {
            status: stage === 'REVIEW' ? 'ESCALATED' : proposal ? 'ACHIEVED' : 'CANCELLED',
            outcomeSummary: detail,
            resolvedAt: now,
            nextRetryAt: null,
            ...(proposal && { extractedDataJson: json(proposal) }),
          },
        });
      }
      if (resume)
        await tx.supplyStep.updateMany({
          where: { caseId: c.id, status: { in: ['CORRECTION', 'FAILED', 'UNKNOWN', 'SAFETY'] } },
          data: { status: 'REVIEWED' },
        });
      await tx.supplyStep.updateMany({
        where: { caseId: c.id, status: 'QUEUED', ...(!skipField() && { stage: { not: 'REPORT_' + stage } }) },
        data: { status: 'CANCELLED' },
      });
      if (!skipField() && !resume && params(c).notifyChief && ['VALIDATE_COMMITMENT', 'REVIEW'].includes(stage)) {
        await tx.supplyStep.createMany({
          skipDuplicates: true,
          data: [
            {
              ...scopeOf(c),
              caseId: c.id,
              stage: 'REPORT_' + stage,
              channel: 'WHATSAPP',
              status: 'QUEUED',
              detail,
              createdAt: now,
            },
          ],
        });
      }
      return result;
    });
    this.emit(summary);
  }

  private async claimSupplyStep(
    c: Case,
    stage: string,
    channel: string,
    destination: string,
    detail: string,
    now: Date,
    reference?: string,
  ) {
    const reserved = await this.db.supplyStep.createManyAndReturn({
      skipDuplicates: true,
      data: [
        {
          ...scopeOf(c),
          caseId: c.id,
          stage,
          channel,
          destination,
          reference,
          detail,
          status: 'SENDING',
          createdAt: now,
          deadline: businessDeadline(now, hours(c), 15),
        },
      ],
    });
    return reserved[0];
  }

  private async verifyRecipient(c: Case, role: Role, voiceOnly = false) {
    const live = await this.db.automationRule.findFirstOrThrow({
      where: { id: c.ruleId, ...scopeOf(c), continuous: true, enabled: true },
    });
    const actor = await this.actor(live);
    const audience = await resolveAudience(
      this.db,
      this.contacts,
      scopeOf(c),
      c.supplier,
      c.material,
      definition(live).actions[0].params,
    );
    const current = audience[role];
    // A supplier call relies on the confirmations of the original crew.
    const required = role === 'SUPPLIER'
      ? supplyRoles().filter(r => r !== 'SITE_CHIEF' || params(c).notifyChief)
      : [role];
    if (
      required.some(r => audience[r].reason || people(c)[r].id !== audience[r].id ||
        people(c)[r].phone !== audience[r].phone) ||
      !(await this.db.supplyCase.count({ where: { id: c.id, stage: c.stage, project: { status: 'ACTIVE' } } }))
    )
      throw new ConflictException('Destinatario o caso modificado.');
    const armed = live.armedModes as Modes;
    if (
      live.armedByUserId !== c.rule.armedByUserId ||
      armed.CALL !== (c.rule.armedModes as Modes).CALL ||
      armed.sender !== (c.rule.armedModes as Modes).sender ||
      armed.caller !== (c.rule.armedModes as Modes).caller
    )
      throw new ConflictException('La autorización de la regla cambió.');
    if (armed.CALL === 'real' && armed.sender && !voiceOnly) {
      const state = await this.wa.getStatus(actor);
      if (
        !state.readyToSend ||
        !state.info ||
        !('number' in state.info) ||
        digits(state.info.number ?? '') !== armed.sender
      )
        throw new ConflictException('Cambió el emisor de WhatsApp autorizado.');
    }
    if (pilot()) {
      const allow = process.env['SUPPLY_' + role + '_PHONE'];
      if (
        !allow ||
        current.phone !== allow ||
        process.env.SUPPLY_PROJECT_ID !== c.projectId ||
        c.constraintIds.length !== 1 ||
        c.constraintIds[0] !== process.env.SUPPLY_CONSTRAINT_ID
      )
        throw new ForbiddenException('Fuera del ensayo autorizado.');
    }
    if (
      role === 'SUPPLIER' &&
      armed.CALL === 'real' &&
      (await this.db.supplyStep.count({
        where: {
          tenantId: c.tenantId,
          destination: current.phone,
          status: 'OPT_OUT',
          coordination: { NOT: { caseKey: { startsWith: 'sim/' } } },
        },
      }))
    )
      throw new ConflictException('El proveedor pidió detener el contacto.');
    if (role === 'SUPPLIER' || role === 'FIELD_WORKER' || role === 'WAREHOUSE_KEEPER') {
      const constraints = await this.db.planningConstraint.findMany({
        where: { ...scopeOf(c), id: { in: c.constraintIds } },
      });
      const blocks = await projectHseBlocks(this.db, scopeOf(c));
      if (
        constraints.length !== c.constraintIds.length ||
        (!constraints.length && blocks.length) ||
        constraints.some((row) =>
          blocks.some((b) => blocksTarget(b, { constraintId: row.id, wbsCode: row.wbsCode })),
        ) ||
        (constraints.length && constraints.reduce((sum, row) => sum + (row.shortageQty ?? 0), 0) !== c.remaining)
      )
        throw new ConflictException('Cambió la disponibilidad de la partida.');
      if (
        c.orderId &&
        !(await this.db.purchaseOrder.count({
          where: {
            ...scopeOf(c),
            id: c.orderId,
            ...(c.remaining > 0 && { status: 'OPEN', remainingQty: { gte: c.remaining } }),
          },
        }))
      )
        throw new ConflictException('Cambió la orden.');
    }
    return actor;
  }

  private async message(c: Case, role: Role, stage: string, body: string, now: Date, reply = false) {
    if (skipField() && role !== 'WAREHOUSE_KEEPER' && role !== 'SITE_CHIEF') throw new ForbiddenException();
    const ctx = await this.verifyRecipient(c, role);
    const target = people(c)[role];
    const ref = reply ? '#D' + randomUUID().slice(0, 8).toUpperCase() : undefined;
    const rows = role === 'SUPPLIER' || !c.constraintIds.length ? [] : await this.db.planningConstraint.findMany({
      where: { ...scopeOf(c), id: { in: c.constraintIds } },
      select: { taskName:true, wbsCode:true, requiredQty:true, erpSummary:true },
      orderBy: { wbsCode:'asc' },
    });
    // A new case starts a fresh chat for each recipient, even after a restart.
    const followUp = skipField() && c.steps.some(s =>
      s.channel === 'WHATSAPP' && s.destination === target.phone && accepted.includes(s.status));
    const text = supplyMessage(c, rows, c.project.name, target.name, role, stage, body,
      skipField() ? 'live-demo' : pilot(), followUp);
    const old = stepOf(c, stage);
    const step = old
      ? (
          await this.db.supplyStep.updateMany({
            where: { id: old.id, status: 'QUEUED' },
            data: {
              status: 'SENDING',
              destination: target.phone,
              detail: body,
              deadline: businessDeadline(now, hours(c), 15),
            },
          })
        ).count
        ? old
        : null
      : await this.claimSupplyStep(c, stage, 'WHATSAPP', target.phone, body, now, ref);
    if (!step) return;
    const mode = (c.rule.armedModes as Modes).WHATSAPP;
    let status = 'UNKNOWN',
      providerJobId: string | undefined,
      simulatedReply: string | undefined;
    try {
      const sent = await this.wa.sendMessage(
        ctx,
        { to: target.phone, message: text, projectId: c.projectId, transportMode: mode },
        {
          skipOperationalSignals: true,
          simulationId: step.id,
          forceSim: mode === 'sim',
          supply: true,
          supplyStepId: step.id,
          supplyReference: ref,
          supplyFollowUp: followUp,
          expectedSender: (c.rule.armedModes as Modes).sender,
        },
      );
      if (sent.queued && sent.jobId) {
        providerJobId = String(sent.jobId);
        if (mode === 'sim') {
          status = 'SIMULATED';
          simulatedReply = sent.simulatedReply?.text;
        } else {
          const outcome = await this.wa.waitForSend(ctx, providerJobId, 3500);
          status = outcome.status;
        }
      }
    } catch {
      status = 'UNKNOWN';
    }
    await this.db.supplyStep.updateMany({
      where: { id: step.id, status: 'SENDING' },
      data: { status, providerJobId },
    });
    if (mode === 'sim' && reply && simulatedReply && ref) {
      const fromPhone = digits(target.phone);
      await this.handleReply(
        { ...scopeOf(c), chatId: fromPhone + '@c.us', fromPhone, text: simulatedReply, supplyStepId: step.id },
        now,
        true,
      );
    }
    if (status === 'UNKNOWN' || status === 'FAILED') throw new ConflictException('No se pudo confirmar el envío.');
    return status;
  }

  async handleReply(input: Incoming, now = new Date(), simulated = false) {
    const from = digits(input.fromPhone);
    const refs = input.text.toUpperCase().match(/#D[A-F0-9]{8}\b/g);
    if (input.isGroup || !from || input.chatId !== from + '@c.us' || (refs?.length ?? 0) > 1) return false;
    let stepId = input.supplyStepId;
    if (!simulated && (!refs || pilot())) {
      const question = await openSupplyQuestion(this.db, {
        tenantId: input.tenantId, projectId: input.projectId, fromPhone: from,
        capturedAt: input.capturedAt ?? now, reference: refs?.[0],
      });
      if (!question || (stepId && question.id !== stepId)) return false;
      stepId = question.id;
    }
    if (!stepId && !refs) return false;
    const step = await this.db.supplyStep.findFirst({
      where: { tenantId: input.tenantId, projectId: input.projectId, channel: 'WHATSAPP', id: stepId, reference: refs?.[0] },
      include: { coordination: { include } },
    });
    if (!step?.destination || digits(step.destination) !== from) return false;
    const c = step.coordination;
    if ((c.rule.armedModes as Modes).WHATSAPP !== (simulated ? 'sim' : 'real')) return false;
    if (stopped.includes(c.stage) || !c.rule.enabled) return true;
    const role = step.stage.startsWith('CHIEF_') ? 'SITE_CHIEF' : step.stage.startsWith('FIELD')
      ? 'FIELD_WORKER'
      : step.stage.startsWith('SUPPLIER')
        ? 'SUPPLIER'
        : 'WAREHOUSE_KEEPER';
    try {
      await this.verifyRecipient(c, role);
    } catch {
      return true;
    }
    const evidence = input.text
      .replace(/#D[A-F0-9]{8}\b/i, '')
      .trim()
      .slice(0, 2000);
    if (!evidence || step.evidence === evidence) return true;
    const critical = detectHseCritical(evidence);
    if (!critical && !relatedReply(evidence, step.stage, c.material, c.unit)) return true;
    const replyStatus = critical ? 'SAFETY' : stopRequested(evidence) ? 'OPT_OUT' : 'REPLIED';
    await this.db.$transaction(async (tx) => {
      const changed = await tx.supplyStep.updateMany({
        where: { id: step.id, status: { in: ['SENT', 'DELIVERED', 'SIMULATED', 'PENDING', 'SENDING'] } },
        data: { evidence, status: replyStatus, deadline: now },
      });
      const corrected =
        !changed.count &&
        (await tx.supplyStep.updateMany({
          where: { id: step.id, status: 'REPLIED', evidence: { not: evidence } },
          data: { status: replyStatus === 'REPLIED' ? 'CORRECTION' : replyStatus, evidence, deadline: now },
        }));
      if (changed.count || (corrected && corrected.count))
        await tx.supplyCase.update({ where: { id: c.id }, data: { nextCheckAt: now } });
    });
    this.emit(c);
    return true;
  }

  private async crewTurn(c: Case, role: CrewRole, decision: Reply, now: Date) {
    const stages = questionStages[role];
    const report = [...stages].reverse().map(stage => stepOf(c, stage)).find(Boolean);
    // A review can still receive answers to previously sent questions. Never
    // start a new conversation there, or replay receipts on historical cases.
    if (c.stage === 'REVIEW' && (!report || !report.deadline || +now - +report.deadline > 900_000)) return false;
    if (decision.kind === 'ask') {
      await this.message(c, role, decision.stage, decision.detail, now, true);
      return false;
    }
    if (decision.kind === 'wait' || !report) return false;
    const unresolved = decision.kind === 'review' && decision.unresolved;
    // A timed-out clarification still closes a real exchange. Complete silence
    // on the initial question never warrants a receipt.
    const answered = stages.some((stage) => {
      const turn = stepOf(c, stage);
      return turn?.status === 'REPLIED' && turn.evidence;
    });
    if (!answered || (report.status !== 'REPLIED' && !(unresolved && accepted.includes(report.status)))) return false;
    const stage = role + (unresolved ? '_UNRESOLVED' : '_ACK');
    const old = stepOf(c, stage);
    if (old) return accepted.includes(old.status);
    const quantity = !unresolved && report.evidence && readQuantity(report.evidence, c.unit);
    const detail = [
      '✅ Recibimos tu respuesta sobre ' + c.material + '.',
      quantity ? 'Registramos ' + quantity.label + (role === 'FIELD_WORKER' ? ' de faltante.' : ' en bodega.') : '',
      decision.kind === 'review' ? decision.guide : '',
      decision.kind === 'review' ? 'Jefatura revisará los datos antes de continuar.' : '',
      '¡Gracias por tu ayuda! 🙌',
    ].filter(Boolean).join('\n');
    const status = await this.message(c, role, stage, detail, now);
    return !!status && accepted.includes(status);
  }

  private async checkStock(c: Case, ctx: AuthUserContext, codes: string[], now: Date) {
    const store = warehouseAgent(c, c.steps, now);
    if (skipField()) {
      const done = await this.crewTurn(c, 'WAREHOUSE_KEEPER', store, now);
      if (c.stage === 'REVIEW') return;
      // A clarified count may differ from the ledger. Only a comparable shortage
      // and a confirmed receipt allow the demo's informational call.
      if (store.kind === 'review' && (store.warehouseCount == null || store.warehouseCount >= c.available + c.remaining))
        return this.move(c, ctx, 'REVIEW', store.detail, now);
      if (!done || (store.kind !== 'confirmed' && store.kind !== 'review')) return;
      return this.move(c, ctx, 'CONTACT_SUPPLIER', 'Bodega confirma un faltante. Consultar disponibilidad y plazos.', now);
    }
    const field = fieldAgent(c, codes, c.steps, now);
    const fieldDone = await this.crewTurn(c, 'FIELD_WORKER', field, now);
    const storeDone = await this.crewTurn(c, 'WAREHOUSE_KEEPER', store, now);
    if (c.stage === 'REVIEW') return;
    const issues = [field, store].flatMap(result => result.kind === 'review' ? [result.detail] : []);
    if (issues.length) return this.move(c, ctx, 'REVIEW', issues.join(' '), now);
    if (!fieldDone || !storeDone || field.kind !== 'confirmed' || store.kind !== 'confirmed') return;
    await this.move(
      c,
      ctx,
      'CONTACT_SUPPLIER',
      'Terreno y bodega confirman que persiste el faltante. Consultar al proveedor.',
      now,
    );
  }

  // A discrepancy can justify an informational inquiry, never a dispatch.
  // Record the administrator's choice separately from the one-use dial action.
  async requestAvailability(ctx: AuthUserContext, id: string, key: string, body: unknown) {
    if (!pilot() || skipField() || ctx.tenantRole !== 'TENANT_ADMIN' || !key) throw new ForbiddenException();
    if (body == null || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
      throw new BadRequestException('La consulta no admite destinatario, cantidad ni instrucciones externas.');
    const c = await this.db.supplyCase.findFirst({
      where: { tenantId: ctx.tenantId, id, stage: 'REVIEW', missionId: null,
        rule: { enabled: true, armedByUserId: ctx.userId } }, include,
    });
    const now = new Date();
    if (!c || c.remaining <= 0 || c.proposal || (c.leaseUntil && c.leaseUntil > now) ||
        !evaluateWorkingHoursWindow(now, hours(c)).withinWindow ||
        !stockRespondents().every(role => {
          const reply = stepOf(c, role);
          return reply?.status === 'REPLIED' && reply.evidence && accepted.includes(stepOf(c, role + '_ACK')?.status ?? '');
        }) || !['SENT', 'DELIVERED'].includes(stepOf(c, 'REPORT_REVIEW')?.status ?? '') ||
        c.steps.some(s => s.channel === 'CALL' || s.stage === 'AVAILABILITY_REQUEST' ||
          ['SAFETY', 'CORRECTION', 'UNKNOWN', 'FAILED', 'OPT_OUT'].includes(s.status)))
      throw new ConflictException('Se necesita una revisión vigente con las respuestas y el aviso a jefatura.');
    await this.voice.assertTrial(ctx, key, people(c).SUPPLIER.phone);
    await this.verifyRecipient(c, 'SUPPLIER');
    await this.move(c, ctx, 'CONTACT_SUPPLIER',
      'Consulta informativa autorizada. Disponibilidad y plazos, sin definir cantidades ni solicitar despacho.',
      now, {}, false, true);
    return { status: 'AVAILABILITY_REQUEST' };
  }

  // Explicit operator action only. Keep both provider records and reuse the same
  // mission, recipient, original objective and audit trail. Never retry automatically.
  async retryBusy(ctx: AuthUserContext, key: string) {
    const now = new Date();
    if (!pilot() || process.env.HOSTED_PILOT !== 'true' || ctx.tenantRole !== 'TENANT_ADMIN' ||
        !inPilotScope(process.env.SUPPLY_PROJECT_ID,process.env.SUPPLY_RULE_ID)) throw new ForbiddenException();
    const c = await this.db.supplyCase.findFirstOrThrow({where:{
      tenantId:ctx.tenantId,projectId:process.env.SUPPLY_PROJECT_ID,ruleId:process.env.SUPPLY_RULE_ID,
      stage:'REVIEW',missionId:{not:null},rule:{enabled:true,armedByUserId:ctx.userId},
      constraintIds:{equals:[process.env.SUPPLY_CONSTRAINT_ID!]},
    },include});
    const previous = stepOf(c,'SUPPLIER_CALL');
    if (previous?.status !== 'NO_ANSWER' || !previous.providerJobId || !c.missionId || c.proposal ||
        c.steps.filter(s=>s.channel==='CALL').length !== 1 || !evaluateWorkingHoursWindow(now,hours(c)).withinWindow ||
        !stockRespondents().every(role=>stepOf(c,role)?.status==='REPLIED') ||
        c.steps.some(s=>['UNKNOWN','FAILED','CORRECTION','SAFETY','OPT_OUT'].includes(s.status)))
      throw new ConflictException('No hay un intento ocupado apto para repetir.');
    await this.voice.assertTrial(ctx,key,people(c).SUPPLIER.phone,previous.providerJobId);
    await this.verifyRecipient(c,'SUPPLIER',true);
    const fresh = await this.db.$transaction(async tx=>{
      await tx.agentMission.update({where:{id:c.missionId!,tenantId:c.tenantId,actorUserId:ctx.userId,
        status:'ESCALATED',targetPhone:people(c).SUPPLIER.phone},data:{status:'TRIAL_READY',resolvedAt:null}});
      return tx.supplyCase.update({where:{id:c.id,stage:'REVIEW',updatedAt:c.updatedAt},
        data:{stage:'CONTACT_SUPPLIER',nextCheckAt:plus(now,30000),owner:'Proveedor',
          detail:'Segundo intento de voz autorizado tras línea ocupada.'},include});
    });
    await this.beginCall(fresh,ctx,now,key,previous.providerJobId);
  }

  private async beginCall(c: Case, ctx: AuthUserContext, now: Date, key?: string, busyId?: string) {
    const to = people(c).SUPPLIER;
    const scope = scopeOf(c);
    const mode = (c.rule.armedModes as Modes).CALL;
    if (pilot() && mode === 'real' && !this.voice.trialRequired) throw new ForbiddenException();
    const trial = mode === 'real' && !!this.voice.trialRequired;
    const informational = !!stepOf(c, 'AVAILABILITY_REQUEST') || (pilot() && process.env.HOSTED_PILOT === 'true');
    if (informational && (!pilot() || !trial)) throw new ForbiddenException();
    const objective = informational
      ? 'Consulta informativa de disponibilidad y plazos. Pregunta a ' + to.name +
        ' por la disponibilidad de ' + c.material + ' y el plazo estimado de entrega para ' + c.project.name +
        '. Es una prueba sin pedido real. No menciones ni solicites cantidades, no reserves ni solicites despacho.'
      :
      (trial ? 'Es una prueba sin pedido real. ' : '') +
      'Pregunta a ' +
      to.name +
      ' por ' +
      c.title +
      ' para ' +
      c.project.name +
      '. Faltan ' +
      c.remaining +
      ' ' +
      unitLabel(c.remaining, c.unit) +
      '. Averigua cuánto puede entregar, la fecha y franja de llegada a obra. Pregunta por el saldo si ofrece entrega parcial. Distingue salida de llegada. Confirma lo entendido. No solicites compras ni apruebes pagos.';
    if (!c.missionId) {
      await this.db.$transaction(async (tx) => {
        const mission = await tx.agentMission.create({
          data: {
            ...scope,
            ruleId: c.ruleId,
            actorUserId: ctx.userId,
            contactId: to.id,
            targetName: to.name,
            targetRoleOrType: 'Proveedor',
            targetPhone: to.phone,
            simulated: mode === 'sim',
            entityType: 'SUPPLY',
            entityId: c.id,
            entityTitle: c.title,
            objectivePrompt: objective,
            expectedFieldsJson: informational ? ['disponibilidad', 'plazo_estimado'] : supplierFields,
            channelLadderJson: trial ? ['CALL'] : json(params(c).channelLadder),
            status: trial ? 'TRIAL_READY' : 'COORDINATING',
          },
        });
        await tx.supplyCase.update({
          where: { id: c.id, stage: c.stage, missionId: null },
          data: {
            missionId: mission.id,
            detail: trial
              ? 'Llamada pendiente de autorización de ensayo.'
              : 'Proveedor asignado. Pendiente de llamada.',
          },
        });
        c.missionId = mission.id;
      });
    }
    const mission = await this.db.agentMission.findFirstOrThrow({ where: { id: c.missionId!, ...scope } });
    if (
      (mission.status === 'TRIAL_READY') !== trial ||
      mission.actorUserId !== ctx.userId ||
      (informational && mission.objectivePrompt !== objective) ||
      mission.targetPhone !== to.phone ||
      !['TRIAL_READY', 'COORDINATING'].includes(mission.status)
    )
      throw new ConflictException('Cambió el alcance de la misión.');
    if (trial && !key) return;
    if (key && !trial) throw new ForbiddenException();
    const actor = await this.verifyRecipient(c, 'SUPPLIER', !!busyId);
    if (actor.userId !== ctx.userId) throw new ForbiddenException();
    if (await this.db.supplyStep.count({ where: { caseId: c.id, status: { in: ['SAFETY', 'CORRECTION'] } } }))
      throw new ConflictException('Comprueba las respuestas corregidas antes de consultar al proveedor.');
    const step = await this.claimSupplyStep(c, busyId ? 'SUPPLIER_CALL_RETRY' : 'SUPPLIER_CALL', 'CALL', to.phone, objective, now);
    if (!step) throw new ConflictException('La llamada ya fue reservada.');
    const requestId = randomUUID();
    const attempt = await this.db.missionAttempt.create({
      data: {
        id: requestId,
        tenantId: c.tenantId,
        missionId: c.missionId!,
        channel: 'CALL',
        stepIndex: busyId ? 1 : 0,
        recipient: to.phone,
        outboundPayload: objective,
        status: 'PENDING',
        createdAt: now,
      },
    });
    try {
      const call = await this.voice.createOutboundCall(
        ctx,
        { requestId, to: to.phone, projectId: c.projectId, objective, transportMode: mode },
        { forceSim: mode === 'sim', trialKey: key, supplyStepId: step.id, ...(busyId && {busyId}) },
      );
      await this.db.$transaction([
        this.db.supplyStep.update({ where: { id: step.id }, data: { providerJobId: call.id, status: 'PENDING' } }),
        this.db.missionAttempt.update({ where: { id: attempt.id }, data: { providerJobId: call.id } }),
        this.db.agentMission.update({
          where: { id: c.missionId! },
          data: { status: 'WAITING_REPLY', nextRetryAt: null },
        }),
      ]);
    } catch (error) {
      await this.db.supplyStep.update({ where: { id: step.id }, data: { status: 'UNKNOWN' } });
      await this.db.missionAttempt.update({ where: { id: attempt.id }, data: { status: 'UNKNOWN' } });
      throw error;
    }
  }

  async trial(ctx: AuthUserContext, missionId: string, key: string, body: unknown) {
    if (ctx.tenantRole !== 'TENANT_ADMIN' || !key) throw new ForbiddenException();
    if (body != null && (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length))
      throw new BadRequestException('El destino lo determina la gestión.');
    const c = await this.db.supplyCase.findFirst({
      where: {
        missionId,
        tenantId: ctx.tenantId,
        stage: 'CONTACT_SUPPLIER',
        mission: { status: 'TRIAL_READY', actorUserId: ctx.userId },
        rule: { enabled: true, armedByUserId: ctx.userId },
      },
      include,
    });
    if (!c || stepOf(c, 'SUPPLIER_CALL')) throw new ConflictException('No hay una llamada de ensayo pendiente.');
    await this.voice.assertTrial(ctx, key, people(c).SUPPLIER.phone);
    await this.process(c.id, new Date(), key);
    const step = await this.db.supplyStep.findFirst({ where: { caseId: c.id, channel: 'CALL', status: 'PENDING' } });
    if (!step) throw new ConflictException('No se confirmó una llamada. Revisa la gestión y el horario.');
    return { missionId, status: step.status };
  }

  private async process(id: string, now: Date, key?: string) {
    const leaseUntil = plus(now, 120_000);
    const claim = await this.db.supplyCase.updateMany({
      where: {
        id,
        rule: { enabled: true, continuous: true },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
        ...(key ? { stage: 'CONTACT_SUPPLIER' } : { nextCheckAt: { lte: now } }),
      },
      data: { leaseUntil, nextCheckAt: plus(now) },
    });
    if (!claim.count) {
      if (key) throw new ConflictException('Gestión en curso.');
      return;
    }
    try {
      const c = await this.db.supplyCase.findUniqueOrThrow({ where: { id }, include });
      const ctx = await this.actor(c.rule);
      if (c.project.status !== 'ACTIVE' || stopped.includes(c.stage)) return;
      if (c.caseKey.startsWith('sim/') !== ((c.rule.armedModes as Modes).CALL === 'sim')) {
        return await this.move(
          c,
          ctx,
          'CANCELLED',
          'Se cambió el modo de comunicación. Se conserva el historial separado de la nueva gestión.',
          now,
        );
      }
      try {
        await this.tick(c, ctx, now, key);
        // Replies already wake the case. Only expedite provider checks and the
        // next step after a queued report. Preserve concurrent wakes and pauses.
        if (hostedPilot()) {
          const report = c.missionId && stepOf(c, 'REPORT_' + c.stage)?.status === 'QUEUED';
          await this.db.supplyCase.updateMany({
            where: {
              id, leaseUntil, nextCheckAt: plus(now),
              ...(!report && { steps: { some: { status: 'PENDING' } } }),
            },
            data: { nextCheckAt: plus(now, PILOT_POLL_MS) },
          });
        }
      } catch (error) {
        const current = await this.db.supplyCase.findUniqueOrThrow({ where: { id }, include });
        if (current.stage === c.stage && c.stage !== 'REVIEW' && +current.leaseUntil! === +leaseUntil) {
          await this.move(
            current,
            ctx,
            'REVIEW',
            'No se confirmó la gestión. Revisar contactos, canal y último intento antes de continuar.',
            now,
          );
        }
        throw error;
      }
    } finally {
      await this.db.supplyCase.updateMany({ where: { id, leaseUntil }, data: { leaseUntil: null } });
    }
  }

  private async deliveryStatus(c: Case, ctx: AuthUserContext, now: Date) {
    for (const step of c.steps.filter((s) => s.channel === 'WHATSAPP' && ['SENDING', 'PENDING'].includes(s.status))) {
      let status: string = 'UNKNOWN';
      if (step.providerJobId) {
        try {
          status = (await this.wa.getSendStatus(ctx, step.providerJobId)).status;
        } catch {
          if (!step.deadline || now < step.deadline) continue;
        }
        if (status === 'PENDING' && step.deadline && now >= step.deadline) status = 'UNKNOWN';
      }
      if (status === step.status) continue;
      const changed = await this.db.supplyStep.updateMany({
        where: { id: step.id, status: step.status },
        data: { status },
      });
      if (changed.count) step.status = status;
    }
  }

  private async tick(c: Case, ctx: AuthUserContext, now: Date, key?: string) {
    const scope = scopeOf(c);
    const window = evaluateWorkingHoursWindow(now, hours(c));
    const [rows, po, blocks] = await Promise.all([
      this.db.planningConstraint.findMany({
        where: { ...scope, id: { in: c.constraintIds } },
        include: { tasks: true },
      }),
      c.orderId
        ? this.db.purchaseOrder.findFirst({
            where: { ...scope, id: c.orderId },
            include: { resource: { include: { stocks: true } } },
          })
        : null,
      projectHseBlocks(this.db, scope),
    ]);
    if (rows.length !== c.constraintIds.length || (c.orderId && !po) || rows.some((r) => !r.notifiedAt)) {
      if (c.stage !== 'REVIEW')
        await this.move(c, ctx, 'REVIEW', 'La demanda o la orden de origen cambió. Revisar la vinculación.', now);
      return;
    }
    const total = rows.reduce((n, r) => n + Math.max(0, r.shortageQty ?? 0), 0);
    const remaining = rows.length ? total : (po?.remainingQty ?? c.remaining);
    const available = po?.resource.stocks[0]?.availableQty ?? rows.reduce((n, r) => n + (r.availableQty ?? 0), 0);
    const hse =
      (!rows.length && !!blocks.length) ||
      rows.some((r) => blocks.some((b) => blocksTarget(b, { constraintId: r.id, wbsCode: r.wbsCode })));
    await this.deliveryStatus(c, ctx, now);
    const changed = remaining !== c.remaining || available !== c.available;
    if (changed && remaining > 0 && ['CONTACT_SUPPLIER', 'CHECK_STOCK'].includes(c.stage) && c.steps.length)
      return this.move(
        c,
        ctx,
        'REVIEW',
        'Cambió el saldo durante la consulta. Conciliar con bodega antes de continuar.',
        now,
        { remaining, available },
      );
    if (changed) {
      const updated = await this.db.$transaction(async (tx) => {
        const detail =
          'Saldo actualizado de ' +
          c.remaining +
          ' a ' +
          remaining +
          ' ' +
          unitLabel(remaining, c.unit) +
          '. Disponible en bodega ' +
          available +
          '.';
        const audit = await this.governance.appendAuditEntry(tx, {
          ...scope,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          folioPrefix: 'ABA',
          action: 'SUPPLY_BALANCE_CHANGED',
          payload: { caseId: c.id, remaining, available, previous: c.remaining },
        });
        await tx.supplyStep.create({
          data: {
            ...scope,
            caseId: c.id,
            stage: 'BALANCE/' + randomUUID(),
            status: 'BALANCE',
            channel: 'INTERNAL',
            detail,
            createdAt: now,
          },
        });
        return tx.supplyCase.update({
          where: { id: c.id, updatedAt: c.updatedAt },
          data: { remaining, available, folio: audit.folio },
        });
      });
      Object.assign(c, updated);
      this.emit(c);
    }
    if (hse) return;
    if (c.steps.some((s) => s.status === 'CORRECTION') && c.stage !== 'REVIEW')
      return this.move(
        c,
        ctx,
        'REVIEW',
        'Se corrigió una respuesta. Contrastar la última evidencia antes de continuar.',
        now,
      );
    const optOut = c.steps.some((s) => s.status === 'OPT_OUT');
    if (optOut && c.stage !== 'REVIEW') return this.move(c,ctx,'REVIEW','El contacto solicitó detener los mensajes.',now);
    const safety = c.steps.some((s) => s.status === 'SAFETY');
    const uncertain = c.steps.some((s) => ['UNKNOWN', 'FAILED'].includes(s.status) && s.channel === 'WHATSAPP');
    if (c.stage !== 'REVIEW' && (safety || uncertain)) {
      return this.move(
        c,
        ctx,
        'REVIEW',
        safety
          ? 'Señal de seguridad en terreno. Revisar con Prevención.'
          : 'Envío sin confirmación. Revisar el historial antes de continuar.',
        now,
      );
    }
    const working = window.withinWindow;
    if (remaining === 0 && !safety && !uncertain) {
      if (c.stage !== 'VERIFY')
        return this.move(
          c,
          ctx,
          'VERIFY',
          'Sin saldo pendiente. Verificar recepción, guías y cierre con jefatura.',
          now,
        );
      const signed = !!stepOf(c, 'RECEIPT_SIGNED');
      const verified =
        (rows.length || signed) &&
        rows.every(
          (r) =>
            r.status === 'RESOLVED' &&
            (r.tasks.length
              ? r.supplyState === 'VERIFIED' && r.tasks.every((t) => t.status === 'VERIFIED')
              : signed && r.supplyState === 'RECEIVED'),
        );
      if (!skipField() && verified && working) {
        const closed = stepOf(c, 'FIELD_CLOSED');
        if (!closed)
          await this.message(
            c,
            'FIELD_WORKER',
            'FIELD_CLOSED',
            c.title + '. Recepción verificada por jefatura. Coordina con bodega la entrega al frente de trabajo.',
            now,
          );
        else if (accepted.includes(closed.status))
          await this.move(c, ctx, 'CLOSED', 'Recepción verificada por jefatura y comunicada a terreno.', now);
      }
      return;
    }
    if (!working) return;
    const pending = c.steps.find((s) => s.status === 'QUEUED' && s.stage === 'REPORT_' + c.stage);
    if (pending && skipField()) {
      // Discard unsent reports left by a previous demo version, preserving delivered history.
      await this.db.supplyStep.updateMany({
        where: { id: pending.id, caseId: c.id, status: 'QUEUED' },
        data: { status: 'CANCELLED' },
      });
    } else if (pending && params(c).notifyChief && !people(c).SITE_CHIEF.reason) {
      const risk = bestPriority(c.constraintIds, await supplyPriorities(this.db, scope, now));
      await this.message(
        c,
        'SITE_CHIEF',
        pending.stage,
        c.title +
          (c.stage === 'REVIEW' ? '. El plan indica un faltante por verificar de ' : '. Saldo físico pendiente de ') +
          remaining +
          ' ' +
          unitLabel(remaining, c.unit) +
          '. ' +
          pending.detail +
          ' ' +
          (risk?.reason ?? ''),
        now,
      );
    }
    if (c.stage === 'REVIEW') {
      if (chiefEnabled() && c.missionId && !c.proposal && !changed && !optOut && !safety && !uncertain &&
          !c.steps.some(s=>s.status==='CORRECTION') && params(c).notifyChief &&
          c.steps.some(s=>s.channel==='CALL' && s.status==='REPLIED') &&
          stockRespondents().every(role => accepted.includes(stepOf(c, role + '_ACK')?.status ?? '')) &&
          (skipField() || accepted.includes(stepOf(c, 'REPORT_REVIEW')?.status ?? ''))) {
        await this.chiefFollowup(c,ctx,now,rows[0]?.requiredQty??null);
        return;
      }
      if (!optOut && !safety && !uncertain && !c.missionId && !changed &&
          !c.steps.some(s => s.status === 'CORRECTION') && stepOf(c,'REPORT_REVIEW')) {
        await this.checkStock(c,ctx,rows.flatMap(r=>[r.wbsCode,r.sourceRef]).concat(po ? [po.poNumber] : []),now);
      }
      return;
    }
    const localConflict =
      !po &&
      rows.some((r) => r.erpPoNumber) &&
      (await this.db.purchaseOrder.count({
        where: {
          ...scope,
          poNumber: { in: rows.flatMap((r) => (r.erpPoNumber ? [r.erpPoNumber] : [])) },
        },
      }));
    const mismatch =
      localConflict ||
      (po &&
        (po.status !== 'OPEN' ||
          po.remainingQty < remaining ||
          po.supplierName !== c.supplier ||
          po.resource.name !== c.material)) ||
      rows.some(
        (r) =>
          (r.unit && !sameUnit(r.unit, c.unit)) ||
          (r.supplySupplier && normalized(r.supplySupplier) !== normalized(c.supplier || '')) ||
          (po &&
            (r.erpPoNumber !== po.poNumber ||
              (r.supplySku && normalized(r.supplySku) !== normalized(po.resource.sku)))),
      );
    if (mismatch || c.stage === 'VERIFY') {
      return this.move(
        c,
        ctx,
        'REVIEW',
        'La orden, las existencias o el faltante cambiaron. Reconciliar con bodega.',
        now,
      );
    }
    if (c.stage === 'CHECK_STOCK') {
      const issue = supplyRoles().find((r) => (r !== 'SITE_CHIEF' || params(c).notifyChief) && people(c)[r].reason);
      if (issue) return this.move(c, ctx, 'REVIEW', people(c)[issue].reason!, now);
      const codes = rows.flatMap((r) => [r.wbsCode, r.sourceRef]);
      if (po) codes.push(po.poNumber);
      return this.checkStock(c, ctx, [...new Set(codes)], now);
    }
    if (c.stage === 'CONTACT_SUPPLIER') {
      const call = stepOf(c, 'SUPPLIER_CALL_RETRY') ?? stepOf(c, 'SUPPLIER_CALL');
      if (!call) return this.beginCall(c, ctx, now, key);
      return this.reconcileCall(c, ctx, call, now);
    }
    const delivery = deliveryAgent(
      c,
      rows.flatMap((r) => r.tasks),
      rows.length ? null : (po?.promisedDate ?? null),
      window.localDate,
      c.steps.map((s) => s.stage),
    );
    if (delivery.kind === 'track') return this.move(c, ctx, 'TRACK_RECEIPT', delivery.detail, now);
    if (delivery.kind === 'notify' && params(c).notifyChief)
      await this.message(c, 'SITE_CHIEF', delivery.stage, delivery.detail, now);
  }

  private async chiefFollowup(c: Case, ctx: AuthUserContext, now: Date, required: number|null) {
    if (!inPilotScope(c.projectId,c.ruleId) || c.constraintIds.length!==1 ||
        c.constraintIds[0]!==process.env.SUPPLY_CONSTRAINT_ID || c.caseKey.startsWith('sim/')) return;
    const contacts=people(c);
    const info={steps:c.steps,material:c.material,unit:c.unit,available:c.available,
      supplier:contacts.SUPPLIER.name,keeper:contacts.WAREHOUSE_KEEPER.name,field:skipField() ? undefined : contacts.FIELD_WORKER.name};
    if(!stepOf(c,'CHIEF_DECISION')){
      const state=await this.wa.getStatus(ctx);
      if(!state.readyToSend)return;
      const replied=c.steps.filter(s=>s.channel==='CALL' && s.status==='REPLIED');
      const callStep=replied[0];
      if(replied.length!==1 || !callStep.providerJobId || !callStep.evidence || callStep.destination!==contacts.SUPPLIER.phone)return;
      const call=await new VoiceHistory(this.db).find({id:callStep.providerJobId,...scopeOf(c),requestedBy:ctx.userId,transportMode:'real'});
      if(!call || voiceResult(call,contacts.SUPPLIER.phone,callStep.createdAt,now).kind!=='reply' || !call.endedAt)return;
      const summary=call.summary?.trim() || 'Respuesta del proveedor · «'+callStep.evidence+'»';
      await this.message(c,'SITE_CHIEF','CHIEF_DECISION',chiefBrief(info,required,summary),now,true);
      return;
    }
    const action=nextChiefStep(info,now);
    if(!action)return;
    if('role' in action){
      await this.message(c,action.role,action.stage,action.text,now,action.ask);
      return;
    }
    // Record the choice only. The final receipt closes this hosted rehearsal.
    const scope=scopeOf(c);
    const updated=await this.db.$transaction(async tx=>{
      const reserved=await tx.supplyStep.createMany({skipDuplicates:true,data:[{
        ...scope,caseId:c.id,stage:action.stage,channel:'INTERNAL',status:action.choice,detail:action.text,createdAt:now,
      }]});
      if(!reserved.count)return;
      const audit=await this.governance.appendAuditEntry(tx,{...scope,actorUserId:ctx.userId,actorEmail:ctx.email,
        folioPrefix:'ABA',action:'SUPPLY_CHIEF_DECISION',payload:{caseId:c.id,stage:action.stage,choice:action.choice}});
      return tx.supplyCase.update({where:{id:c.id,stage:'REVIEW',updatedAt:c.updatedAt},
        data:{detail:action.text,owner:'Jefatura',folio:audit.folio,nextCheckAt:action.choice==='NO_REPLY'?null:now}});
    });
    if(updated)this.emit(updated);
  }

  private async reconcileCall(c: Case, ctx: AuthUserContext, step: SupplyStep, now: Date) {
    if (!step.providerJobId)
      return this.move(c, ctx, 'REVIEW', 'Llamada sin identificador confirmado. No volver a marcar.', now);
    const mode = (c.rule.armedModes as Modes).CALL;
    const supplier = people(c).SUPPLIER;
    const attempt = await this.db.missionAttempt.findFirstOrThrow({
      where: {
        tenantId: c.tenantId,
        missionId: c.missionId!,
        providerJobId: step.providerJobId,
        recipient: supplier.phone,
        channel: 'CALL',
      },
    });
    const call = await new VoiceHistory(this.db).find({
      id: step.providerJobId,
      requestId: attempt.id,
      ...scopeOf(c),
      requestedBy: ctx.userId,
      transportMode: mode,
    });
    const userText = call?.transcript
      .filter((t) => t.role === 'user')
      .map((t) => t.text)
      .join(' ')
      .trim();
    const result =
      mode === 'sim' && call?.to === supplier.phone && userText
        ? { kind: 'reply' as const, text: userText, at: step.createdAt }
        : voiceResult(call, supplier.phone, step.createdAt, now);
    if (result.kind === 'wait') return;
    const status = result.kind === 'reply' ? 'REPLIED' : result.kind.toUpperCase().replace('-', '_');
    if (step.status === 'PENDING')
      await this.db.$transaction([
        this.db.supplyStep.update({
          where: { id: step.id },
          data: { status, evidence: result.kind === 'reply' ? result.text : null },
        }),
        this.db.missionAttempt.updateMany({
          where: { tenantId: c.tenantId, missionId: c.missionId!, providerJobId: step.providerJobId },
          data: {
            status,
            transcriptJson: json(call?.transcript ?? []),
            responseSummary: result.kind === 'reply' ? result.text : status,
          },
        }),
      ]);
    if (result.kind === 'reply' && (stepOf(c, 'AVAILABILITY_REQUEST') || (pilot() && process.env.HOSTED_PILOT === 'true'))) {
      const summary = call?.summary?.trim().slice(0, 500);
      return this.move(c, ctx, 'REVIEW',
        'Consulta informativa atendida. Sin compromiso de despacho. Jefatura debe conciliar la demanda y las existencias.' +
        (summary ? ' Resumen de la llamada. ' + summary : ' Revisa el historial de la llamada.'), now);
    }
    if (result.kind === 'reply') return this.evaluate(c, ctx, result.text, result.at, now, 'Llamada');
    if (
      result.kind === 'no-answer' &&
      !call?.trial &&
      !pilot() &&
      !(mode === 'real' && this.voice.trialRequired) &&
      Array.isArray(params(c).channelLadder) &&
      (params(c).channelLadder as string[]).includes('WHATSAPP')
    ) {
      const follow = [...supplierQuestions].reverse().map(stage=>stepOf(c,stage)).find(Boolean);
      if (!follow)
        return this.message(
          c,
          'SUPPLIER',
          'SUPPLIER_WHATSAPP',
          c.title +
            '. Faltan ' +
            c.remaining +
            ' ' +
            unitLabel(c.remaining, c.unit) +
            '. ¿Qué cantidad llega a obra, qué día y en qué horario?',
          now,
          true,
        );
      if (follow.evidence) return this.evaluate(c, ctx, follow.evidence, follow.deadline ?? now, now, 'WhatsApp');
      if (follow.deadline && now < follow.deadline) return;
      if (follow.deadline && accepted.includes(follow.status) && supplierQuestions.some(stage => stepOf(c, stage)?.status === 'REPLIED'))
        await this.thankSupplier(c, now);
    }
    const reason =
      result.kind === 'opt-out'
        ? 'El contacto pidió no recibir nuevas comunicaciones.'
        : result.kind === 'no-answer'
          ? 'Proveedor sin respuesta. Revisar alternativas de abastecimiento.'
          : 'Llamada sin evidencia verificable. Revisar el historial.';
    return this.move(c, ctx, 'REVIEW', reason, now);
  }

  private async thankSupplier(c: Case, now: Date) {
    if (stepOf(c, 'SUPPLIER_ACK')) return;
    const text = '✅ Recibimos tu respuesta sobre ' + c.material + '. ¡Gracias por tu tiempo! 🙌';
    await this.message(c, 'SUPPLIER', 'SUPPLIER_ACK', text, now);
  }

  private async evaluate(
    c: Case,
    ctx: AuthUserContext,
    text: string,
    at: Date,
    now: Date,
    channel: 'WhatsApp' | 'Llamada',
  ) {
    const outcome = await this.simulator.evaluateMissionOutcome({
      objective: stepOf(c, 'SUPPLIER_CALL')!.detail,
      expectedFields: supplierFields,
      channel,
      contactName: people(c).SUPPLIER.name,
      interactionText: text,
      referenceDate: evaluateWorkingHoursWindow(at, hours(c)).localDate,
    });
    const { proposal, detail } = procurementAgent(c, outcome);
    if (channel === 'WhatsApp') {
      const turns = supplierQuestions.filter(stage => stepOf(c,stage));
      const next = supplierQuestions[turns.length];
      const declined = /\b(no (?:podemos|puedo|tengo|tenemos|hay|se)|sin stock|agotado|no disponible)\b/.test(normalized(text));
      // Require a complete confirmation in one reply. Never combine unrelated
      // fragments or turn a probable date into an agreed shipment.
      if (!proposal && next && !declined) {
        const prompt = turns.length === 1
          ? '¿Puedes confirmar en un mensaje la cantidad con su unidad, el día y el horario de llegada a obra de ' + c.material + '?'
          : 'Para revisar la entrega de ' + c.material + ', indica si es una salida o una llegada, la cantidad con unidad, el día y la franja horaria.';
        return this.message(c,'SUPPLIER',next,prompt,now,true);
      }
      await this.thankSupplier(c, now);
    }
    if (!proposal) return this.move(c, ctx, 'REVIEW', detail, now);
    return this.move(c, ctx, 'VALIDATE_COMMITMENT', detail, now, { proposal: json(proposal) });
  }
}
