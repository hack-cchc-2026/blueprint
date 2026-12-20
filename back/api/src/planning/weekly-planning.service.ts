import { Prisma } from '@destraba/database';
import { assertHseClear, auditHseDenial, blocksTarget, lockHse, projectHseBlocks } from '../governance/hse-gates';
import { lockProject } from '../projects/warehouse.service';
import { demandKey, receiveDemand } from './supply-lifecycle';
import { projectContext } from '../auth/project.guard';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import { legacyVoicePath, readLegacyHistory } from '../common/legacy-history';
import * as path from 'path';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { supplyFacts } from './supply-facts';
import { parseWeeklyPlan, weeklyBalances, type WeeklyPlanRow } from './weekly-import';
import { PrismaService } from '../prisma/prisma.service';
import { ErpService } from '../integrations/erp/erp.service';
import { GovernanceService } from '../governance/governance.service';
import { NotificationDispatcherService } from '../omnichannel/notification-dispatcher.service';
import { AutomationsService } from '../automations/automations.service';
import { VoiceService } from '../voice/voice.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import type { AuthUserContext } from '../common/tenant-context';

export interface AlertActionLog {
  id: string;
  action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager';
  targetName: string;
  targetPhone: string;
  status: 'ok' | 'error' | 'pending';
  deliveryState?: 'SIMULATED' | 'PENDING' | 'SENT' | 'DELIVERED' | 'UNKNOWN' | 'FAILED';
  detail: string;
  summary?: string;
  replyText?: string;
  transcript?: Array<{ role: 'user' | 'assistant'; text: string; timestamp: string }>;
  timestamp: string;
}

export interface PreventiveAlert {
  isHardGate?: boolean;
  id: string;
  constraintId?: string;
  ganttWbs?: string;
  tenantId: string;
  projectId: string;
  projectName: string;
  planVersionNumber: number;
  wbsCode: string;
  taskName: string;
  plannedStart: string;
  materialName: string;
  requiredQty: number;
  availableQty: number;
  shortageQty: number;
  liveSupplyState?: string | null;
  liveAvailableQty?: number | null;
  liveShortageQty?: number | null;
  unit: string;
  severity: 'HIGH' | 'MEDIUM';
  reason: string;
  erpCheck: {
    poNumber?: string;
    supplierName?: string;
    remainingQty?: number;
    dispatchRequested?: boolean;
    summary: string;
  };
  warehouseContact?: { name: string; phone: string };
  managerContact?: { name: string; phone: string };
  resolutionStatus?: 'PENDING_APPROVAL' | 'APPROVED' | 'DISMISSED' | 'COVERED';
  resolvedAt?: string;
  notificationNote?: string;
  actions: AlertActionLog[];
  createdAt: string;
}

export interface WeeklyUploadRecord {
  id: string;
  tenantId: string;
  projectId: string;
  projectName: string;
  filename: string;
  planVersionNumber: number;
  rowCount: number;
  alertCount: number;
  unverifiedWbs?: string[];
  checkedCount?: number;
  erp?: {
    source: string;
    queriedAt: string;
    unmatched: Array<{ wbsCode: string; materialName: string }>;
  };
  uploadedBy: string;
  uploadedAt: string;
  rows: WeeklyPlanRow[];
  alerts: PreventiveAlert[];
}

