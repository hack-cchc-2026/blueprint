import { Prisma } from '@destraba/database';
import { projectContext } from '../auth/project.guard';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import * as fs from 'fs';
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
  private uploads: WeeklyUploadRecord[] = [];
  private readonly storagePath: string;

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
  ) {
    this.storagePath =
      process.env.WEEKLY_PLAN_LOG_PATH ||
      path.join(
        path.dirname(process.env.VOICE_LOG_PATH || path.join(process.cwd(), 'data', 'voice-calls-log.json')),
        'weekly-plan-alerts.json',
      );
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf-8');
        const parsed = JSON.parse(raw) as WeeklyUploadRecord[];
        if (Array.isArray(parsed)) {
          this.uploads = parsed.slice(0, 30);
        }
      }
    } catch (err) {
      console.error('[WeeklyPlanning] Could not load persisted weekly alerts:', err);
    }
  }

  private persistToDisk() {
    try {
      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(this.uploads.slice(0, 30), null, 2),
        'utf-8',
      );
    } catch (err) {
      console.error('[WeeklyPlanning] Could not persist weekly alerts:', err);
    }
  }

  async uploadWeeklyPlan(
    ctx: AuthUserContext,
    projectId: string,
    file: Express.Multer.File,
    autoDispatch: boolean,
  ) {
    authorizeProjectAccess(ctx, projectId, 'write');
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
      if (supply?.covered.length) {
        // Only retire ERP shortages checked again for the same WBS and SKU.
        // Missing rows, unmatched materials and human decisions are not evidence of availability.
        const covered = new Map(supply.covered.map(entry => [entry.row.wbsCode, entry]));
        const candidates = await tx.planningConstraint.findMany({
          where: { ...scope, status: 'OPEN', erpSku: { not: null }, decisions: { none: {} } },
          select: { id: true, sourceRef: true, wbsCode: true, erpSku: true },
        });
        for (const candidate of candidates) {
          const match = covered.get(candidate.sourceRef);
          if (!match || match.matchedSku !== candidate.erpSku ||
              (match.row.ganttRef || match.row.wbsCode) !== candidate.wbsCode) continue;
          await tx.planningConstraint.update({
            where: { id: candidate.id, ...scope },
            data: {
              status: 'RESOLVED', slipDays: 0, shortageQty: 0, erpPoNumber: null,
              availableQty: match.availableQty, requiredQty: match.requiredQty, unit: match.unit,
              cause: 'Demanda cubierta por existencias de bodega.',
              erpSummary: `${supply.check.source} confirmó existencias suficientes al cargar el plan v${versionNumber}.`,
            },
          });
          coveredIds.push(candidate.id);
        }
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

        // Keep unmatched references visible but outside CPM until assigned.
        const targetWbs = row.ganttRef || row.wbsCode;

        // Persist as real PlanningConstraint in Postgres so Planificación (CPM D02) reflects impact immediately
        const existingConstraint = await tx.planningConstraint.findFirst({
          where: {
            tenantId: ctx.tenantId,
            projectId,
            sourceRef: row.wbsCode,
            erpSku: supply ? matchedSku : null,
            status: { in: ['OPEN', 'CONFIRMED'] },
          },
        });

        const fields = {
          wbsCode: targetWbs,
          taskName: row.taskName,
          cause: reason,
          sourceText: `${row.wbsCode} · ${row.taskName} (${row.restrictionText || reason})`,
          // Keep the effect of a mitigation already confirmed in Planificación.
          slipDays: existingConstraint?.status === 'CONFIRMED' ? existingConstraint.slipDays : row.critical ? 2 : 3,
          materialName, requiredQty, availableQty, shortageQty, unit,
          erpSku: supply ? matchedSku : null,
          erpPoNumber: openPo?.poNumber ?? null,
          erpSummary,
        };
        const dbConstraint = existingConstraint
          ? await tx.planningConstraint.update({
              where: { id: existingConstraint.id, ...scope },
              data: fields,
            })
          : await tx.planningConstraint.create({
              data: { ...scope, ...fields, sourceRef: row.wbsCode, status: 'OPEN' },
            });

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
          resolutionStatus: 'PENDING_APPROVAL',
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
          ...(supply && { erp: supply.check, coveredIds }),
        },
      });

      return record;
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 }).catch(error => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('La obra cambió durante la importación. Actualiza la vista y vuelve a intentarlo.');
      }
      throw error;
    });

    // Do not expose an upload or dispatch external work until the tasks, constraints and audit commit.
    this.uploads.unshift(record);
    this.persistToDisk();
    if (autoDispatch && record.alerts.length) {
      await this.dispatchShortages(ctx, record);
      this.persistToDisk();
    }
    return record;
  }

  private async dispatchShortages(ctx: AuthUserContext, record: WeeklyUploadRecord) {
    const { projectId, alerts } = record;
    for (const alert of alerts) {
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
          whatsappMessage: waText, voiceObjective,
        });
        // Disabled rules and missing recipients must never trigger an unconfigured call or message.
        if (!deliveries.length) {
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
    const allowed = new Set(projects.map(p => p.id));
    const list = this.uploads.filter(u => u.tenantId === ctx.tenantId && allowed.has(u.projectId));

    const constraintIds = list.flatMap((u) =>
      u.alerts.map((a) => a.constraintId).filter((id): id is string => Boolean(id)),
    );
    if (constraintIds.length > 0) {
      const dbConstraints = await this.prisma.planningConstraint.findMany({
        where: { tenantId: ctx.tenantId, id: { in: constraintIds } },
        select: { id: true, status: true, erpSku: true, shortageQty: true },
      });
      const statusMap = new Map(dbConstraints.map((c) => [c.id, c]));
      for (const u of list) {
        for (const a of u.alerts) {
          const constraint = a.constraintId ? statusMap.get(a.constraintId) : undefined;
          if (constraint?.status === 'RESOLVED') {
            a.resolutionStatus = constraint.erpSku && constraint.shortageQty === 0 ? 'COVERED' : 'APPROVED';
          } else if (constraint?.status === 'DISMISSED') a.resolutionStatus = 'DISMISSED';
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

  private findAlert(ctx: AuthUserContext, alertId: string): PreventiveAlert {
    for (const u of this.uploads) {
      if (u.tenantId !== ctx.tenantId) continue;
      const found = u.alerts.find((a) => a.id === alertId);
      if (found) return found;
    }
    throw new NotFoundException('Alerta preventiva no encontrada.');
  }

  async executeAlertAction(
    ctx: AuthUserContext,
    alertId: string,
    action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager' | 'approve' | 'dismiss',
  ): Promise<AlertActionLog> {
    const alert = this.findAlert(ctx, alertId);
    authorizeProjectAccess(ctx, alert.projectId, 'write');

    if (action === 'approve' || action === 'dismiss') {
      projectContext(ctx, alert.projectId, 'plan.publish');

      if (alert.constraintId) {
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.planningConstraint.updateMany({
            where: {
              id: alert.constraintId, tenantId: ctx.tenantId, projectId: alert.projectId,
              // Reimporting the same WBS updates one constraint. An older tab must
              // never authorize a different shortage using that shared identifier.
              sourceRef: alert.wbsCode, wbsCode: alert.ganttWbs || alert.wbsCode,
              taskName: alert.taskName, materialName: alert.materialName, unit: alert.unit,
              requiredQty: alert.requiredQty, shortageQty: alert.shortageQty,
              erpPoNumber: alert.erpCheck.poNumber ?? null,
              project: {
                status: 'ACTIVE',
                userRoles: { some: { userId: ctx.userId, role: 'SITE_ADMIN', user: { isActive: true } } },
              },
              status: { in: ['OPEN', 'CONFIRMED'] },
            },
            data: {
              status: action === 'approve' ? 'RESOLVED' : 'DISMISSED',
              ...(action === 'approve' ? { slipDays: 0 } : {}),
            },
          });

          if (!updated.count) throw new ConflictException('Esta alerta cambió o ya fue atendida. Actualiza la obra.');
          if (action === 'approve') {
            await tx.actionItem.create({
              data: {
                tenantId: ctx.tenantId,
                projectId: alert.projectId,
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
              material: alert.materialName,
              poNumber: alert.erpCheck.poNumber || null,
            },
          });
        });
      }

      alert.resolutionStatus = action === 'approve' ? 'APPROVED' : 'DISMISSED';
      alert.resolvedAt = new Date().toISOString();
      const entry: AlertActionLog = {
        id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: 'whatsapp_manager',
        targetName: ctx.email,
        targetPhone: 'Plataforma',
        status: 'ok',
        detail:
          action === 'approve'
            ? 'Gestión urgente aprobada por jefatura'
            : 'Alerta descartada por jefatura',
        timestamp: alert.resolvedAt,
      };
      alert.actions.unshift(entry);
      this.persistToDisk();
      return entry;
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
        alert.actions.unshift(entry);
        this.persistToDisk();
        return entry;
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
        alert.actions.unshift(entry);
        this.persistToDisk();
        return entry;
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
        alert.actions.unshift(entry);
        this.persistToDisk();
        return entry;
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
        alert.actions.unshift(entry);
        this.persistToDisk();
        return entry;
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
      alert.actions.unshift(entry);
      this.persistToDisk();
      return entry;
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
      alert.actions.unshift(entry);
      this.persistToDisk();
      return entry;
    }
  }
}