@Injectable()
export class WeeklyPlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
    private readonly voiceService: VoiceService,
    private readonly whatsappService: WhatsappService,
    private readonly erp: ErpService,
    @Optional() private readonly notificationDispatcher?: NotificationDispatcherService,
    @Optional()
    @Inject(forwardRef(() => AutomationsService))
    private readonly automationsService?: AutomationsService,
  ) {}

  async onModuleInit() {
    const file = process.env.WEEKLY_PLAN_LOG_PATH ||
      path.join(path.dirname(legacyVoicePath()), 'weekly-plan-alerts.json');
    for (const row of await readLegacyHistory(file)) {
      const record = row as WeeklyUploadRecord;
      if (!record || typeof record.id !== 'string' || !record.id ||
          typeof record.tenantId !== 'string' || typeof record.projectId !== 'string' ||
          !Number.isSafeInteger(record.planVersionNumber) || !Number.isFinite(Date.parse(record.uploadedAt)) ||
          !Array.isArray(record.rows) || !Array.isArray(record.alerts) ||
          !record.alerts.every(a => a && typeof a.id === 'string' && a.tenantId === record.tenantId &&
            a.projectId === record.projectId && a.planVersionNumber === record.planVersionNumber &&
            Array.isArray(a.actions) && a.actions.every(action => action && typeof action.id === 'string'))) {
        console.warn('[WeeklyPlanning] Se omitió una carga histórica inválida.');
        continue;
      }
      const plan = await this.prisma.planVersion.findFirst({
        where: { tenantId: record.tenantId, projectId: record.projectId,
          versionNumber: record.planVersionNumber, kind: 'WEEKLY_UPLOAD' },
        select: { id: true },
      });
      if (plan) await this.prisma.weeklyUpload.createMany({ data: [this.persisted(record)], skipDuplicates: true });
    }
  }

  private persisted(record: WeeklyUploadRecord): Prisma.WeeklyUploadCreateManyInput {
    const { id, tenantId, projectId, planVersionNumber, uploadedAt } = record;
    const alerts = record.alerts.map(({ liveSupplyState, liveAvailableQty, liveShortageQty, isHardGate, ...snapshot }) => snapshot);
    return {
      id, tenantId, projectId, planVersionNumber, uploadedAt: new Date(uploadedAt),
      alertIds: alerts.map(a => a.id), payload: JSON.parse(JSON.stringify({ ...record, alerts })),
    };
  }

  // A dispatch and a decision can finish on separate replicas. Merge into the latest
  // record under lock, keeping quantities and contacts as they were on import.
  private async persistAlert(alert: PreventiveAlert, tx?: Prisma.TransactionClient) {
    if (tx) return this.mergeAlerts(tx, [alert]);
    await this.prisma.$transaction(db => this.mergeAlerts(db, [alert]));
  }

  private async mergeAlerts(tx: Prisma.TransactionClient, alerts: PreventiveAlert[]) {
    const { tenantId, projectId, planVersionNumber } = alerts[0];
    const [row] = await tx.$queryRaw<Array<{ id: string; payload: WeeklyUploadRecord }>>`
      SELECT id, payload FROM "WeeklyUpload"
      WHERE "tenantId" = ${tenantId} AND "projectId" = ${projectId}
        AND "planVersionNumber" = ${planVersionNumber} FOR UPDATE`;
    if (!row) throw new NotFoundException('Carga semanal no encontrada.');
    const stored = new Map(row.payload.alerts.map(a => [a.id, a]));
    for (const alert of alerts) {
      const current = stored.get(alert.id);
      if (!current) throw new NotFoundException('Alerta preventiva no encontrada.');
      const ids = new Set(current.actions.map(action => action.id));
      current.actions.unshift(...alert.actions.filter(action => !ids.has(action.id)));
      if (alert.notificationNote) current.notificationNote = alert.notificationNote;
      if (alert.resolvedAt && !current.resolvedAt) {
        current.resolvedAt = alert.resolvedAt;
        current.resolutionStatus = alert.resolutionStatus;
      }
    }
    await tx.weeklyUpload.update({
      where: { id: row.id, tenantId, projectId }, data: { payload: JSON.parse(JSON.stringify(row.payload)) },
    });
  }

  private async storeAction(alert: PreventiveAlert, entry: AlertActionLog) {
    alert.actions.unshift(entry);
    await this.persistAlert(alert);
    return entry;
  }

  async recipients(ctx: AuthUserContext, projectId: string) {
    projectContext(ctx, projectId, 'plan.publish');
    const project = await this.prisma.project.findFirst({
      where: { tenantId: ctx.tenantId, id: projectId, status: 'ACTIVE' }, select: { id: true },
    });
    if (!project) throw new NotFoundException('Obra no disponible.');
    const contacts = await this.notificationDispatcher?.preview(ctx, projectId, 'STOCK_SHORTAGE') ?? [];
    const rules = await this.prisma.automationRule.findMany({
      where: { tenantId: ctx.tenantId, enabled: true, OR: [{ projectId }, { projectId: null }],
        triggerJson: { path: ['type'], equals: 'WEEKLY_PLAN_SHORTAGE' } },
      select: { name: true }, orderBy: { name: 'asc' },
    });
    return { contacts, rules: rules.map(r => r.name) };
  }

  async review(ctx: AuthUserContext, projectId: string, file: Express.Multer.File) {
    authorizeProjectAccess(ctx, projectId, 'write');
    if (!file?.buffer) throw new BadRequestException('Adjunta un Excel o CSV.');
    const rows = parseWeeklyPlan(file.buffer, file.originalname);
    const scope = { tenantId: ctx.tenantId, projectId };
    const project = await this.prisma.project.findFirst({
      where: { tenantId: ctx.tenantId, id: projectId, status: 'ACTIVE' },
      select: { id: true, code: true, status: true, erpConfigJson: true },
    });
    if (!project) throw new NotFoundException('Obra no disponible.');
    const supply = await this.erp.weeklySupply(ctx, project, rows);
    const balances = supply?.balances ?? weeklyBalances(rows, await this.prisma.resourceItem.findMany({
      where: scope, include: { stocks: true, purchaseOrders: { where: { status: 'OPEN' } } },
    }));
    return rows.map(row => {
      const balance = balances.find(b => b.row.wbsCode === row.wbsCode);
      return { wbs: row.wbsCode, material: row.materialName, unit: balance?.unit,
        shortage: balance?.matchedSku ? balance.shortageQty : null };
    });
  }

  async uploadWeeklyPlan(
    ctx: AuthUserContext,
    projectId: string,
    file: Express.Multer.File,
    autoDispatch: boolean,
  ) {
    authorizeProjectAccess(ctx, projectId, 'write');
    if (autoDispatch) projectContext(ctx, projectId, 'plan.publish');
    if (!file?.buffer) {
      throw new BadRequestException('Adjunta un archivo .xlsx o .csv de planificación semanal.');
    }

    const rows = parseWeeklyPlan(file.buffer, file.originalname);
    const scope = { tenantId: ctx.tenantId, projectId };
    const where = {
      id: projectId, tenantId: ctx.tenantId, status: 'ACTIVE',
      tenant: { status: 'ACTIVE', users: { some: {
        id: ctx.userId, isActive: true, membership: { rolesVersion: ctx.rolesVersion },
      } } },
    };
    // Authenticate the upload before contacting the provider. Keep network I/O
    // outside the transaction and recheck permissions and the site on commit.
    const site = await this.prisma.project.findFirst({
      where, select: {
        id: true, code: true, status: true, erpConfigJson: true,
        planVersions: { select: { versionNumber: true }, orderBy: { versionNumber: 'desc' }, take: 1 },
      },
    });
    if (!site) throw new NotFoundException('Obra no disponible.');
    const supply = await this.erp.weeklySupply(ctx, site, rows);
    const record = await this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const project = await tx.project.findFirst({
        where: { ...where, code: site.code },
      });
      if (!project) throw new NotFoundException('Obra no disponible.');
      const latest = await tx.planVersion.aggregate({ where: scope, _max: { versionNumber: true } });
      if (supply && latest._max.versionNumber !== (site.planVersions[0]?.versionNumber ?? null)) {
        throw new ConflictException('La planificación cambió durante la consulta al ERP. Vuelve a subir el archivo.');
      }
      const balances = supply ? supply.balances : weeklyBalances(rows, await tx.resourceItem.findMany({
        where: scope, include: {
          stocks: true,
          purchaseOrders: { where: { status: 'OPEN' }, orderBy: { poNumber: 'asc' } },
        },
      }));
      const shortages = supply ? supply.shortages : balances.filter(b => b.shortageQty > 0);
      const { warehouseContact, managerContact } = await this.contacts(ctx.tenantId, projectId, tx);
      const versionNumber = (latest._max.versionNumber ?? 0) + 1;
      const plan = await tx.planVersion.create({ data: {
        ...scope, versionNumber, authorId: ctx.userId, kind: 'WEEKLY_UPLOAD',
        supplyJson: supplyFacts(balances, projectId, versionNumber, supply?.check.source ?? 'Bodega local',
          supply?.check.queriedAt ?? new Date().toISOString()) as unknown as Prisma.InputJsonValue,
        label: `Planificación semanal (${file.originalname})`,
        calendarJson: project.workingHoursJson as Prisma.InputJsonValue,
        siteFixedDailyClp: project.siteFixedDailyClp,
      } });
      await tx.ganttTask.createMany({
        data: rows.map(r => ({
          ...scope, planVersionId: plan.id, wbsCode: r.wbsCode, name: r.taskName,
          durationDays: r.durationDays, predecessorsJson: [], plannedStart: r.plannedStart || null,
          plannedEnd: r.plannedEnd || null, status: 'PENDING',
        })),
      });

      const coveredIds: string[] = [];
      await lockHse(tx, projectId);
      const blocks = await projectHseBlocks(tx, scope);
      const guardReimport = async (constraint: { id: string; wbsCode: string }) => {
        if (blocks.some(b => blocksTarget(b, { constraintId: constraint.id, wbsCode: constraint.wbsCode }))) {
          await assertHseClear(tx, ctx, projectId, 'WEEKLY_REIMPORT', {
            constraintId: constraint.id, wbsCode: constraint.wbsCode,
          });
        }
      };

      // Use the catalog identity regardless of how the file describes the item.
      // Older uploads may still be keyed by the submitted or catalog name.
      const keysFor = (row: WeeklyPlanRow, materialName: string, sku?: string) => [...new Set([
        demandKey(row, !!supply, sku), demandKey(row, !!supply), demandKey(row, !!supply, materialName),
      ])];
      const cases = await tx.planningConstraint.findMany({
        where: { ...scope, requiredQty: { not: null }, OR: [
          { status: { in: ['OPEN', 'CONFIRMED'] } },
          { status: 'DISMISSED', supplyKey: { in: shortages.flatMap(b => keysFor(b.row, b.materialName, b.matchedSku)) } },
        ] },
        include: { tasks: { select: { id: true } },
          decisions: { where: { status: 'APPROVED' }, select: { id: true }, take: 1 } },
        orderBy: { updatedAt: 'desc' },
      });
      const active = cases.filter(c => c.status !== 'DISMISSED');
      const findDemand = (row: WeeklyPlanRow, materialName: string, sku?: string) => {
        const keys = keysFor(row, materialName, sku);
        return active.find(c => c.supplyKey && keys.includes(c.supplyKey) && (!c.supplySku || c.supplySku === sku))
          ?? active.find(c => !c.supplyKey && c.sourceRef === row.wbsCode && c.materialName === materialName &&
            c.erpSku === (supply ? sku : null));
      };
      for (const b of balances) {
        if (!b.matchedSku || b.shortageQty) continue;
        const candidate = findDemand(b.row, b.materialName, b.matchedSku);
        if (!candidate || candidate.supplyState === 'RECEIVED') continue;
        await guardReimport(candidate);
        // A balance for a different work front cannot close this demand.
        if (b.row.ganttRef && b.row.ganttRef !== candidate.wbsCode && !candidate.estimateEvidence) continue;
        await receiveDemand(tx, scope, candidate, b.availableQty, b.requiredQty,
          (supply?.check.source ?? 'Bodega local') + ' confirmó existencias suficientes en v' + versionNumber + '.',
          blocks.some(g => blocksTarget(g, { constraintId: candidate.id, wbsCode: candidate.wbsCode })));
        coveredIds.push(candidate.id);
      }

      const alerts: PreventiveAlert[] = [];
      for (const { row, unit, materialName, matchedSku, requiredQty, availableQty, shortageQty, openPo } of shortages) {
        let erpSummary = 'Sin orden de compra abierta en ERP para este material.';
        const amount = (qty: number) => `${qty} ${unit === 'unidad' && qty !== 1 ? 'unidades' : unit}`;
        let reason = `${shortageQty === 1 ? 'Falta' : 'Faltan'} ${amount(shortageQty)} de ${materialName}. La partida requiere ${requiredQty} y hay ${availableQty} en bodega.`;

        if (openPo) {
          if (supply && openPo.dispatchRequested === undefined) {
            erpSummary = `${supply.check.source} informa ${openPo.poNumber} (${openPo.supplierName}) con saldo de ${amount(openPo.remainingQty)}. Despacho por confirmar.`;
          } else if (!openPo.dispatchRequested) {
            erpSummary = `ERP muestra ${openPo.poNumber} (${openPo.supplierName}) con saldo ${openPo.remainingQty} ${unit}, pero SIN despacho solicitado.`;
            reason = `Quiebre inminente: bodega tiene ${availableQty}/${requiredQty} ${unit} y la ${openPo.poNumber} no tiene despacho pedido.`;
          } else {
            erpSummary = `ERP muestra ${openPo.poNumber} (${openPo.supplierName}) con saldo ${openPo.remainingQty} ${unit} en tránsito.`;
          }
        }

        const existingConstraint = findDemand(row, materialName, matchedSku ?? row.sku);
        if (existingConstraint && row.ganttRef && row.ganttRef !== existingConstraint.wbsCode) {
          await guardReimport(existingConstraint);
        }
        const keys = keysFor(row, materialName, matchedSku);
        const supplyKey = keys[0];
        const supplySku = matchedSku ?? row.sku ?? null;
        const pinned = existingConstraint && (existingConstraint.estimateEvidence || existingConstraint.decisions.length ||
          blocks.some(b => blocksTarget(b, { constraintId: existingConstraint.id, wbsCode: existingConstraint.wbsCode })));
        const targetWbs = pinned ? existingConstraint!.wbsCode : row.ganttRef || existingConstraint?.wbsCode || row.wbsCode;
        const keep = pinned || (existingConstraint && row.slipDays == null && existingConstraint.slipKnown);
        const managed = existingConstraint?.status === 'CONFIRMED';
        // A discarded observation stays discarded on identical uploads. A
        // different balance, order or scheduled activity needs a new review.
        const dismissed = !existingConstraint && cases.find(c => c.status === 'DISMISSED' && c.supplyKey && keys.includes(c.supplyKey) &&
          c.supplySku === supplySku && c.wbsCode === targetWbs && c.taskName === row.taskName &&
          c.requiredQty === requiredQty && c.shortageQty === shortageQty && c.unit === unit &&
          c.erpPoNumber === (openPo?.poNumber ?? null));
        const notify = autoDispatch && !dismissed && !existingConstraint?.notifiedAt && !managed;
        const fields = {
          wbsCode: targetWbs,
          supplyKey, supplySku,
          supplyState: managed ? (existingConstraint?.supplyState === 'RECEIVED' ||
            shortageQty < (existingConstraint?.shortageQty ?? 0) ? 'PARTIAL' : existingConstraint?.supplyState) : 'PENDING',
          ...(notify && { notifiedAt: new Date() }),
          taskName: row.taskName,
          cause: reason,
          sourceText: `${row.wbsCode} · ${row.taskName} (${row.restrictionText || reason})`,
          // Keep the effect of a mitigation already confirmed in Planificación.
          slipDays: keep ? existingConstraint!.slipBeforeReceipt ?? existingConstraint!.slipDays : row.slipDays ?? 0,
          slipKnown: keep ? existingConstraint!.slipKnown : row.slipDays !== undefined,
          slipBeforeReceipt: null,
          materialName, requiredQty, availableQty, shortageQty, unit,
          erpSku: supply ? matchedSku : null,
          supplySupplier: openPo?.supplierName ?? null,
          erpPoNumber: openPo?.poNumber ?? null,
          erpSummary,
        };
        const dbConstraint = dismissed || (existingConstraint
          ? await tx.planningConstraint.update({
              where: { id: existingConstraint.id, ...scope },
              data: fields,
            })
          : await tx.planningConstraint.create({
              data: { ...scope, ...fields, sourceRef: row.wbsCode, status: 'OPEN' },
            }));

        alerts.push({
          id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          constraintId: dbConstraint.id,
          ganttWbs: targetWbs,
          tenantId: ctx.tenantId,
          projectId,
          projectName: project.name,
          planVersionNumber: versionNumber,
          wbsCode: row.wbsCode,
          taskName: row.taskName,
          plannedStart: row.plannedStart,
          materialName,
          requiredQty,
          availableQty,
          shortageQty,
          unit,
          severity: openPo?.dispatchRequested === false ? 'HIGH' : 'MEDIUM',
          reason,
          erpCheck: {
            poNumber: openPo?.poNumber,
            supplierName: openPo?.supplierName,
            remainingQty: openPo?.remainingQty,
            dispatchRequested: openPo?.dispatchRequested,
            summary: erpSummary,
          },
          warehouseContact,
          managerContact,
          resolutionStatus: dismissed ? 'DISMISSED' : managed ? 'APPROVED' : 'PENDING_APPROVAL',
          liveSupplyState: dbConstraint.supplyState,
          ...(autoDispatch && !notify && { notificationNote: dismissed ? 'Alerta descartada. Se omitió el reenvío.'
            : 'Ya se inició la gestión de esta traba. Se omitió el reenvío.' }),
          actions: [],
          createdAt: new Date().toISOString(),
        });
      }

      const record: WeeklyUploadRecord = {
        id: `upload_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        tenantId: ctx.tenantId,
        projectId,
        projectName: project.name,
        filename: file.originalname,
        planVersionNumber: versionNumber,
        rowCount: rows.length,
        alertCount: alerts.length,
        checkedCount: balances.filter(b => b.matchedSku).length,
        unverifiedWbs: rows.filter(row => row.programType?.toUpperCase() !== 'HABER' &&
          !['cumplido','completed','done'].includes(row.status?.toLowerCase() ?? '') &&
          !balances.some(b => b.row.wbsCode === row.wbsCode && b.matchedSku)).map(r => r.wbsCode),
        ...(supply && { erp: supply.check }),
        uploadedBy: ctx.email,
        uploadedAt: new Date().toISOString(),
        rows,
        alerts,
      };

      await this.governance.appendAuditEntry(tx, {
        tenantId: ctx.tenantId,
        projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'PLN',
        action: 'WEEKLY_PLAN_UPLOADED',
        payload: {
          filename: file.originalname,
          planVersionNumber: versionNumber,
          rowCount: rows.length,
          alertCount: alerts.length,
          autoDispatch,
          coveredIds, ...(supply && { erp: supply.check }),
        },
      });

      await tx.weeklyUpload.create({ data: this.persisted(record) });
      for (const a of alerts) a.isHardGate = blocks.some(b => blocksTarget(b, { constraintId: a.constraintId, wbsCode: a.ganttWbs || a.wbsCode }));
      return record;
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('La obra cambió durante la importación. Actualiza la vista y vuelve a intentarlo.');
      }
      return auditHseDenial(error, this.prisma, this.governance);
    });

    // Do not expose an upload or dispatch external work until the tasks, constraints and audit commit.
    if (autoDispatch && record.alerts.length) {
      await this.dispatchShortages(ctx, record);
      await this.prisma.$transaction(tx => this.mergeAlerts(tx, record.alerts));
    }
    return record;
  }

  private async dispatchShortages(ctx: AuthUserContext, record: WeeklyUploadRecord) {
    const { projectId } = record;
    const alerts = record.alerts.filter(a => !a.notificationNote);
    const ids = alerts.flatMap(a => a.constraintId ? [a.constraintId] : []);
    // In the private rehearsal only the selected case may communicate.
    if (process.env.SUPPLY_PILOT === 'true') {
      for (const alert of alerts) alert.notificationNote = 'Ensayo privado. Revisa el seguimiento de la obra.';
      return;
    }
    let coordinated: Set<string> | undefined;
    try {
      coordinated = await this.automationsService?.prepareSupply?.(ctx.tenantId, projectId, ids);
    } catch {
      for (const alert of alerts) alert.notificationNote = 'Revisa la vigilancia de abastecimiento. No se pudo confirmar la asignación y se evitaron avisos duplicados.';
      return;
    }
    for (const alert of alerts) {
      if (alert.constraintId && coordinated?.has(alert.constraintId)) {
        alert.notificationNote = 'Seguimiento continuo. Revisa la gestión de abastecimiento en Automatizaciones.';
      }
      const waText = [
        `⚠️ *Alerta Preventiva Destraba · ${alert.projectName}*`,
        `Planificación semanal (v${alert.planVersionNumber}) — quiebre de material detectado:`,
        `• *Partida:* ${alert.wbsCode} · ${alert.taskName} (inicio ${alert.plannedStart})`,
        `• *Material:* ${alert.materialName}`,
        `• *Requerido vs Bodega:* ${alert.requiredQty} ${alert.unit} requeridos / ${alert.availableQty} disponibles (faltan ${alert.shortageQty})`,
        `• *Consulta ERP:* ${alert.erpCheck.summary}`,
      ].join('\n');
      const voiceObjective = `Verificar stock físico y coordinar quiebre de "${alert.materialName}" en ${alert.projectName}. La partida "${alert.taskName}" (${alert.plannedStart}) requiere ${alert.requiredQty} ${alert.unit}, en bodega hay ${alert.availableQty}. ${alert.erpCheck.summary}`;

      const policy = { tenantId: ctx.tenantId, eventType: 'STOCK_SHORTAGE' as const };
      try {
        if (!this.notificationDispatcher) {
          alert.notificationNote = 'El servicio de avisos no está disponible.';
          continue;
        }
        const deliveries = await this.notificationDispatcher.dispatch({
          ...policy, ctx, projectId, projectName: alert.projectName,
          coordinated: !!alert.constraintId && coordinated?.has(alert.constraintId),
          whatsappMessage: waText, voiceObjective,
        });
        // Disabled rules and missing recipients must never trigger an unconfigured call or message.
        if (!deliveries.length && !alert.notificationNote) {
          alert.notificationNote = await this.notificationDispatcher.noDeliveryReason(policy);
        }
        for (const d of deliveries) {
          alert.actions.unshift({
            id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            action: d.channel === 'CALL' ? 'call_warehouse' : 'whatsapp_manager',
            targetName: d.userName,
            targetPhone: d.phone,
            status: d.status, deliveryState: d.deliveryState,
            detail: d.detail,
            summary: d.summary,
            replyText: d.replyText,
            transcript: d.transcript,
            timestamp: d.timestamp,
          });
        }
      } catch {
        alert.notificationNote = 'No se pudieron procesar los avisos de stock. Revisa los canales configurados.';
      }
    }

    const scopedEntityIds = alerts.map(a => a.constraintId).filter((id): id is string => !!id);
    if (scopedEntityIds.length) {
      await this.automationsService?.triggerByEvent({
        tenantId: ctx.tenantId, projectId, triggerType: 'WEEKLY_PLAN_SHORTAGE', scopedEntityIds, ctx,
      }).catch(() => {
        for (const alert of alerts) {
          alert.notificationNote = [alert.notificationNote, 'No se pudieron iniciar las automatizaciones.'].filter(Boolean).join(' ');
        }
      });
    }
  }

  async listUploads(ctx: AuthUserContext, projectId?: string) {
    if (projectId) authorizeProjectAccess(ctx, projectId, 'read');
    const projects = await this.prisma.project.findMany({
      where: {
        tenantId: ctx.tenantId, status: 'ACTIVE',
        ...(projectId && { id: projectId }),
        ...(ctx.tenantRole === 'MEMBER' && { userRoles: { some: { userId: ctx.userId } } }),
      },
      select: { id: true },
    });
    if (projectId && !projects.length) throw new NotFoundException('Obra no disponible.');
    const records = await this.prisma.weeklyUpload.findMany({
      where: { tenantId: ctx.tenantId, projectId: { in: projects.map(p => p.id) } },
      orderBy: [{ uploadedAt: 'desc' }, { planVersionNumber: 'desc' }, { id: 'desc' }],
      select: { payload: true },
    });
    const list = records.map(row => row.payload as unknown as WeeklyUploadRecord);

    const constraintIds = list.flatMap((u) =>
      u.alerts.map((a) => a.constraintId).filter((id): id is string => Boolean(id)),
    );
    if (list.some(u => u.alerts.length)) {
      const dbConstraints = await this.prisma.planningConstraint.findMany({
        where: { tenantId: ctx.tenantId, projectId: { in: projects.map(p => p.id) }, id: { in: constraintIds } },
        select: { id: true, projectId: true, wbsCode: true, status: true, supplyState: true, erpSku: true, availableQty: true, shortageQty: true },
      });
      const statusMap = new Map(dbConstraints.map((c) => [c.id, c]));
      const gates = new Map(await Promise.all([...new Set(list.filter(u => u.alerts.length).map(u => u.projectId))].map(async id =>
        [id, await projectHseBlocks(this.prisma, { tenantId: ctx.tenantId, projectId: id })] as const)));
      for (const u of list) {
        for (const a of u.alerts) {
          const constraint = a.constraintId ? statusMap.get(a.constraintId) : undefined;
          if (constraint && constraint.projectId !== u.projectId) continue;
          if (constraint) a.ganttWbs = constraint.wbsCode;
          a.isHardGate = gates.get(u.projectId)?.some(b => blocksTarget(b, { constraintId: a.constraintId, wbsCode: a.ganttWbs || a.wbsCode })) ?? false;
          if (!constraint) continue;
          a.liveSupplyState = constraint.supplyState;
          a.liveAvailableQty = constraint.availableQty;
          a.liveShortageQty = constraint.shortageQty;
          if (constraint.supplyState === 'RECEIVED' || constraint.supplyState === 'VERIFIED') {
            a.resolutionStatus = 'COVERED';
          } else if (['AUTHORIZED', 'COMMITTED', 'PARTIAL'].includes(constraint.supplyState || '')) {
            a.resolutionStatus = 'APPROVED';
          } else if (constraint.status === 'RESOLVED') {
            a.resolutionStatus = constraint.erpSku && constraint.shortageQty === 0 ? 'COVERED' : 'APPROVED';
          } else if (constraint.status === 'DISMISSED') a.resolutionStatus = 'DISMISSED';
        }
      }
    }

    return list;
  }

  private async contacts(tenantId: string, projectId: string, tx: Prisma.TransactionClient = this.prisma) {
    const roles = await tx.userProjectRole.findMany({
      where: {
        tenantId, projectId, project: { status: 'ACTIVE' },
        user: { isActive: true, membership: { isNot: null }, phone: { not: null } },
      },
      select: { role: true, user: { select: { fullName: true, phone: true } } },
      orderBy: { id: 'asc' },
    });
    const contact = (role: string) => {
      const user = roles.find(r => r.role === role && r.user.phone?.trim())?.user;
      return user?.phone ? { name: user.fullName, phone: user.phone } : undefined;
    };
    return {
      warehouseContact: contact('WAREHOUSE_KEEPER'),
      managerContact: contact('SITE_CHIEF') ?? contact('SITE_ADMIN'),
    };
  }

  private async findAlert(ctx: AuthUserContext, alertId: string): Promise<PreventiveAlert> {
    const row = await this.prisma.weeklyUpload.findFirst({
      where: { tenantId: ctx.tenantId, alertIds: { has: alertId } }, select: { payload: true },
    });
    const upload = row?.payload as unknown as WeeklyUploadRecord | undefined;
    const alert = upload?.alerts.find(a => a.id === alertId);
    if (!alert) throw new NotFoundException('Alerta preventiva no encontrada.');
    return alert;
  }

  async executeAlertAction(
    ctx: AuthUserContext,
    alertId: string,
    action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager' | 'approve' | 'dismiss',
    expectedShortageQty?: number,
  ): Promise<AlertActionLog> {
    const alert = await this.findAlert(ctx, alertId);
    if (expectedShortageQty !== undefined && expectedShortageQty !== alert.shortageQty) {
      // Only the current balance is mutable. The original upload remains intact in the history.
      alert.shortageQty = expectedShortageQty;
      alert.availableQty = new Prisma.Decimal(alert.requiredQty).minus(expectedShortageQty).toNumber();
    }
    authorizeProjectAccess(ctx, alert.projectId, 'write');

    projectContext(ctx, alert.projectId, 'plan.publish');
    if (action === 'approve' || action === 'dismiss') {
      alert.resolutionStatus = action === 'approve' ? 'APPROVED' : 'DISMISSED';
      alert.resolvedAt = new Date().toISOString();
      const entry: AlertActionLog = {
        id: 'act_' + crypto.randomUUID(), action: 'whatsapp_manager',
        targetName: ctx.email, targetPhone: 'Plataforma', status: 'ok',
        detail: action === 'approve' ? 'Gestión urgente aprobada por jefatura' : 'Alerta descartada por jefatura',
        timestamp: alert.resolvedAt,
      };
      alert.actions.unshift(entry);

      const wbsCode = alert.ganttWbs || alert.wbsCode;
      if (alert.constraintId || wbsCode) {
        await this.prisma.$transaction(async (tx) => {
          await lockProject(tx, ctx, alert.projectId);
          await assertHseClear(tx, ctx, alert.projectId, 'WEEKLY_ACTION', {
            constraintId: alert.constraintId, wbsCode,
          });
          if (!alert.constraintId) return this.persistAlert(alert, tx);
          // A manual estimate can link the latest shortage to another task.
          // Earlier snapshots must still match the live WBS after reimport.
          const superseded = await tx.weeklyUpload.findFirst({
            where: {
              tenantId: ctx.tenantId, projectId: alert.projectId,
              planVersionNumber: { gt: alert.planVersionNumber },
              payload: { path: ['alerts'], array_contains: [{ constraintId: alert.constraintId }] },
            },
            select: { id: true },
          });
          const updated = await tx.planningConstraint.updateMany({
            where: {
              id: alert.constraintId, tenantId: ctx.tenantId, projectId: alert.projectId,
              // Reimporting the same WBS updates one constraint. An older tab must
              // never authorize a different shortage using that shared identifier.
              sourceRef: alert.wbsCode,
              OR: superseded ? [{ wbsCode }] : [{ wbsCode }, { estimateEvidence: { not: null } }],
              taskName: alert.taskName, materialName: alert.materialName, unit: alert.unit,
              requiredQty: alert.requiredQty, shortageQty: alert.shortageQty,
              erpPoNumber: alert.erpCheck.poNumber ?? null,
              project: {
                status: 'ACTIVE',
                userRoles: { some: { userId: ctx.userId, role: 'SITE_ADMIN', user: { isActive: true } } },
              },
              status: 'OPEN', supplyState: 'PENDING',
            },
            data: {
              status: action === 'approve' ? 'CONFIRMED' : 'DISMISSED',
              ...(action === 'approve' ? { supplyState: 'AUTHORIZED' } : {}),
            },
          });

          if (!updated.count) throw new ConflictException('Esta alerta cambió o ya fue atendida. Actualiza la obra.');
          if (action === 'approve') {
            await tx.actionItem.create({
              data: {
                tenantId: ctx.tenantId,
                projectId: alert.projectId,
                constraintId: alert.constraintId,
                title: `Gestionar despacho urgente ${alert.erpCheck.poNumber || alert.materialName} (${alert.taskName})`,
                ownerRole: 'Adquisiciones',
                dueDate: alert.plannedStart || new Date().toISOString().slice(0, 10),
                status: 'PENDING',
              },
            });
          }

          await this.governance.appendAuditEntry(tx, {
            tenantId: ctx.tenantId,
            projectId: alert.projectId,
            actorUserId: ctx.userId,
            actorEmail: ctx.email,
            folioPrefix: 'ALT',
            action:
              action === 'approve'
                ? 'PREVENTIVE_ALERT_APPROVED'
                : 'PREVENTIVE_ALERT_DISMISSED',
            payload: {
              alertId: alert.id,
              constraintId: alert.constraintId,
              shortageQty: alert.shortageQty, material: alert.materialName,
              poNumber: alert.erpCheck.poNumber || null,
            },
          });
          await this.persistAlert(alert, tx);
        }).catch(error => auditHseDenial(error, this.prisma, this.governance));
      } else {
        await this.persistAlert(alert);
      }
      return entry;
    }

    if (alert.constraintId) {
      const current = await this.prisma.planningConstraint.findFirst({
        where: { id: alert.constraintId, tenantId: ctx.tenantId, projectId: alert.projectId, status: 'OPEN',
          shortageQty: alert.shortageQty, requiredQty: alert.requiredQty, materialName: alert.materialName,
          project: { status: 'ACTIVE' } },
      });
      if (!current) throw new ConflictException('Esta alerta cambió. Vuelve a consultar los faltantes.');
    }
    const { warehouseContact, managerContact } = await this.contacts(ctx.tenantId, alert.projectId);
    alert.warehouseContact = warehouseContact;
    alert.managerContact = managerContact;

    const logId = `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    if (action === 'call_warehouse') {
      const contact = warehouseContact;
      if (!contact?.phone) {
        throw new BadRequestException(
          'No hay teléfono configurado para el Bodeguero de esta obra. Agrégalo en Equipo y permisos.',
        );
      }
      const objective = `Llamar a ${contact.name} (Bodeguero de ${alert.projectName}) para verificar stock físico real de "${alert.materialName}". La planificación semanal requiere ${alert.requiredQty} ${alert.unit} para la partida "${alert.taskName}" (${alert.plannedStart}), pero en sistema solo figuran ${alert.availableQty} ${alert.unit}. ${alert.erpCheck.summary} Pregunta si existe stock físico no registrado o si confirmamos el faltante de ${alert.shortageQty} ${alert.unit}.`;

      try {
        const call = await this.voiceService.createOutboundCall(ctx, {
          to: contact.phone,
          projectId: alert.projectId,
          objective,
        });
        const entry: AlertActionLog = {
          id: logId,
          action,
          targetName: contact.name,
          targetPhone: contact.phone,
          status: 'ok',
          deliveryState: call.transportMode === 'sim' ? 'SIMULATED' : undefined,
          detail: call.summary
            ? `Llamada completada · ${call.summary}`
            : `Llamada iniciada (SID: ${call.callSid || call.id})`,
          summary: call.summary,
          transcript: call.transcript?.length ? call.transcript : undefined,
          timestamp: new Date().toISOString(),
        };
        return this.storeAction(alert, entry);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al llamar a bodega';
        const entry: AlertActionLog = {
          id: logId,
          action,
          targetName: contact.name,
          targetPhone: contact.phone,
          status: 'error',
          detail: msg,
          timestamp: new Date().toISOString(),
        };
        return this.storeAction(alert, entry);
      }
    }

    if (action === 'whatsapp_manager') {
      const contact = managerContact;
      if (!contact?.phone) {
        throw new BadRequestException(
          'No hay teléfono configurado para el Jefe de Obra / Administrador. Agrégalo en Equipo y permisos.',
        );
      }

      const waText = [
        `⚠️ *Alerta Preventiva Destraba · ${alert.projectName}*`,
        `Al analizar la planificación semanal (v${alert.planVersionNumber}), detectamos un quiebre de material:`,
        `• *Partida:* ${alert.wbsCode} · ${alert.taskName} (inicio ${alert.plannedStart})`,
        `• *Material:* ${alert.materialName}`,
        `• *Requerido vs Bodega:* ${alert.requiredQty} ${alert.unit} requeridos / ${alert.availableQty} disponibles (faltan ${alert.shortageQty})`,
        `• *Consulta ERP:* ${alert.erpCheck.summary}`,
        `Revisa el detalle y opciones de destrabe en la plataforma.`,
      ].join('\n');

      try {
        const res = await this.whatsappService.sendMessage(ctx, {
          to: contact.phone,
          message: waText,
          projectId: alert.projectId,
        });
        const reply = (res as { simulatedReply?: { senderName: string; text: string } }).simulatedReply;
        const entry: AlertActionLog = {
          id: logId,
          action,
          targetName: contact.name,
          targetPhone: contact.phone,
          status: reply ? 'ok' : 'pending',
          deliveryState: reply ? 'SIMULATED' : 'PENDING',
          detail: reply ? 'Respuesta simulada de WhatsApp.' : 'Resumen en cola, pendiente de confirmación.',
          replyText: reply?.text,
          timestamp: new Date().toISOString(),
        };
        return this.storeAction(alert, entry);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al enviar WhatsApp';
        const entry: AlertActionLog = {
          id: logId,
          action,
          targetName: contact.name,
          targetPhone: contact.phone,
          status: 'error',
          detail: msg,
          timestamp: new Date().toISOString(),
        };
        return this.storeAction(alert, entry);
      }
    }

    // call_manager
    const contact = managerContact;
    if (!contact?.phone) {
      throw new BadRequestException(
        'No hay teléfono configurado para el Jefe de Obra / Administrador.',
      );
    }
    const objective = `Llamar a ${contact.name} con una alerta preventiva sobre ${alert.projectName}. Al cruzar la planificación semanal recién subida, detectamos que la partida "${alert.taskName}" (inicio ${alert.plannedStart}) requiere ${alert.requiredQty} ${alert.unit} de "${alert.materialName}", pero en bodega solo hay ${alert.availableQty}. ${alert.erpCheck.summary} Informa brevemente el riesgo y pregunta si desea autorizar la gestión urgente con el proveedor.`;

    try {
      const call = await this.voiceService.createOutboundCall(ctx, {
        to: contact.phone,
        projectId: alert.projectId,
        objective,
      });
      const entry: AlertActionLog = {
        id: logId,
        action,
        targetName: contact.name,
        targetPhone: contact.phone,
        status: 'ok',
        deliveryState: call.transportMode === 'sim' ? 'SIMULATED' : undefined,
        detail: call.summary
          ? `Llamada completada · ${call.summary}`
          : `Llamada preventiva iniciada (SID: ${call.callSid || call.id})`,
        summary: call.summary,
        transcript: call.transcript?.length ? call.transcript : undefined,
        timestamp: new Date().toISOString(),
      };
      return this.storeAction(alert, entry);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al llamar al responsable';
      const entry: AlertActionLog = {
        id: logId,
        action,
        targetName: contact.name,
        targetPhone: contact.phone,
        status: 'error',
        detail: msg,
        timestamp: new Date().toISOString(),
      };
      return this.storeAction(alert, entry);
    }
  }
}
