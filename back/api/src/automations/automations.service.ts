import { SupplyMonitor } from './supply-monitor';
import { hostedPilot, openWhatsappQuestion, pilot, PILOT_POLL_MS } from './supply-pilot';
import { assertManager, checkRule, masked } from './supply-policy';
import { Assignees, definition, teamOptions, validateTeam } from './supply-source';
import { randomUUID } from 'node:crypto';
import { sessionAllowed } from '../auth/demo-session';
import { impactDetail, projectionInclude, siteProjection } from '../planning/site-projection';
import {
  BadRequestException,
  ConflictException,
  OnModuleDestroy,
  OnModuleInit,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import type { AgentMission, Prisma } from '@destraba/database';
import {
  AUTOMATION_ACTIONS,
  AUTOMATION_CONDITIONS,
  AUTOMATION_TRIGGERS,
  CONTACT_TYPE_LABELS,
  MISSION_CHANNEL_LABELS,
  ContactTypes,
  MissionChannels,
  PROJECT_ROLE_LABELS,
  ProjectRoles,
  evaluateWorkingHoursWindow,
  previewActionStep,
  STARTER_AUTOMATION_TEMPLATES,
  TEMPLATE_VARIABLES_HELP,
  evaluateAutomationPipeline,
  interpolateTemplate,
  type AutomationActionStep,
  type AutomationConditionStep,
  type AutomationRuleDefinition,
  type AutomationTriggerConfig,
  type AutomationTriggerType,
  type Category4M,
  type ContactType,
  type MissionChannel,
  type ProjectRole,
  type SiteWorkingItem,
  type WorkingHoursPolicy,
} from '@destraba/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { ContactsService } from '../contacts/contacts.service';
import { HseAlertsService } from '../governance/hse-alerts.service';
import { GovernanceService } from '../governance/governance.service';
import { detectHseCritical, RealtimeEventsService } from '../governance/realtime-events.service';
import { EmailChannelService } from '../omnichannel/email-channel.service';
import { RoleSimulatorService } from '../omnichannel/role-simulator.service';
import { VoiceService } from '../voice/voice.service';
import { VoiceHistory } from '../voice/voice-history';
import { voiceResult } from './voice-result';
import { QueueAcceptanceUnknown, WhatsappService } from '../whatsapp/whatsapp.service';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import { validationError } from '../common/validation';
import type { AuthUserContext } from '../common/tenant-context';

const TriggerSchema = z.object({
  id: z.string().trim().min(1).default('trg_1'),
  type: z.enum([
    'PO_DELAYED_OR_NO_DISPATCH',
    'WEEKLY_PLAN_SHORTAGE',
    'INBOUND_FIELD_REPORT',
    'OPEN_SCHEDULE_CONSTRAINT',
    'BUDGET_THRESHOLD_EXCEEDED',
    'ACTION_ITEM_OVERDUE',
  ]),
  params: z.record(z.unknown()).default({}),
});

const ConditionSchema = z.object({
  id: z.string().trim().min(1),
  type: z.enum([
    'MATERIAL_CONTAINS',
    'PO_WITHOUT_DISPATCH',
    'IS_CRITICAL_PATH',
    'MIN_FINANCIAL_IMPACT_CLP',
    'MIN_SLIP_DAYS',
    'CATEGORY_4M_IS',
    'IS_HSE_CRITICAL',
  ]),
  params: z.record(z.unknown()).default({}),
}).superRefine(({ type, params }, ctx) => {
  if (type !== 'MIN_FINANCIAL_IMPACT_CLP') return;
  const amount = params.minAmountClp ?? 0;
  if (!(typeof amount === 'string' && /^\d+$/.test(amount)) &&
      !(typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['params', 'minAmountClp'],
      message: 'Ingresa pesos enteros no negativos. Envía montos grandes como texto sin separadores.' });
  }
});

const MissionParamsSchema = z.object({
  assignees: Assignees,
  notifyChief: z.boolean().optional(),
  targetMode: z.enum(['PO_SUPPLIER_MATCH', 'SPECIFIC_CONTACT', 'PROJECT_ROLE', 'CONTACT_BY_TYPE']).optional(),
  contactType: z.enum(ContactTypes).optional(),
  projectRole: z.enum(ProjectRoles).optional(),
  channelLadder: z.array(z.enum(MissionChannels)).min(1).max(MissionChannels.length)
    .refine(channels => new Set(channels).size === channels.length, 'No repitas canales.').optional(),
  slaMinutes: z.number().int().min(5).max(720).optional(),
}).refine(p => p.targetMode !== 'PROJECT_ROLE' || p.projectRole,
  'Selecciona el cargo interno de obra.');

const ActionSchema = z.object({
  id: z.string().trim().min(1),
  type: z.enum([
    'AGENTIC_CONTACT_MISSION',
    'NOTIFY_INTERNAL_ROLE',
    'CREATE_ACTION_ITEM',
    'CREATE_HITL_PROPOSAL',
    'EMIT_LIVE_ALERT',
    'RECORD_AUDIT_FOLIO',
  ]),
  params: z.record(z.unknown()).default({}),
}).superRefine((action, ctx) => {
  const schema = action.type === 'AGENTIC_CONTACT_MISSION' ? MissionParamsSchema
    : action.type === 'NOTIFY_INTERNAL_ROLE' ? z.object({
      projectRole: z.enum(ProjectRoles), channel: z.enum(['WHATSAPP', 'CALL']).optional(),
    }) : undefined;
  const result = schema?.safeParse(action.params);
  if (result && !result.success) {
    for (const issue of result.error.issues) ctx.addIssue({ ...issue, path: ['params', ...issue.path] });
  }
});

const CreateRuleSchema = z.object({
  continuous: z.boolean().default(false),
  projectId: z.string().trim().nullable().optional(),
  name: z.string().trim().min(3, 'Ingresa un nombre descriptivo para la regla').max(140),
  description: z.string().trim().max(400).nullable().optional(),
  enabled: z.boolean().default(false),
  respectWorkingHours: z.boolean().default(true),
  trigger: TriggerSchema,
  conditions: z.array(ConditionSchema).max(10).default([]),
  actions: z.array(ActionSchema).min(1, 'Agrega al menos una acción').max(8),
});

const UpdateRuleSchema = CreateRuleSchema.partial();

const RunRuleSchema = z.object({
  dryRun: z.boolean().default(true),
  projectId: z.string().trim().optional(),
  ignoreWorkingHours: z.boolean().default(false),
  autoSimulateReply: z.boolean().default(false),
});

const AdvanceMissionSchema = z.object({
  action: z.enum([
    'NO_ANSWER_NEXT_CHANNEL',
    'SIMULATE_CONTACT_REPLY',
    'RETRY_CURRENT_CHANNEL',
    'CANCEL',
  ]),
  replyText: z.string().trim().max(1200).optional(),
});

const ACCOUNT_LABELS: Record<string, string> = {
  MATERIALES: 'Materiales',
  SUBCONTRATOS: 'Subcontratos',
  PERSONAL: 'Personal',
  MAQUINARIA_PROPIA: 'Maquinaria Propia',
  OTROS_EXPLOTACION: 'Otros Costos de Explotación',
  GASTOS_GENERALES: 'Gastos Generales',
  OTROS_ADMIN: 'Otros Gastos de Administración',
};

function addDaysIso(days: number): string {
  const ms = Date.now() + Math.max(0, days) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

const RETRY_INTERVAL_MS = 15_000;
const activeStatuses = ['IN_PROGRESS', 'WAITING_REPLY', 'PROCESSING'];
interface Recipient {
  contactId?: string;
  userId?: string;
  role?: ProjectRole;
  name: string;
  company?: string;
  roleOrTypeLabel: string;
  phone?: string;
  email?: string;
}
interface ChannelResult {
  summary: string;
  simulated: boolean;
  reply?: string;
  pending?: boolean;
  providerJobId?: string;
}

class VoiceAcceptanceUnknown extends Error {}

function forRecipient(item: SiteWorkingItem, recipient: Recipient): SiteWorkingItem {
  return {
    ...item,
    matchedContactName: recipient.name,
    vars: recipient.contactId
      ? { ...item.vars, proveedor: recipient.company || recipient.name }
      : item.vars,
  };
}

function normalizeDigits(phone?: string | null): string {
  return String(phone || '').split('@')[0].replace(/\D/g, '');
}

@Injectable()
export class AutomationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contactsService: ContactsService,
    private readonly governance: GovernanceService,
    private readonly realtimeEvents: RealtimeEventsService,
    private readonly emailChannel: EmailChannelService,
    private readonly roleSimulator: RoleSimulatorService,
    @Optional()
    @Inject(forwardRef(() => VoiceService))
    private readonly voiceService?: VoiceService,
    @Optional()
    @Inject(forwardRef(() => WhatsappService))
    private readonly whatsappService?: WhatsappService,
    @Optional() private readonly hse?: HseAlertsService,
    @Optional() private readonly supply?: SupplyMonitor,
  ) {}

  async getCatalog(ctx: AuthUserContext) {
    const state = await this.whatsappService?.getStatus(ctx).catch(() => null);
    return {
      modes: { ...this.supply?.modes(ctx.tenantId), EMAIL: this.emailChannel.getStatus().transportMode },
      senders: { CALL: masked(process.env.TWILIO_PHONE_NUMBER), WHATSAPP: masked(state?.info && 'number' in state.info ? state.info.number : null) },
      triggers: Object.values(AUTOMATION_TRIGGERS),
      conditions: Object.values(AUTOMATION_CONDITIONS),
      actions: Object.values(AUTOMATION_ACTIONS),
      templates: STARTER_AUTOMATION_TEMPLATES,
      variables: TEMPLATE_VARIABLES_HELP,
      channels: MissionChannels.map((c) => ({
        value: c,
        label: MISSION_CHANNEL_LABELS[c],
      })),
    };
  }

  private ensureCanWrite(ctx: AuthUserContext, projectId?: string | null) {
    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';
    if (isElevated) return;
    if (!projectId) {
      throw new ForbiddenException(
        'Selecciona una obra asignada o solicita permisos de administración para reglas globales.',
      );
    }
    authorizeProjectAccess(ctx, projectId, 'write');
  }

  private async resolveSystemContext(
    tenantId: string,
    userId?: string,
  ): Promise<AuthUserContext | null> {
    const admin = await this.prisma.user.findFirst({
      where: {
        tenantId, isActive: true, tenant: { status: 'ACTIVE' },
        ...(userId ? { id: userId } : { membership: { role: 'TENANT_ADMIN' } }),
      },
      orderBy: { createdAt: 'asc' },
      include: { tenant: true, membership: true, projectRoles: { where: { project: { status: 'ACTIVE' } } } },
    });
    if (!admin?.membership || !sessionAllowed(admin)) return null;
    return {
      userId: admin.id,
      tenantId: admin.tenantId,
      tenantSlug: admin.tenant.slug,
      tenantName: admin.tenant.name,
      email: admin.email,
      fullName: admin.fullName,
      tenantRole: admin.membership.role,
      rolesVersion: admin.membership.rolesVersion,
      projectRoles: admin.projectRoles.map((r) => ({
        projectId: r.projectId,
        role: r.role,
      })),
    };
  }

  async ensureStarterRules(tenantId: string) {
    const count = await this.prisma.automationRule.count({ where: { tenantId } });
    if (count > 0) return;

    await this.prisma.automationRule.createMany({
      skipDuplicates: true,
      data: STARTER_AUTOMATION_TEMPLATES.map(tpl => ({
        tenantId,
        projectId: null,
        name: tpl.name,
        description: tpl.description,
        enabled: false,
        isStarter: true,
        starterKey: tpl.key,
        respectWorkingHours: tpl.respectWorkingHours,
        triggerJson: tpl.trigger as unknown as Prisma.InputJsonValue,
        conditionsJson: tpl.conditions as unknown as Prisma.InputJsonValue,
        actionsJson: tpl.actions as unknown as Prisma.InputJsonValue,
      })),
    });
  }

  private mapRuleRow(row: {
    continuous: boolean;
    id: string;
    tenantId: string;
    projectId: string | null;
    name: string;
    description: string | null;
    enabled: boolean;
    isStarter: boolean;
    starterKey: string | null;
    respectWorkingHours: boolean;
    triggerJson: unknown;
    conditionsJson: unknown;
    actionsJson: unknown;
    lastRunAt: Date | null;
    runCount: number;
    createdAt: Date;
    updatedAt: Date;
    project?: { id: string; name: string; code: string } | null;
  }) {
    return {
      id: row.id,
      continuous: row.continuous,
      projectId: row.projectId,
      projectName: row.project?.name || null,
      projectCode: row.project?.code || null,
      name: row.name,
      description: row.description,
      enabled: row.enabled,
      isStarter: row.isStarter,
      starterKey: row.starterKey,
      respectWorkingHours: row.respectWorkingHours,
      trigger: row.triggerJson as AutomationTriggerConfig,
      conditions: (Array.isArray(row.conditionsJson)
        ? row.conditionsJson
        : []) as AutomationConditionStep[],
      actions: (Array.isArray(row.actionsJson)
        ? row.actionsJson
        : []) as AutomationActionStep[],
      lastRunAt: row.lastRunAt,
      runCount: row.runCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async listRules(ctx: AuthUserContext, projectId?: string) {
    await this.ensureStarterRules(ctx.tenantId);

    if (projectId) {
      authorizeProjectAccess(ctx, projectId, 'read');
    }

    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';
    const assignedProjectIds = ctx.projectRoles.map((r) => r.projectId);

    const rows = await this.prisma.automationRule.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(projectId
          ? { OR: [{ projectId }, { projectId: null }] }
          : isElevated
            ? {}
            : { OR: [{ projectId: { in: assignedProjectIds } }, { projectId: null }] }),
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ isStarter: 'desc' }, { createdAt: 'asc' }],
    });

    return rows.map((r) => this.mapRuleRow(r));
  }

  async supplyTeam(ctx: AuthUserContext, projectId: string) {
    if (!projectId) throw new BadRequestException('Selecciona una obra.');
    assertManager(ctx, projectId);
    await this.requireProject(ctx, projectId);
    return teamOptions(this.prisma, { tenantId: ctx.tenantId, projectId });
  }

  async createRule(ctx: AuthUserContext, input: unknown) {
    const parsed = CreateRuleSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const projectId =
      parsed.data.projectId && parsed.data.projectId.length > 0
        ? parsed.data.projectId
        : null;
    this.ensureCanWrite(ctx, projectId);
    await this.requireProject(ctx, projectId);

    if (pilot() && parsed.data.enabled) throw new ForbiddenException('Guarda la regla pausada durante el ensayo.');
    if (parsed.data.continuous) {
      checkRule(ctx,parsed.data);
      await validateTeam(this.prisma, { tenantId: ctx.tenantId, projectId: projectId! },
        parsed.data.actions[0].params, parsed.data.enabled);
    }
    const created = await this.prisma.automationRule.create({
      data: {
        tenantId: ctx.tenantId,
        projectId,
        continuous: parsed.data.continuous,
        ...(parsed.data.continuous && parsed.data.enabled && {
          armedByUserId: ctx.userId, armedModes:await this.supply!.arm(ctx,{...parsed.data,id:'',projectId}),nextScanAt:new Date(),
        }),
        name: parsed.data.name,
        description: parsed.data.description || null,
        enabled: parsed.data.enabled,
        isStarter: false,
        respectWorkingHours: parsed.data.respectWorkingHours,
        triggerJson: parsed.data.trigger as unknown as Prisma.InputJsonValue,
        conditionsJson: parsed.data.conditions as unknown as Prisma.InputJsonValue,
        actionsJson: parsed.data.actions as unknown as Prisma.InputJsonValue,
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
      },
    });

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'AUT',
        action: 'AUTOMATION_RULE_CREATED',
        payload: { ruleId: created.id, name: created.name },
      })
      .catch(() => null);

    return this.mapRuleRow(created);
  }

  async updateRule(ctx: AuthUserContext, id: string, input: unknown) {
    const parsed = UpdateRuleSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const existing = await this.prisma.automationRule.findFirst({
      where: { id, tenantId: ctx.tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Regla de automatización no encontrada.');
    }

    const nextProjectId =
      parsed.data.projectId !== undefined
        ? parsed.data.projectId && parsed.data.projectId.length > 0
          ? parsed.data.projectId
          : null
        : existing.projectId;

    this.ensureCanWrite(ctx, existing.projectId);
    this.ensureCanWrite(ctx, nextProjectId);
    await this.requireProject(ctx, nextProjectId);

    const continuous = parsed.data.continuous ?? existing.continuous;
    const enabled = parsed.data.enabled ?? existing.enabled;
    if (pilot() && enabled && (!continuous || parsed.data.actions || parsed.data.trigger || parsed.data.conditions))
      throw new ForbiddenException('Solo puedes activar el seguimiento autorizado sin modificarlo.');
    if (existing.continuous) {
      assertManager(ctx,existing.projectId!);
      if (nextProjectId !== existing.projectId || !continuous)
        throw new BadRequestException('Crea otra regla para cambiar la obra o el tipo de seguimiento.');
    }
    if (continuous) {
      const next = { ...definition(existing), ...parsed.data, projectId:nextProjectId };
      checkRule(ctx, next);
      if (existing.enabled && enabled) throw new ConflictException('Pausa la regla antes de modificar el seguimiento.');
      if (enabled || parsed.data.actions) {
        await validateTeam(this.prisma, { tenantId: ctx.tenantId, projectId: nextProjectId! },
          next.actions[0].params, enabled);
      }
    }
    const updated = await this.prisma.automationRule.update({
      where: { id: existing.id, tenantId: ctx.tenantId, projectId: existing.projectId, updatedAt:existing.updatedAt },
      data: {
        ...(continuous && { continuous, nextScanAt:enabled?new Date():null, ...(enabled && {
          armedByUserId:ctx.userId, armedModes:await this.supply!.arm(ctx,{ ...definition(existing), ...parsed.data, projectId:nextProjectId }),
        }) }),
        projectId: nextProjectId,
        runs: { updateMany: {
          where: { status: 'DEFERRED_HOURS' },
          data: { status: 'CANCELLED', nextRetryAt: null, summary: 'Se modificó la regla.' },
        } },
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.description !== undefined
          ? { description: parsed.data.description || null }
          : {}),
        ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
        ...(parsed.data.respectWorkingHours !== undefined
          ? { respectWorkingHours: parsed.data.respectWorkingHours }
          : {}),
        ...(parsed.data.trigger !== undefined
          ? { triggerJson: parsed.data.trigger as unknown as Prisma.InputJsonValue }
          : {}),
        ...(parsed.data.conditions !== undefined
          ? { conditionsJson: parsed.data.conditions as unknown as Prisma.InputJsonValue }
          : {}),
        ...(parsed.data.actions !== undefined
          ? { actionsJson: parsed.data.actions as unknown as Prisma.InputJsonValue }
          : {}),
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
      },
    });

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: updated.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'AUT',
        action: 'AUTOMATION_RULE_UPDATED',
        payload: { ruleId: updated.id, name: updated.name, enabled: updated.enabled },
      })
      .catch(() => null);

    return this.mapRuleRow(updated);
  }

  async deleteRule(ctx: AuthUserContext, id: string) {
    const existing = await this.prisma.automationRule.findFirst({
      where: { id, tenantId: ctx.tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Regla no encontrada.');
    }

    this.ensureCanWrite(ctx, existing.projectId);

    if(existing.continuous) {
      assertManager(ctx,existing.projectId!);
      if(await this.prisma.supplyCase.count({where:{tenantId:ctx.tenantId,ruleId:id}}))
        throw new ConflictException('Conserva el historial de seguimiento. Puedes pausar esta regla.');
    }
    await this.prisma.$transaction(async tx => {
      const where = { tenantId: ctx.tenantId, ruleId: id };
      if (await tx.agentMission.count({ where: { ...where, status: { in: activeStatuses } } })) {
        throw new ConflictException('Cierra las gestiones pendientes antes de eliminar la regla.');
      }
      await tx.agentMission.updateMany({ where, data: { ruleId: null, runId: null } });
      await tx.automationRule.delete({ where: { id, tenantId: ctx.tenantId, projectId: existing.projectId } });
    });

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: existing.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'AUT',
        action: 'AUTOMATION_RULE_DELETED',
        payload: { ruleId: existing.id, name: existing.name },
      })
      .catch(() => null);

    return { ok: true };
  }

  private async requireProject(ctx: AuthUserContext, id: string | null) {
    if (id && !await this.prisma.project.findFirst({
      where: { tenantId: ctx.tenantId, id, status: 'ACTIVE' }, select: { id: true },
    })) throw new NotFoundException('Obra no disponible.');
  }

  private async buildWorkingItems(params: {
    tenantId: string;
    projectId: string;
    scopedEntityIds?: string[];
  }): Promise<{
    items: SiteWorkingItem[];
    primaryWorkingHours?: Partial<WorkingHoursPolicy> | null;
  }> {
    const projects = await this.prisma.project.findMany({
      where: {
        tenantId: params.tenantId,
        id: params.projectId, status: 'ACTIVE',
      },
      include: {
        budgetAccounts: true,
        ...projectionInclude,
        purchaseOrders: {
          where: { status: 'OPEN' },
          include: { resource: true },
        },
        actionItems: {
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
        },
        siteEvents: {
          where: {
            ...(params.scopedEntityIds ? { id: { in: params.scopedEntityIds } } : {}),
            OR: [{ externalId: null }, {
              NOT: [
                { externalId: { startsWith: 'sim\\_' } },
                { externalId: { startsWith: 'out\\_' } },
                { externalId: { startsWith: 'mail\\_' } },
              ],
            }],
          },
          orderBy: { createdAt: 'desc' },
          take: 15,
        },
      },
    });

    if (!projects.length) throw new NotFoundException('Obra no disponible.');
    const items: SiteWorkingItem[] = [];
    const nowMs = Date.now();

    for (const proj of projects) {
      const projection = siteProjection(proj);
      const constraints = projection.open.filter(c => c.supplyState !== 'RECEIVED' && c.supplyState !== 'VERIFIED');
      const financials = (c?: typeof constraints[number]) => {
        const impact = c && projection.impacts.get(c.id);
        const amountClp = impact?.amountClp ?? null;
        return {
          fields: {
            constraintId: c?.id,
            amountClp,
            slipDays: impact?.delayDays ?? null,
            isCriticalPath: impact?.isCriticalPath ?? null,
          },
          vars: {
            dias_atraso: impact?.delayDays ?? 'por confirmar',
            monto_riesgo: amountClp == null ? 'por confirmar' : '$' + BigInt(amountClp).toLocaleString('es-CL'),
            partida: c ? c.wbsCode + ' · ' + c.taskName : 'sin vínculo único con una partida',
          },
          detail: c ? impactDetail(projection, c) : 'Sin impacto CPM atribuible',
        };
      };
      const lateDays = (date: Date | null) =>
        date ? Math.max(0, Math.floor((nowMs - date.getTime()) / 86_400_000)) : 0;

      // A purchase balance alone establishes neither a weekly shortage nor
      // its impact. Only attribute CPM to an unambiguous material and order.
      for (const po of proj.purchaseOrders) {
        if (po.remainingQty <= 0) continue;

        const delayDays = lateDays(po.promisedDate);
        const linked = constraints.filter(c => {
          const sku = c.supplySku ?? c.erpSku;
          return c.erpPoNumber === po.poNumber && (sku ? sku === po.resource.sku : c.materialName === po.resource.name);
        });
        const constraint = linked.length === 1 ? linked[0] : undefined;
        const impact = financials(constraint);

        const contact = await this.contactsService.resolveBestExternalContact({
          tenantId: params.tenantId,
          projectId: proj.id,
          supplierName: po.supplierName,
          materialName: po.resource.name,
          contactType: 'SUPPLIER',
        });

        items.push({
          id: `po_${po.id}`,
          entityType: 'PURCHASE_ORDER',
          entityId: po.id,
          wbsCode: constraint?.wbsCode,
          projectId: proj.id,
          projectName: proj.name,
          title: `${po.poNumber} · ${po.resource.name}`,
          subtitle: `${po.supplierName} · Saldo ${po.remainingQty.toLocaleString('es-CL')} ${po.resource.unit} (${po.dispatchRequested ? 'despacho pedido' : 'sin despacho solicitado'}) · ${impact.detail}`,
          category4m: 'MATERIALES',
          ...impact.fields,
          isHseCritical: false,
          shortageQty: constraint?.shortageQty ?? 0,
          unit: po.resource.unit,
          materialName: po.resource.name,
          sku: po.resource.sku,
          poNumber: po.poNumber,
          supplierName: po.supplierName,
          poDispatchRequested: po.dispatchRequested,
          poDelayDays: delayDays,
          overdueHours: delayDays * 24,
          budgetUsagePct: 0,
          matchedContactId: contact?.id,
          matchedContactName: contact ? `${contact.name} (${contact.company || 'Proveedor'})` : po.supplierName,
          matchedContactPhone: contact?.phone || undefined,
          matchedContactEmail: contact?.email || undefined,
          vars: {
            obra: proj.name,
            material: po.resource.name,
            faltante: `${po.remainingQty.toLocaleString('es-CL')} ${po.resource.unit}`,
            oc: po.poNumber,
            proveedor: contact?.company || po.supplierName,
            ...impact.vars,
          },
        });
      }

      // Open planning constraints include the actual weekly supply gaps.
      for (const c of constraints) {
        const impact = financials(c);
        const sku = c.supplySku ?? c.erpSku;
        const po = proj.purchaseOrders.find(row => row.poNumber === c.erpPoNumber &&
          (sku ? row.resource.sku === sku : c.materialName === row.resource.name));
        const contact = await this.contactsService.resolveBestExternalContact({
          tenantId: params.tenantId,
          projectId: proj.id,
          supplierName: c.supplySupplier || po?.supplierName,
          materialName: c.materialName || c.taskName,
          contactType: c.materialName ? 'SUPPLIER' : 'SUBCONTRACTOR',
        });

        items.push({
          id: `constraint_${c.id}`,
          entityType: 'CONSTRAINT',
          entityId: c.id,
          projectId: proj.id,
          projectName: proj.name,
          wbsCode: c.wbsCode,
          title: `${c.wbsCode} · ${c.taskName}`,
          subtitle: `${c.cause} · ${impact.detail}`,
          category4m: c.materialName ? 'MATERIALES' : 'MANO_DE_OBRA',
          ...impact.fields,
          isHseCritical: false,
          shortageQty: c.shortageQty ?? 0,
          unit: c.unit ?? undefined,
          materialName: c.materialName ?? undefined,
          supplierName: c.supplySupplier || po?.supplierName,
          sku: sku ?? undefined,
          poNumber: c.erpPoNumber ?? undefined,
          poDispatchRequested: po?.dispatchRequested,
          poDelayDays: lateDays(po?.promisedDate ?? null),
          overdueHours: Math.max(0, Math.floor((nowMs - c.createdAt.getTime()) / 3_600_000)),
          budgetUsagePct: 0,
          matchedContactId: contact?.id,
          matchedContactName: contact?.name,
          matchedContactPhone: contact?.phone || undefined,
          matchedContactEmail: contact?.email || undefined,
          vars: {
            obra: proj.name,
            material: c.materialName || c.taskName,
            faltante: c.shortageQty ? `${c.shortageQty} ${c.unit || 'unid.'}` : 'restricción activa',
            oc: c.erpPoNumber || 'por emitir',
            proveedor: contact?.company || 'Proveedor de obra',
            ...impact.vars,
          },
        });
      }

      // 3) Inbound Site Events (excluding outbound system messages)
      for (const ev of proj.siteEvents) {
        const meta = ev.extractedJson as { simulated?: boolean; direction?: string } | null;
        if (meta?.simulated || meta?.direction === 'outbound' || /^(sim_|out_)/.test(ev.externalId || '')) continue;
        if (ev.senderName?.includes('Correo saliente')) continue;
        if (ev.rawText.includes('Alerta Preventiva Destraba')) continue;

        items.push({
          id: `event_${ev.id}`,
          entityType: 'SITE_EVENT',
          entityId: ev.id,
          projectId: proj.id,
          projectName: proj.name,
          title: `${ev.senderName || ev.senderRef} (${ev.channel})`,
          subtitle: ev.rawText.slice(0, 140),
          category4m: (ev.category4m as Category4M | null) || 'MANO_DE_OBRA',
          ...financials().fields,
          isHseCritical: ev.isHseCritical,
          shortageQty: 0,
          poDelayDays: 0,
          overdueHours: 0,
          budgetUsagePct: 0,
          vars: {
            obra: proj.name,
            canal: ev.channel,
            material: ev.category4m || 'Terreno',
            faltante: 'reporte en terreno',
            oc: 'N/A',
            proveedor: ev.senderName || ev.senderRef,
            ...financials().vars,
            partida: ev.rawText.slice(0, 110),
          },
        });
      }

      // 4) Budget Accounts (7 canonical accounts)
      for (const acc of proj.budgetAccounts) {
        if (!acc.budgetClp || acc.budgetClp <= 0 || acc.committedClp == null || acc.spentClp == null) continue;
        const used = acc.committedClp + acc.spentClp;
        const pct = Math.round((used / acc.budgetClp) * 100);
        const accLabel = ACCOUNT_LABELS[acc.accountType] || acc.accountType;

        items.push({
          id: `budget_${acc.id}`,
          entityType: 'BUDGET_ACCOUNT',
          entityId: acc.id,
          projectId: proj.id,
          projectName: proj.name,
          title: `Cuenta ${acc.code} · ${accLabel}`,
          subtitle: `${pct}% utilizado ($${used.toLocaleString('es-CL')} de $${acc.budgetClp.toLocaleString('es-CL')})`,
          category4m: acc.accountType === 'MATERIALES' ? 'MATERIALES' : 'METODO',
          amountClp: used,
          slipDays: null,
          isCriticalPath: null,
          isHseCritical: false,
          shortageQty: 0,
          materialName: accLabel,
          poDelayDays: 0,
          overdueHours: 0,
          budgetUsagePct: pct,
          vars: {
            obra: proj.name,
            material: `Cuenta ${acc.code} ${accLabel}`,
            faltante: `${pct}% del presupuesto`,
            oc: acc.code,
            proveedor: proj.name,
            dias_atraso: 'por confirmar',
            partida: `Presupuesto ${accLabel}`,
            monto_riesgo: `$${used.toLocaleString('es-CL')}`,
          },
        });
      }

      // 5) Pending Action Items
      for (const ai of proj.actionItems) {
        const local = evaluateWorkingHoursWindow(new Date(nowMs), proj.workingHoursJson as WorkingHoursPolicy);
        const deadline = ai.promisedDate || ai.dueDate;
        if (deadline >= local.localDate) continue;
        const ageHours = Math.floor((Date.parse(local.localDate+'T'+local.localTime+'Z') - Date.parse(deadline)) / 3_600_000) - 24;
        items.push({
          id: `action_${ai.id}`,
          entityType: 'ACTION_ITEM',
          entityId: ai.id,
          projectId: proj.id,
          projectName: proj.name,
          title: ai.title,
          subtitle: `Responsable: ${ai.ownerRole} · Plazo ${deadline} (${ageHours}h vencida)`,
          category4m: 'METODO',
          ...financials().fields,
          isHseCritical: false,
          shortageQty: 0,
          poDelayDays: 0,
          overdueHours: ageHours,
          budgetUsagePct: 0,
          vars: {
            obra: proj.name,
            material: ai.ownerRole,
            faltante: ai.title,
            oc: ai.dueDate,
            proveedor: ai.ownerRole,
            ...financials().vars,
            partida: ai.title,
          },
        });
      }
    }

    const filteredItems =
      params.scopedEntityIds
        ? items.filter((i) => params.scopedEntityIds!.includes(i.entityId))
        : items;

    const primaryWorkingHours = (projects[0]?.workingHoursJson || null) as
      | Partial<WorkingHoursPolicy>
      | null;

    return { items: filteredItems, primaryWorkingHours };
  }

  async preview(ctx: AuthUserContext, rawBody: unknown) {
    const wrapped = z.object({
      rule: CreateRuleSchema,
      projectId: z.string().trim().optional(),
      ignoreWorkingHours: z.boolean().default(false),
    }).safeParse(rawBody && typeof rawBody === 'object' && 'rule' in rawBody
      ? rawBody : { rule: rawBody });
    if (!wrapped.success) throw validationError(wrapped.error);
    const { rule, projectId, ignoreWorkingHours } = wrapped.data;
    return this.executeScoped(ctx, { ...rule, id: '' }, {
      projectId, dryRun: true, ignoreWorkingHours, autoSimulateReply: false,
    });
  }

  async runRule(ctx: AuthUserContext, ruleId: string, rawBody: unknown) {
    const parsed = RunRuleSchema.safeParse(rawBody ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const row = await this.prisma.automationRule.findFirst({
      where: { id: ruleId, tenantId: ctx.tenantId },
    });
    if (!row) throw new NotFoundException('Regla no encontrada.');
    return this.executeScoped(ctx, this.mapRuleRow(row), parsed.data);
  }

  private async executeScoped(
    ctx: AuthUserContext,
    rule: AutomationRuleDefinition,
    options: z.infer<typeof RunRuleSchema>,
  ) {
    const { dryRun, autoSimulateReply } = options;
    if (pilot() && !dryRun) throw new ForbiddenException('En el ensayo solo puedes simular reglas manuales.');
    if (rule.continuous && !dryRun) throw new BadRequestException('La vigilancia continua solo permite simulación manual.');
    if (rule.continuous) checkRule(ctx,rule);
    if (rule.projectId) authorizeProjectAccess(ctx, rule.projectId, dryRun ? 'read' : 'write');
    if (rule.projectId && options.projectId && rule.projectId !== options.projectId) {
      throw new BadRequestException('La obra no coincide con el alcance de la regla.');
    }
    const projectId = rule.projectId || options.projectId;
    if (projectId) authorizeProjectAccess(ctx, projectId, dryRun ? 'read' : 'write');
    if (!dryRun) {
      this.ensureCanWrite(ctx, projectId);
      if (!rule.enabled) throw new BadRequestException('Activa la regla antes de ejecutarla.');
    }
    const projects = await this.prisma.project.findMany({
      where: {
        tenantId: ctx.tenantId, status: 'ACTIVE',
        ...(projectId ? { id: projectId } : ctx.tenantRole === 'MEMBER'
          ? { id: { in: ctx.projectRoles.map(r => r.projectId) } } : {}),
      },
      select: { id: true, name: true },
    });
    if (!projects.length) throw new ForbiddenException('No hay obras disponibles para la regla.');
    // Evaluate and persist each project separately. Never put another site's
    // traces in a project history row or reuse a neighbouring site's calendar.
    const runs: Array<Awaited<ReturnType<AutomationsService['executeRuleInternal']>>> = [];
    for (const project of projects) {
      runs.push(await this.executeRuleInternal({
        ctx, rule, dryRun, projectId: project.id, triggerSource: 'MANUAL',
        ignoreWorkingHours: dryRun && options.ignoreWorkingHours, autoSimulateReply,
      }));
    }
    const [first] = runs;
    const projectRuns = runs.map(({ traces, ...result }, index) => ({
      ...result, projectId: projects[index].id, projectName: projects[index].name,
    }));
    if (runs.length === 1) {
      if(rule.continuous) {
        const supplyPreview = await this.supply!.preview(ctx,rule);
        return { ...first, projectRuns, supplyPreview, itemsMatched:supplyPreview.length,
          summary:'Simulación sin envíos · '+supplyPreview.length+' casos de abastecimiento.' };
      }
      return { ...first, projectRuns };
    }
    const total = (key: 'itemsEvaluated' | 'itemsMatched' | 'missionsCreated') =>
      runs.reduce((sum, r) => sum + r[key], 0);
    const deferred = runs.filter(r => r.deferredByWorkingHours).length;
    return {
      ...first, projectRuns,
      runId: '',
      itemsEvaluated: total('itemsEvaluated'),
      itemsMatched: total('itemsMatched'),
      missionsCreated: total('missionsCreated'),
      deferredByWorkingHours: deferred > 0,
      bypassedWorkingHoursForHse: runs.some(r => r.bypassedWorkingHoursForHse),
      status: runs.every(r => r.status === first.status) ? first.status : 'PARTIAL',
      workingHoursReason: projectRuns.map(r => r.projectName + ' · ' + r.workingHoursReason).join(' / '),
      summary: `Total de ${runs.length} obras · ${first.mode === 'DRY_RUN' ? 'Simulación sin envíos' : 'Ejecución'} · ${total('itemsEvaluated')} revisados → ${total('itemsMatched')} coincidencias.`,
      traces: first.traces.map((trace, index) => {
        const steps = runs.map(r => r.traces[index]);
        return {
          ...trace,
          countBefore: steps.reduce((sum, step) => sum + step.countBefore, 0),
          countAfter: steps.reduce((sum, step) => sum + step.countAfter, 0),
          passed: steps.some(step => step.passed),
          detail: steps.map((step, i) => projects[i].name + ' · ' + step.detail).join(' / '),
          sampleItems: steps.flatMap(step => step.sampleItems).slice(0, 4),
          simulatedPreviews: steps.flatMap(step => step.simulatedPreviews || []).slice(0, 3),
        };
      }),
    };
  }

  async prepareSupply(tenantId:string,projectId:string,ids:string[]) {
    const handled=new Set<string>();
    if(!this.supply || !ids.length) return handled;
    const rules=await this.prisma.automationRule.findMany({where:{tenantId,projectId,enabled:true,continuous:true,
      triggerJson:{path:['type'],equals:'WEEKLY_PLAN_SHORTAGE'}}});
    for(const rule of rules) {
      for(const id of await this.supply.discover(rule,new Date(),ids)) handled.add(id);
    }
    return handled;
  }

  async triggerByEvent(params: {
    tenantId: string;
    projectId?: string | null;
    triggerType: AutomationTriggerType;
    scopedEntityIds?: string[];
    ctx?: AuthUserContext;
  }) {
    const { tenantId, projectId, scopedEntityIds } = params;
    if (!projectId || !scopedEntityIds?.length || process.env.SUPPLY_PILOT === 'true') return [];
    const ctx = await this.resolveSystemContext(tenantId, params.ctx?.userId);
    if (!ctx) return [];
    authorizeProjectAccess(ctx, projectId, 'write');
    const rules = await this.prisma.automationRule.findMany({
      where: { tenantId, enabled: true, OR: [{ projectId }, { projectId: null }] },
    });
    const results = [];
    for (const row of rules) {
      const rule = this.mapRuleRow(row);
      if (rule.continuous || rule.trigger.type !== params.triggerType) continue;
      try {
        results.push(await this.executeRuleInternal({
          ctx, rule, projectId, scopedEntityIds, dryRun: false,
          triggerSource: 'EVENT', ignoreWorkingHours: false, autoSimulateReply: false,
        }));
      } catch {
        this.logger.warn(`Falló la regla automática ${rule.id}.`);
      }
    }
    return results;
  }

  private async executeRuleInternal(params: {
    ctx: AuthUserContext;
    rule: AutomationRuleDefinition;
    dryRun: boolean;
    projectId: string;
    triggerSource: 'MANUAL' | 'EVENT';
    ignoreWorkingHours: boolean;
    autoSimulateReply: boolean;
    scopedEntityIds?: string[];
    deferredRunId?: string;
  }) {
    const { ctx, rule, dryRun, projectId, autoSimulateReply } = params;
    authorizeProjectAccess(ctx, projectId, dryRun ? 'read' : 'write');
    if (rule.projectId && projectId !== rule.projectId) throw new ForbiddenException();
    const { items, primaryWorkingHours } = await this.buildWorkingItems({
      tenantId: ctx.tenantId, projectId, scopedEntityIds: params.scopedEntityIds,
    });
    const evaluation = evaluateAutomationPipeline({
      rule: { ...rule, respectWorkingHours: rule.respectWorkingHours && !params.ignoreWorkingHours },
      candidateItems: items, projectWorkingHours: primaryWorkingHours,
    });
    const { matchedItems, traces, deferredByWorkingHours } = evaluation;
    // Only preview the same recipients that will actually receive each step.
    const recipients = new Map<AutomationActionStep, Array<Recipient | null>>();
    // Manual runs retain their three-record safety limit. An event carries a
    // bounded set of new records which must all be handled, including retries.
    const targets = params.triggerSource === 'EVENT' ? matchedItems : matchedItems.slice(0, 3);
    for (const action of rule.actions) {
      if (!['AGENTIC_CONTACT_MISSION', 'NOTIFY_INTERNAL_ROLE'].includes(action.type)) continue;
      const resolved = await Promise.all(targets.slice(0, 3).map(item => this.resolveActionRecipient(
        ctx.tenantId, item, action,
      )));
      recipients.set(action, resolved);
      const trace = traces.find(t => t.stepKind === 'ACTION' && t.stepId === action.id);
      if (trace) {
        trace.simulatedPreviews = targets.slice(0, 3).map((item, idx) => {
          const recipient = resolved[idx];
          if (!recipient) return 'Sin destinatario activo y verificable. No se enviará.';
          return previewActionStep([forRecipient(item, recipient)], action)[0];
        });
        if (resolved.some(r => !r)) trace.passed = false;
      }
    }

    const coordinated = new Set<string>();
    if (!dryRun && params.triggerSource === 'EVENT' && rule.trigger.type === 'WEEKLY_PLAN_SHORTAGE' &&
      targets.length && this.prisma.supplyCase) {
      const linked = await this.prisma.supplyCase.findMany({
        where: { tenantId: ctx.tenantId, projectId, constraintIds: { hasSome: targets.map(t => t.entityId) } },
        select: { constraintIds: true },
      });
      for (const row of linked) for (const id of row.constraintIds) coordinated.add(id);
    }

    const createdMissionIds: string[] = [];
    const effects: string[] = [];
    let failures = 0;
    if (!dryRun && !deferredByWorkingHours && targets.length) {
      for (const [index, item] of targets.entries()) {
        for (const action of rule.actions) {
          if (autoSimulateReply && action.type !== 'AGENTIC_CONTACT_MISSION') continue;
          if (coordinated.has(item.entityId) && (
            (action.type === 'AGENTIC_CONTACT_MISSION' && ['PO_SUPPLIER_MATCH','SPECIFIC_CONTACT'].includes(String(action.params.targetMode))) ||
            (action.type === 'NOTIFY_INTERNAL_ROLE' && ['WAREHOUSE_KEEPER','FIELD_WORKER'].includes(String(action.params.projectRole)))
          )) {
            effects.push('Contacto a cargo del seguimiento continuo.');
            continue;
          }
          const actor = await this.resolveSystemContext(ctx.tenantId, ctx.userId);
          if (!actor) throw new ForbiddenException();
          authorizeProjectAccess(actor, item.projectId, 'write');
          const resolved = recipients.get(action);
          const effect = await this.executeLiveAction({
            ctx: actor, ruleId: rule.id, ruleName: rule.name, triggerType: rule.trigger.type,
            item, action, autoSimulateReply,
            recipient: resolved && index >= resolved.length
              ? await this.resolveActionRecipient(ctx.tenantId, item, action)
              : resolved?.[index],
          });
          if (effect.missionId && effect.createdNewMission) createdMissionIds.push(effect.missionId);
          if (effect.failed) failures++;
          effects.push(effect.summary);
        }
      }
      if (!autoSimulateReply) {
        await this.prisma.automationRule.update({
          where: { id: rule.id, tenantId: ctx.tenantId },
          data: { lastRunAt: new Date(), runCount: { increment: 1 } },
        });
      }
    }
    const scheduled = !dryRun && !autoSimulateReply && deferredByWorkingHours;
    const data = {
      mode: dryRun || autoSimulateReply ? 'DRY_RUN' : 'LIVE',
      status: scheduled ? 'DEFERRED_HOURS'
        : failures ? (failures === effects.length ? 'FAILED' : 'PARTIAL') : 'COMPLETED',
      itemsEvaluated: evaluation.initialCount,
      itemsMatched: matchedItems.length,
      missionsCreated: createdMissionIds.length,
      summary: dryRun
        ? `Simulación sin envíos: ${evaluation.initialCount} revisados → ${matchedItems.length} cumplen la regla.`
        : scheduled
          ? `Pospuesta por horario laboral: ${matchedItems.length} coincidencia(s) en espera de apertura.`
          : (autoSimulateReply ? 'Simulación de respuesta sin envíos reales. ' : '')
            + (targets.length < matchedItems.length ? 'Límite manual de tres registros por obra. ' : '')
            + (effects.join(' · ') || 'Sin acciones ejecutadas.'),
      traceJson: traces as unknown as Prisma.InputJsonValue,
      nextRetryAt: scheduled ? new Date(Date.now() + RETRY_INTERVAL_MS) : null,
      ...(scheduled ? { deferredEntityIds: targets.map(i => i.entityId) } : {}),
    };
    const saved = !rule.id ? { id: '', createdAt: new Date() }
      : params.deferredRunId
        ? await this.prisma.automationRun.update({ where: { id: params.deferredRunId }, data })
        : await this.prisma.automationRun.create({ data: {
          ...data, tenantId: ctx.tenantId, projectId, ruleId: rule.id,
          actorUserId: ctx.userId, triggerSource: params.triggerSource,
        } });
    if (createdMissionIds.length) {
      await this.prisma.agentMission.updateMany({
        where: { id: { in: createdMissionIds }, tenantId: ctx.tenantId },
        data: { runId: saved.id },
      });
    }
    return {
      runId: saved.id, createdAt: saved.createdAt, mode: data.mode, status: data.status,
      itemsEvaluated: data.itemsEvaluated, itemsMatched: data.itemsMatched,
      missionsCreated: data.missionsCreated, summary: data.summary, traces,
      deferredByWorkingHours, workingHoursReason: evaluation.workingHoursReason,
      bypassedWorkingHoursForHse: evaluation.bypassedWorkingHoursForHse,
    };
  }

  private async resolveActionRecipient(
    tenantId: string,
    item: SiteWorkingItem,
    action: AutomationActionStep,
  ): Promise<Recipient | null> {
    const p = action.params;
    const internal = action.type === 'NOTIFY_INTERNAL_ROLE';
    const mode = internal ? 'PROJECT_ROLE' : p.targetMode || 'PO_SUPPLIER_MATCH';
    const { projectId } = item;
    if (mode === 'PROJECT_ROLE') {
      const role = String(p.projectRole || '') as ProjectRole;
      if (!ProjectRoles.includes(role)) return null;
      const bindings = await this.prisma.userProjectRole.findMany({
        take: 2,
        where: { tenantId, projectId, role, user: { isActive: true, membership: { isNot: null } } },
        include: { user: true }, orderBy: { userId: 'asc' },
      });
      if (bindings.length !== 1) return null;
      const [binding] = bindings;
      return {
        userId: binding.userId, role, name: binding.user.fullName,
        roleOrTypeLabel: PROJECT_ROLE_LABELS[role],
        phone: binding.user.phone || undefined, email: binding.user.email,
      };
    }
    if (mode === 'SPECIFIC_CONTACT' && !p.contactId) return null;
    if (!['PO_SUPPLIER_MATCH', 'SPECIFIC_CONTACT', 'CONTACT_BY_TYPE'].includes(String(mode))) return null;
    const contact = await this.contactsService.resolveBestExternalContact({
      tenantId, projectId,
      contactId: mode === 'SPECIFIC_CONTACT' ? String(p.contactId) : undefined,
      supplierName: mode === 'PO_SUPPLIER_MATCH' || (mode === 'SPECIFIC_CONTACT' && p.contactType === 'SUPPLIER') ? item.supplierName : undefined,
      materialName: mode === 'PO_SUPPLIER_MATCH' ? item.materialName : undefined,
      byTypeOnly: mode === 'CONTACT_BY_TYPE',
      contactType: String(p.contactType || 'SUPPLIER'),
    });
    if (!contact) return null;
    const typeLabel = CONTACT_TYPE_LABELS[contact.contactType as ContactType] || contact.contactType;
    return {
      contactId: contact.id, name: contact.name, company: contact.company || undefined,
      roleOrTypeLabel: contact.company ? `${typeLabel} · ${contact.company}` : typeLabel,
      phone: contact.phone || undefined, email: contact.email || undefined,
    };
  }

  // An explicit opt-out also applies to a custom rule contacting the same
  // internal user for that event. Recheck this on every retry.
  private async optedOut(
    tenantId: string, userId: string, triggerType: AutomationTriggerType, channel: MissionChannel,
  ) {
    const eventType = triggerType === 'WEEKLY_PLAN_SHORTAGE' ? 'STOCK_SHORTAGE'
      : triggerType === 'OPEN_SCHEDULE_CONSTRAINT' ? 'SCHEDULE_BLOCKER'
      : triggerType === 'INBOUND_FIELD_REPORT' ? 'HSE_CRITICAL' : null;
    if (!eventType || (channel !== 'WHATSAPP' && channel !== 'CALL')) return false;
    return Boolean(await this.prisma.notificationRule.findFirst({
      where: { tenantId, userId, eventType, channel, enabled: false }, select: { id: true },
    }));
  }

  private async executeLiveAction(params: {
    ctx: AuthUserContext;
    ruleId: string;
    ruleName: string;
    triggerType: AutomationTriggerType;
    item: SiteWorkingItem;
    action: AutomationActionStep;
    autoSimulateReply: boolean;
    recipient?: Recipient | null;
  }): Promise<{ summary: string; missionId?: string; createdNewMission?: boolean; failed?: boolean }> {
    const { ctx, item, action } = params;
    const p = action.params;

    switch (action.type) {
      case 'AGENTIC_CONTACT_MISSION': {
        const recipient = params.recipient;
        if (!recipient) {
          return { failed: true, summary: 'Sin destinatario activo y verificable. No se envió.' };
        }

        const config = MissionParamsSchema.safeParse(p);
        if (!config.success) return { failed: true, summary: 'Configuración de contacto no válida.' };
        const ladder = config.data.channelLadder ?? [...MissionChannels];

        const expectedFields = String(p.expectedFieldsText || 'fecha_despacho, compromiso')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        const interpolatedGoal = interpolateTemplate(
          String(
            p.objectiveTemplate ||
              'Confirmar fecha y hora exacta de despacho de {{material}} ({{oc}}) para {{obra}}.',
          ),
          forRecipient(item, recipient),
        );

        const slaMinutes = config.data.slaMinutes ?? 30;

        const mission = await this.prisma.agentMission.create({
          data: {
            tenantId: ctx.tenantId,
            projectId: item.projectId,
            ruleId: params.ruleId,
            contactId: recipient.contactId ?? null,
            targetUserId: recipient.userId,
            targetRole: recipient.role,
            actorUserId: ctx.userId,
            simulated: params.autoSimulateReply,
            targetName: recipient.name,
            targetRoleOrType: recipient.roleOrTypeLabel,
            targetPhone: recipient.phone ?? null,
            targetEmail: recipient.email ?? null,
            entityType: item.entityType,
            entityId: item.entityId,
            entityTitle: item.title,
            objectivePrompt: interpolatedGoal,
            expectedFieldsJson: expectedFields as unknown as Prisma.InputJsonValue,
            channelLadderJson: ladder as unknown as Prisma.InputJsonValue,
            currentStepIndex: 0,
            currentChannel: ladder[0],
            slaMinutes,
            status: 'IN_PROGRESS',
            nextRetryAt: null,
          },
        }).catch((error: unknown) => {
          if ((error as { code?: string }).code === 'P2002') return null;
          throw error;
        });
        if (!mission) return { summary: 'Gestión ya en curso para esta regla y registro.' };

        const result = await this.executeMissionCurrentStep({
          ctx, missionId: mission.id, autoSimulateReply: params.autoSimulateReply,
        });
        return { ...result, missionId: mission.id, createdNewMission: true };
      }

      case 'NOTIFY_INTERNAL_ROLE': {
        const target = params.recipient;
        if (!target?.userId || !target.phone) return { failed: true, summary: 'Sin responsable activo con teléfono.' };
        const channel = p.channel === 'CALL' ? 'CALL' : 'WHATSAPP';
        if (await this.optedOut(ctx.tenantId, target.userId, params.triggerType, channel)) {
          return { failed: true, summary: 'El responsable desactivó el aviso por este canal.' };
        }
        const message = interpolateTemplate(String(p.messageTemplate || item.title), item);
        try {
          const delivery = await this.sendPhone(ctx, item.projectId, target.phone, message, channel, false);
          return { summary: delivery.summary, failed: Boolean(delivery.pending) };
        } catch {
          return { failed: true, summary: 'No se pudo confirmar el aviso al responsable.' };
        }
      }

      case 'CREATE_ACTION_ITEM': {
        const ownerRole = String(p.ownerRole || 'Adquisiciones');
        const dueInDays = Math.max(0, Number(p.dueInDays ?? 1) || 0);
        const title = interpolateTemplate(String(p.titleTemplate || item.title), item);

        await this.prisma.actionItem.create({
          data: {
            tenantId: ctx.tenantId,
            projectId: item.projectId,
            title,
            ownerRole,
            dueDate: addDaysIso(dueInDays),
            status: 'PENDING',
          },
        });
        return { summary: `Tarea creada para ${ownerRole}` };
      }

      case 'CREATE_HITL_PROPOSAL': {
        const title = interpolateTemplate(String(p.proposalTitleTemplate || item.title), item);
        const existingConstraint = await this.prisma.planningConstraint.findFirst({
          where: {
            tenantId: ctx.tenantId,
            projectId: item.projectId,
            ...(item.constraintId ? { id: item.constraintId } : { sourceRef: item.poNumber || item.entityId }),
            status: { in: ['OPEN', 'CONFIRMED'] },
          },
        });

        if (!existingConstraint) {
          await this.prisma.planningConstraint.create({
            data: {
              tenantId: ctx.tenantId,
              projectId: item.projectId,
              wbsCode: item.wbsCode || item.poNumber || item.entityId,
              taskName: title,
              cause: item.subtitle,
              sourceRef: item.poNumber || item.entityId,
              sourceText: `Propuesta generada por regla "${params.ruleName}": ${title}`,
              slipDays: 0,
              slipKnown: false,
              materialName: item.materialName ?? null,
              shortageQty: item.shortageQty || null,
              unit: item.unit ?? null,
              erpPoNumber: item.poNumber ?? null,
              status: 'OPEN',
            },
          });
        }
        return { summary: `Propuesta enviada a Trabas y Decisiones (Por aprobar)` };
      }

      case 'EMIT_LIVE_ALERT': {
        if (p.severity === 'HSE_URGENT') {
          if (!this.hse) return { failed: true, summary: 'No se pudo guardar la alerta HSE.' };
          const { alert, created } = await this.hse.signal({
            tenantId: ctx.tenantId, projectId: item.projectId,
            eventKey: item.entityType + ':' + item.entityId,
            reporterName: ctx.fullName, actorId: ctx.userId,
            source: 'AUTOMATION', description: item.subtitle || item.title,
          });
          return { summary: (created ? 'Urgencia publicada ' : 'Urgencia ya registrada ') + alert.folio };
        }
        this.realtimeEvents.emit({
          tenantId: ctx.tenantId,
          projectId: item.projectId,
          projectName: item.projectName,
          type: 'mission_updated',
          title: 'Alerta Automatizada · ' + item.title,
          detail: item.subtitle,
        });
        return { summary: `Alerta en vivo emitida en pantalla` };
      }

      case 'RECORD_AUDIT_FOLIO': {
        const prefix = String(p.folioPrefix || 'AUT');
        const entry = await this.governance.appendAuditEntry(this.prisma, {
          tenantId: ctx.tenantId,
          projectId: item.projectId,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          folioPrefix: prefix,
          action: `AUTOMATION_${prefix}_RECORDED`,
          payload: {
            ruleId: params.ruleId,
            ruleName: params.ruleName,
            entityType: item.entityType,
            entityId: item.entityId,
            title: item.title,
          },
        });
        return { summary: `Folio ${entry.folio} firmado en bitácora` };
      }

      default:
        return { summary: 'Acción procesada' };
    }
  }

  async listMissions(
    ctx: AuthUserContext,
    filters?: { projectId?: string; status?: string; id?: string },
  ) {
    if (filters?.projectId) {
      authorizeProjectAccess(ctx, filters.projectId, 'read');
    }

    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';
    const assignedProjectIds = ctx.projectRoles.map((r) => r.projectId);

    const missions = await this.prisma.agentMission.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(filters?.projectId
          ? { projectId: filters.projectId }
          : isElevated
            ? {}
            : { projectId: { in: assignedProjectIds } }),
        ...(filters?.id ? { id: filters.id } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
      },
      include: {
        project: { select: { id: true, name: true, code: true } },
        rule: { select: { id: true, name: true } },
        contact: {
          select: {
            id: true,
            name: true,
            company: true,
            contactType: true,
            specialty: true,
          },
        },
        attempts: {
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });

    return missions.map((m) => ({
      id: m.id,
      simulated: m.simulated,
      projectId: m.projectId,
      projectName: m.project?.name || null,
      ruleId: m.ruleId,
      ruleName: m.rule?.name || 'Gestión directa',
      contactId: m.contactId,
      targetName: m.targetName,
      targetRoleOrType: m.targetRoleOrType,
      targetPhone: m.targetPhone,
      targetEmail: m.targetEmail,
      entityType: m.entityType,
      entityId: m.entityId,
      entityTitle: m.entityTitle,
      objectivePrompt: m.objectivePrompt,
      expectedFields: (Array.isArray(m.expectedFieldsJson)
        ? m.expectedFieldsJson
        : []) as string[],
      channelLadder: (Array.isArray(m.channelLadderJson)
        ? m.channelLadderJson
        : ['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL']) as MissionChannel[],
      currentStepIndex: m.currentStepIndex,
      currentChannel: m.currentChannel as MissionChannel,
      slaMinutes: m.slaMinutes,
      status: m.status,
      outcomeSummary: m.outcomeSummary,
      extractedData: (m.extractedDataJson || null) as Record<string, string> | null,
      nextRetryAt: m.nextRetryAt,
      resolvedAt: m.resolvedAt,
      createdAt: m.createdAt,
      attempts: m.attempts.map((a) => ({
        id: a.id,
        stepIndex: a.stepIndex,
        channel: a.channel as MissionChannel,
        channelLabel: MISSION_CHANNEL_LABELS[a.channel as MissionChannel] || a.channel,
        recipient: a.recipient,
        outboundPayload: a.outboundPayload,
        status: a.status,
        responseSummary: a.responseSummary,
        transcript: (Array.isArray(a.transcriptJson) ? a.transcriptJson : null) as Array<{
          role: 'assistant' | 'user';
          text: string;
          timestamp: string;
        }> | null,
        createdAt: a.createdAt,
      })),
    }));
  }

  async listRuns(ctx: AuthUserContext, filters?: { ruleId?: string; projectId?: string }) {
    if (filters?.projectId) {
      authorizeProjectAccess(ctx, filters.projectId, 'read');
    }

    const runs = await this.prisma.automationRun.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(filters?.ruleId ? { ruleId: filters.ruleId } : {}),
        ...(filters?.projectId
          ? { projectId: filters.projectId }
          : ctx.tenantRole === 'MEMBER'
            ? { projectId: { in: ctx.projectRoles.map(r => r.projectId) } }
            : {}),
      },
      include: {
        rule: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    return runs.map((r) => ({
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.rule.name,
      projectId: r.projectId,
      projectName: r.project?.name || null,
      mode: r.mode,
      triggerSource: r.triggerSource,
      status: r.status,
      itemsEvaluated: r.itemsEvaluated,
      itemsMatched: r.itemsMatched,
      missionsCreated: r.missionsCreated,
      summary: r.summary,
      traces: r.traceJson,
      createdAt: r.createdAt,
    }));
  }

  private async sendPhone(
    ctx: AuthUserContext,
    projectId: string,
    to: string,
    message: string,
    channel: 'CALL' | 'WHATSAPP',
    forceSim: boolean,
    requestId?: string,
    deferWhatsappReceipt = false,
  ): Promise<ChannelResult> {
    if (channel === 'CALL') {
      const voice = this.voiceService;
      if (!voice) throw new Error('Canal no disponible.');
      const transportMode = forceSim ? 'sim' : voice.getTransportMode(ctx.tenantId);
      if (transportMode === 'real' && !voice.isConfigured) throw new Error('Twilio sin configurar.');
      if (transportMode === 'real' && voice.trialRequired && requestId) {
        throw new VoiceAcceptanceUnknown('La voz está restringida al ensayo autorizado. No se marcó.');
      }
      let call: Awaited<ReturnType<VoiceService['createOutboundCall']>>;
      try {
        call = await voice.createOutboundCall(ctx, {
          to, projectId, objective: message, transportMode, requestId,
        }, { forceSim });
      } catch (error) {
        if (transportMode !== 'real' || !requestId) throw error;
        throw new VoiceAcceptanceUnknown('No se confirmó la llamada. Revisa el historial antes de contactar al proveedor.');
      }
      if (transportMode === 'real' && requestId) {
        if (!call.id || !call.callSid) throw new VoiceAcceptanceUnknown('Falta el identificador de la llamada. Revisa el historial.');
        return { simulated: false, pending: true, providerJobId: call.id, summary: 'Llamada en curso. Pendiente de respuesta.' };
      }
      if (!call.callSid || ['failed', 'canceled', 'busy', 'no-answer'].includes(call.status)) throw new Error('Llamada no aceptada.');
      const simulated = call.transportMode === 'sim';
      return {
        summary: simulated ? 'Llamada simulada.' : 'Solicitud de llamada aceptada por Twilio.',
        simulated,
        reply: simulated ? call.transcript.filter(t => t.role === 'user').map(t => t.text).join(' ') : undefined,
      };
    }
    const wa = this.whatsappService;
    if (!wa) throw new Error('Canal no disponible.');
    const transportMode = forceSim ? 'sim' : wa.getTransportMode(ctx.tenantId);
    const sent = await wa.sendMessage(ctx, { to, message, projectId, transportMode },
      { skipOperationalSignals: true, forceSim });
    if (!sent.queued || !sent.jobId) throw new Error('WhatsApp no aceptado.');
    if (transportMode === 'sim') {
      return { summary: 'WhatsApp simulado.', simulated: true, reply: sent.simulatedReply?.text };
    }
    const providerJobId = String(sent.jobId);
    // Publish the attempt before polling. An immediate reply can then be tied
    // to this exact queue job, without consulting unrelated inbox messages.
    if (deferWhatsappReceipt) return {
      simulated: false, pending: true, providerJobId,
      summary: 'Envío en cola, pendiente de acuse de WhatsApp.',
    };
    // Once enqueued, a temporary polling failure cannot prove delivery failed.
    const { status } = await wa.waitForSend(ctx, providerJobId).catch(() => ({ status: 'PENDING' }));
    if (status === 'FAILED') throw new Error('Envío fallido.');
    if (status !== 'SENT') {
      return { simulated: false, pending: true, providerJobId,
        summary: status === 'UNKNOWN' ? 'Envío sin confirmación de WhatsApp.' : 'Envío en cola, pendiente de acuse de WhatsApp.' };
    }
    return { summary: 'Envío confirmado por WhatsApp.', simulated: false, providerJobId };
  }

  private async recipientStillActive(m: AgentMission) {
    if (!m.projectId) return false;
    if (m.contactId) {
      const c = await this.contactsService.resolveBestExternalContact({
        tenantId: m.tenantId, projectId: m.projectId, contactId: m.contactId,
      });
      return c && c.phone === m.targetPhone && c.email === m.targetEmail;
    }
    if (!m.targetUserId || !m.targetRole) return false;
    const binding = await this.prisma.userProjectRole.findFirst({
      where: {
        tenantId: m.tenantId, projectId: m.projectId, userId: m.targetUserId, role: m.targetRole as ProjectRole,
        user: { isActive: true, membership: { isNot: null } },
      },
      include: { user: true },
    });
    return binding && binding.user.phone === m.targetPhone && binding.user.email === m.targetEmail;
  }

  private async stopMission(missionId: string, summary: string, status = 'FAILED') {
    await this.prisma.agentMission.update({
      where: { id: missionId },
      data: { status, nextRetryAt: null, resolvedAt: new Date(), outcomeSummary: summary },
    });
    return { summary, failed: status === 'FAILED' };
  }

  private async missionSourceActive(m: AgentMission & { rule?: { enabled: boolean; projectId: string | null } | null }) {
    if (m.rule) return m.rule.enabled && (!m.rule.projectId || m.rule.projectId === m.projectId);
    if (!m.projectId || m.ruleId || !m.lookaheadPlanId ||
        !['LOOKAHEAD_TASK', 'LOOKAHEAD_CHECKIN'].includes(m.entityType)) return false;
    return Boolean(await this.prisma.lookaheadPlan.findFirst({
      where: { tenantId: m.tenantId, projectId: m.projectId, id: m.lookaheadPlanId, status: 'ACTIVE' },
      select: { id: true },
    }));
  }

  async startLookaheadMission(ctx: AuthUserContext, missionId: string) {
    const claimed = await this.prisma.agentMission.updateMany({
      where: { id: missionId, tenantId: ctx.tenantId, actorUserId: ctx.userId, status: 'LOOKAHEAD_READY',
        ruleId: null, lookaheadPlanId: { not: null } },
      data: { status: 'IN_PROGRESS', nextRetryAt: null },
    });
    if (!claimed.count) return;
    return this.executeMissionCurrentStep({ ctx, missionId, autoSimulateReply: false });
  }

  private async executeMissionCurrentStep(params: {
    ctx: AuthUserContext;
    missionId: string;
    autoSimulateReply: boolean;
  }): Promise<{ summary: string; failed?: boolean }> {
    const { ctx, missionId, autoSimulateReply } = params;
    const m = await this.prisma.agentMission.findFirst({
      where: { id: missionId, tenantId: ctx.tenantId },
      include: { project: true, rule: true },
    });
    if (!m?.projectId || !m.project || m.project.status !== 'ACTIVE' || !await this.missionSourceActive(m)) {
      return this.stopMission(missionId, 'La obra o la regla ya no está activa.', 'CANCELLED');
    }
    authorizeProjectAccess(ctx, m.projectId, 'write');
    if (!await this.recipientStillActive(m)) {
      return this.stopMission(missionId, 'El destinatario cambió o dejó de estar disponible.');
    }
    const ladder = m.channelLadderJson as MissionChannel[];
    const { tenantId, projectId } = m;
    for (let index = m.currentStepIndex; index < ladder.length; index++) {
      const channel = ladder[index];
      if (m.lookaheadPlanId && !m.simulated && channel !== 'ESCALATE_INTERNAL') {
        const mode = channel === 'WHATSAPP' ? this.whatsappService?.getTransportMode(tenantId)
          : channel === 'CALL' ? this.voiceService?.getTransportMode(tenantId) : this.emailChannel.getStatus().transportMode;
        if (mode !== 'real' || !evaluateWorkingHoursWindow(new Date(), m.project.workingHoursJson as WorkingHoursPolicy).withinWindow)
          return this.stopMission(m.id, 'Revisa horario y canal antes de contactar desde Lookahead.');
      }
      const position = { currentStepIndex: index, currentChannel: channel };
      if (channel === 'ESCALATE_INTERNAL') {
        return this.finishMission(ctx, m, index, 'ESCALATED',
          'No hubo confirmación. Se requiere intervención del jefe de obra.');
      }

      const recipient = channel === 'EMAIL' ? m.targetEmail : m.targetPhone;
      const message = channel === 'WHATSAPP'
        ? `Hola ${m.targetName}. ${m.project.name} · ${m.entityTitle}\n${m.objectivePrompt}`
        : channel === 'EMAIL'
          ? `Estimado/a ${m.targetName}:\n${m.project.name} · ${m.entityTitle}\n${m.objectivePrompt}`
          : m.objectivePrompt + ' No comprometas pagos adicionales ni apruebes sobrecostos.';
      const attempt = {
        tenantId, missionId, channel, stepIndex: index,
        recipient: recipient || 'Sin dirección registrada', outboundPayload: message,
      };
      if (m.targetUserId && await this.optedOut(tenantId, m.targetUserId,
        m.rule ? (m.rule.triggerJson as unknown as AutomationTriggerConfig).type : 'OPEN_SCHEDULE_CONSTRAINT', channel)) {
        await this.prisma.missionAttempt.create({ data: {
          ...attempt, status: 'SKIPPED', responseSummary: 'El responsable desactivó el aviso por este canal.',
        } });
        continue;
      }
      // Reserve a durable request ID before calling the provider. This also
      // lets the operator trace an interrupted send through the voice history.
      const reservation = channel === 'CALL' ? await this.prisma.missionAttempt.create({
        data: { ...attempt, id: randomUUID(), status: 'PENDING' },
      }) : undefined;
      const record = (data: Pick<Prisma.MissionAttemptUncheckedCreateInput,
        'providerJobId' | 'status' | 'responseSummary' | 'transcriptJson'>) => reservation
        ? this.prisma.missionAttempt.update({ where: { id: reservation.id }, data })
        : this.prisma.missionAttempt.create({ data: { ...attempt, ...data } });
      let result: ChannelResult;
      try {
        if (!recipient) throw new Error('Sin destino.');
        if (channel === 'EMAIL') {
          const mail = await this.emailChannel.sendMissionEmail({
            tenantId, projectId, recipientName: m.targetName, toEmail: recipient,
            subject: `Coordinación de obra · ${m.entityTitle}`, body: message,
            objective: m.objectivePrompt, simulateReply: autoSimulateReply, forceSim: m.simulated,
          });
          result = {
            simulated: mail.transport === 'sim', reply: mail.simulatedReply?.body,
            summary: mail.transport === 'sim' ? 'Correo simulado.' : 'Correo aceptado por el proveedor.',
          };
        } else {
          result = await this.sendPhone(ctx, projectId, recipient, message, channel, m.simulated, reservation?.id, true);
        }
      } catch (error) {
        if (error instanceof VoiceAcceptanceUnknown && reservation) {
          return this.finishMission(ctx, m, index, 'ESCALATED', error.message, undefined,
            { id: reservation.id, status: 'UNKNOWN' });
        }
        if (error instanceof QueueAcceptanceUnknown) {
          const summary = 'No hay acuse de la cola de WhatsApp. Verifica el envío antes de reintentar.';
          await this.prisma.missionAttempt.create({ data: { ...attempt, status: 'UNKNOWN', responseSummary: summary } });
          return this.stopMission(m.id, summary);
        }
        await record({
          status: 'FAILED', responseSummary: !recipient
            ? 'Faltan los datos de contacto para este canal.'
            : 'Canal no disponible o envío rechazado.',
        });
        continue;
      }

      const simulated = m.simulated || result.simulated;
      const reply = simulated && autoSimulateReply ? result.reply : undefined;
      const evaluation = reply ? await this.evaluateReply(m, channel, reply) : undefined;
      const summary = evaluation?.summary ?? result.summary;
      const timestamp = new Date().toISOString();
      const recorded = await record({
        providerJobId: result.providerJobId,
        status: result.pending ? 'PENDING' : evaluation
          ? evaluation.achieved ? 'REPLIED_ACHIEVED' : 'REPLIED_INCOMPLETE'
          : 'WAITING_REPLY',
        responseSummary: summary,
        transcriptJson: channel === 'CALL' && !simulated ? [] : [
          { role: 'assistant', text: message, timestamp },
          ...(reply ? [{ role: 'user', text: reply, timestamp }] : []),
        ],
      });
      if (evaluation?.achieved) {
        return this.finishMission(ctx, { ...m, simulated }, index, 'ACHIEVED', summary, evaluation.extractedData);
      }
      const waiting = await this.prisma.agentMission.update({
        where: { id: missionId },
        data: {
          ...position, status: 'WAITING_REPLY', simulated,
          actorUserId: ctx.userId,
          nextRetryAt: new Date(Date.now() + (result.pending ? RETRY_INTERVAL_MS : m.slaMinutes * 60_000)),
        },
      });
      this.realtimeEvents.emit({
        tenantId, projectId, projectName: m.project.name, type: 'mission_updated',
        title: `${m.targetName} · ${m.entityTitle}`, detail: summary,
      });
      if (channel === 'WHATSAPP' && !simulated && result.providerJobId && this.whatsappService) {
        const receipt = await this.whatsappService.waitForSend(ctx, result.providerJobId).catch(() => null);
        if (receipt?.status === 'SENT' || receipt?.status === 'FAILED') {
          const confirmed = await this.reconcileWhatsapp(ctx, waiting, recorded, new Date(), receipt.status);
          if (confirmed && receipt.status === 'FAILED') continue;
          if (confirmed) return { summary: confirmed };
        }
      }
      return { summary };
    }
    return this.stopMission(missionId, 'No quedan canales disponibles para obtener una respuesta.');
  }

  private evaluateReply(m: AgentMission, channel: MissionChannel, reply: string) {
    return this.roleSimulator.evaluateMissionOutcome({
      objective: m.objectivePrompt, expectedFields: m.expectedFieldsJson as string[],
      channel: MISSION_CHANNEL_LABELS[channel], contactName: m.targetName, interactionText: reply,
    });
  }

  private async finishMission(
    ctx: AuthUserContext,
    m: AgentMission,
    index: number,
    status: 'ACHIEVED' | 'ESCALATED',
    summary: string,
    extractedData?: Record<string, string>,
    voice?: { id: string; status: string; reply?: { text: string; at: Date } },
  ) {
    if (!m.projectId) throw new ForbiddenException();
    const projectId = m.projectId;
    authorizeProjectAccess(ctx, projectId, 'write');
    const channel = (m.channelLadderJson as MissionChannel[])[index];
    const achieved = status === 'ACHIEVED';
    const title = achieved
      ? `Validar compromiso conseguido con ${m.targetName} (${m.entityTitle})`
      : voice ? `Revisar llamada por ${m.entityTitle} sin repetir el contacto`
      : `[Escalado sin respuesta] Intervenir con ${m.targetName} por ${m.entityTitle}`;
    const scope = { tenantId: m.tenantId, projectId };
    const outcome = m.simulated ? 'Simulación · ' + summary : summary;
    await this.prisma.$transaction(async tx => {
      await tx.agentMission.update({
        where: { id: m.id, status: { in: ['IN_PROGRESS', 'PROCESSING'] } },
        data: {
          status, simulated: m.simulated, currentStepIndex: index, currentChannel: channel,
          nextRetryAt: null, resolvedAt: new Date(), outcomeSummary: outcome, extractedDataJson: extractedData,
        },
      });
      if (voice) {
        await tx.missionAttempt.update({
          where: { id: voice.id, missionId: m.id, tenantId: m.tenantId, channel: 'CALL' },
          data: {
            status: voice.status, responseSummary: summary,
            ...(voice.reply && { transcriptJson: [
              { role: 'user', text: voice.reply.text, timestamp: voice.reply.at.toISOString() },
            ] }),
          },
        });
      }
      if (!achieved) {
        await tx.missionAttempt.create({ data: {
          tenantId: m.tenantId, missionId: m.id, stepIndex: index, channel: 'ESCALATE_INTERNAL',
          recipient: 'Jefe de Obra', outboundPayload: title, status: m.simulated ? 'SIMULATED' : 'TASK_CREATED',
          responseSummary: outcome,
        } });
      }
      if (m.simulated) return;
      await tx.actionItem.create({ data: {
        ...scope, title, ownerRole: 'Jefe de Obra', dueDate: addDaysIso(0), status: 'PENDING',
      } });
      await this.governance.appendAuditEntry(tx, {
        ...scope, actorUserId: ctx.userId, actorEmail: ctx.email, folioPrefix: achieved ? 'MIS' : 'ESC',
        action: achieved ? 'AGENT_MISSION_GOAL_ACHIEVED' : 'AGENT_MISSION_ESCALATED_INTERNAL',
        payload: { missionId: m.id, channel, summary, extractedData: extractedData || {} },
      });
    });
    this.realtimeEvents.emit({ ...scope, type: 'mission_updated', title: m.simulated ? 'Simulación de gestión' : title, detail: outcome });
    return { summary: outcome };
  }

  async advanceMission(ctx: AuthUserContext, missionId: string, rawBody: unknown) {
    const parsed = AdvanceMissionSchema.safeParse(rawBody);
    if (!parsed.success) throw validationError(parsed.error);
    await this.transition(ctx, missionId, parsed.data);
    return (await this.listMissions(ctx, { id: missionId }))[0];
  }

  private async transition(
    ctx: AuthUserContext,
    missionId: string,
    input: z.infer<typeof AdvanceMissionSchema>,
    expectedVersion?: Date,
    inbound?: { attemptId: string; capturedAt: Date; externalId?: string },
  ) {
    const m = await this.prisma.agentMission.findFirst({
      where: { id: missionId, tenantId: ctx.tenantId },
      include: {
        project: true, rule: true,
        attempts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
    });
    if (!m) throw new NotFoundException('Gestión no encontrada.');
    if (!m.projectId) throw new ForbiddenException();
    authorizeProjectAccess(ctx, m.projectId, 'write');
    if (m.lookaheadPlanId) assertManager(ctx, m.projectId);
    const { action } = input;
    if (m.rule?.continuous) throw new ConflictException('Gestiona este caso desde Seguimiento de obra.');
    if (m.status !== 'WAITING_REPLY') throw new BadRequestException('La gestión no espera una respuesta.');
    if (inbound) {
      const latest = m.attempts[0];
      if (m.simulated || m.currentChannel !== 'WHATSAPP' || latest?.id !== inbound.attemptId)
        throw new ConflictException('Cambió la consulta de WhatsApp.');
      // The inbox has retained this reply. Only a positive receipt can release it.
      if (latest.status === 'PENDING') return;
      if (!['WAITING_REPLY', 'REPLIED_INCOMPLETE'].includes(latest.status))
        throw new ConflictException('La consulta de WhatsApp ya no admite respuestas.');
      if (inbound.externalId && Array.isArray(latest.transcriptJson) &&
          latest.transcriptJson.some(entry => entry && typeof entry === 'object' && !Array.isArray(entry) &&
            entry.externalId === inbound.externalId)) return;
    }
    if (m.attempts[0]?.status === 'PENDING' && action !== 'CANCEL' && !inbound) {
      throw new ConflictException('Espera el acuse del proveedor antes de avanzar.');
    }
    if (action === 'SIMULATE_CONTACT_REPLY' && !inbound && !m.simulated) {
      throw new BadRequestException('No puedes simular una respuesta en un canal real.');
    }
    if (action !== 'CANCEL' && action !== 'SIMULATE_CONTACT_REPLY' && (m.rule?.respectWorkingHours || (m.lookaheadPlanId && !m.simulated)) &&
        !evaluateWorkingHoursWindow(new Date(), m.project?.workingHoursJson as WorkingHoursPolicy).withinWindow) {
      throw new BadRequestException('La obra está fuera de horario.');
    }

    // Claim exactly the state that was inspected. A second worker, webhook or
    // operator must not dispatch the same next step or duplicate its task.
    const claim = await this.prisma.agentMission.updateMany({
      where: {
        id: m.id, tenantId: ctx.tenantId, status: 'WAITING_REPLY',
        updatedAt: expectedVersion ?? m.updatedAt, currentStepIndex: m.currentStepIndex,
      },
      data: { status: 'PROCESSING', nextRetryAt: null },
    });
    if (!claim.count) throw new ConflictException('La gestión cambió. Actualiza e inténtalo otra vez.');
    try {
      if (action === 'CANCEL') return await this.stopMission(m.id, 'Cancelada manualmente.', 'CANCELLED');
      if (!await this.recipientStillActive(m) || m.project?.status !== 'ACTIVE' || !await this.missionSourceActive(m)) {
        return await this.stopMission(m.id, 'Cambió el destinatario, la obra o la regla.', 'CANCELLED');
      }
      const latest = m.attempts[0];
      const channel = m.currentChannel as MissionChannel;
      if (action === 'SIMULATE_CONTACT_REPLY') {
        let reply = input.replyText?.trim();
        if (!reply) {
          const args = { tenantId: m.tenantId, projectId: m.projectId };
          if (channel === 'CALL') {
            const dialogue = await this.roleSimulator.simulateVoiceDialogue({
              ...args, tenantName: ctx.tenantName, toPhone: m.targetPhone!, objective: m.objectivePrompt,
            });
            reply = dialogue.turns.filter(t => t.role === 'user').map(t => t.text).join(' ');
          } else if (channel === 'WHATSAPP') {
            reply = (await this.roleSimulator.simulateWhatsappReply({
              ...args, toPhone: m.targetPhone!, outboundMessage: latest.outboundPayload,
            })).replyText;
          } else {
            reply = (await this.roleSimulator.simulateEmailReply({
              ...args, toEmail: m.targetEmail!, subject: m.entityTitle, outboundBody: latest.outboundPayload,
            })).replyText;
          }
        }
        const outcome = await this.evaluateReply(m, channel, reply);
        const transcript = Array.isArray(latest.transcriptJson) ? latest.transcriptJson : [];
        await this.prisma.missionAttempt.update({
          where: { id: latest.id },
          data: {
            status: outcome.achieved ? 'REPLIED_ACHIEVED' : 'REPLIED_INCOMPLETE',
            responseSummary: outcome.summary,
            transcriptJson: [...transcript, {
              role: 'user', text: reply, timestamp: (inbound?.capturedAt ?? new Date()).toISOString(),
              ...(inbound?.externalId && { externalId: inbound.externalId }),
            }],
          },
        });
        if (outcome.achieved) {
          return await this.finishMission(ctx, m, m.currentStepIndex, 'ACHIEVED', outcome.summary, outcome.extractedData);
        }
        await this.prisma.agentMission.update({
          where: { id: m.id },
          data: { status: 'WAITING_REPLY', nextRetryAt: m.nextRetryAt },
        });
        return;
      }
      if (latest?.status === 'WAITING_REPLY') {
        await this.prisma.missionAttempt.update({
          where: { id: latest.id },
          data: { status: action === 'RETRY_CURRENT_CHANNEL' ? 'RETRIED' : 'NO_ANSWER' },
        });
      }
      if (action === 'NO_ANSWER_NEXT_CHANNEL') {
        const next = m.currentStepIndex + 1;
        const ladder = m.channelLadderJson as MissionChannel[];
        if (next >= ladder.length) return await this.stopMission(m.id, 'Sin respuesta. Se agotaron los canales.');
        await this.prisma.agentMission.update({
          where: { id: m.id },
          data: { currentStepIndex: next, currentChannel: ladder[next] },
        });
      }
      await this.executeMissionCurrentStep({ ctx, missionId, autoSimulateReply: false });
    } catch (error) {
      await this.prisma.agentMission.updateMany({
        where: { id: m.id, status: 'PROCESSING' },
        data: { status: 'FAILED', resolvedAt: new Date(), outcomeSummary: 'Error de procesamiento. Revisa los intentos.' },
      });
      throw error;
    }
  }

  async handleInboundWhatsappReply(params: {
    tenantId: string;
    projectId?: string | null;
    capturedAt?: Date;
    supplyStepId?: string;
    missionAttemptId?: string;
    externalId?: string;
    sharedInbox?: boolean;
    chatId: string;
    isGroup?: boolean;
    fromPhone: string;
    text: string;
  }): Promise<boolean> {
    const { tenantId, projectId, text, chatId } = params;
    const digits = normalizeDigits(params.fromPhone);
    if (params.isGroup || !digits || chatId !== digits + '@c.us' || !text.trim()) return false;
    const refs = text.toUpperCase().match(/#D[A-F0-9]{8}\b/g);
    if ((refs?.length ?? 0) > 1) return false;
    const capturedAt = params.capturedAt ?? new Date();
    const match = await openWhatsappQuestion(this.prisma, {
      tenantId, projectId: params.sharedInbox ? undefined : projectId ?? undefined,
      fromPhone: digits, capturedAt, reference: refs?.[0],
    });
    if (!match || match.kind === 'ambiguous' || (projectId && projectId !== match.projectId)) return false;
    if (params.supplyStepId && (match.kind !== 'supply' || match.id !== params.supplyStepId)) return false;
    if (params.missionAttemptId && (match.kind !== 'mission' || match.id !== params.missionAttemptId)) return false;
    if (match.kind === 'supply') {
      return await this.supply?.handleReply({
        ...params, projectId: match.projectId, capturedAt, supplyStepId: match.id,
      }) ?? false;
    }
    if (detectHseCritical(text)) return false;
    const ctx = await this.resolveSystemContext(tenantId, match.actorUserId);
    if (!ctx) return false;
    await this.transition(ctx, match.missionId, {
      action: 'SIMULATE_CONTACT_REPLY', replyText: text,
    }, match.updatedAt, { attemptId: match.id, capturedAt, externalId: params.externalId });
    return true;
  }

  private retryTimer?: NodeJS.Timeout;
  private polling = false;

  onModuleInit() {
    this.retryTimer = setInterval(() => {
      void this.processDueWork().catch(() => this.logger.warn('No se pudo consultar la cola de gestiones.'));
    }, hostedPilot() ? PILOT_POLL_MS : RETRY_INTERVAL_MS);
    this.retryTimer.unref();
  }

  onModuleDestroy() {
    if (this.retryTimer) clearInterval(this.retryTimer);
  }

  private async reconcileVoice(
    ctx: AuthUserContext, m: AgentMission,
    attempt: { id: string; createdAt: Date; status: string; stepIndex: number; channel: string; providerJobId: string | null },
    now: Date, hours: WorkingHoursPolicy,
  ) {
    if (!m.projectId || !m.targetPhone || m.simulated || m.actorUserId !== ctx.userId ||
        attempt.channel !== 'CALL' || attempt.stepIndex !== m.currentStepIndex ||
        !await this.recipientStillActive(m)) throw new ForbiddenException();
    const call = attempt.providerJobId ? await new VoiceHistory(this.prisma).find({
      id: attempt.providerJobId, tenantId: ctx.tenantId, projectId: m.projectId,
      requestedBy: ctx.userId, requestId: attempt.id, transportMode: 'real',
    }) : undefined;
    const result = attempt.providerJobId
      ? voiceResult(call, m.targetPhone, attempt.createdAt, now) : { kind: 'unknown' as const };
    const where = { id: m.id, tenantId: ctx.tenantId, status: 'WAITING_REPLY',
      currentStepIndex: m.currentStepIndex, updatedAt: m.updatedAt };
    if (result.kind === 'wait') {
      await this.prisma.agentMission.updateMany({ where, data: { nextRetryAt: new Date(+now + RETRY_INTERVAL_MS) } });
      return;
    }
    // Only a definitive no-answer may rejoin the normal channel ladder.
    // A separate poll rechecks working hours and contact permissions first.
    if (result.kind === 'no-answer' && !call?.trial) {
      await this.prisma.$transaction(async tx => {
        const claim = await tx.agentMission.updateMany({ where, data: { nextRetryAt: now } });
        if (claim.count) await tx.missionAttempt.update({
          where: { id: attempt.id, status: attempt.status, missionId: m.id, tenantId: m.tenantId },
          data: { status: 'NO_ANSWER', responseSummary: 'La llamada no obtuvo respuesta.' },
        });
      });
      return;
    }
    const claim = await this.prisma.agentMission.updateMany({
      where, data: { status: 'PROCESSING', nextRetryAt: null },
    });
    if (!claim.count) return;
    if (result.kind === 'reply') {
      const evaluation = await this.roleSimulator.evaluateMissionOutcome({
        objective: m.objectivePrompt, expectedFields: m.expectedFieldsJson as string[],
        channel: MISSION_CHANNEL_LABELS.CALL, contactName: m.targetName, interactionText: result.text,
        referenceDate: evaluateWorkingHoursWindow(result.at, hours).localDate,
      }).catch(() => null);
      return this.finishMission(ctx, m, m.currentStepIndex, evaluation?.achieved ? 'ACHIEVED' : 'ESCALATED',
        evaluation?.summary ?? 'No se pudo evaluar la conversación. Revisa la respuesta antes de actuar.',
        evaluation?.extractedData,
        { id: attempt.id, status: evaluation?.achieved ? 'REPLIED_ACHIEVED' : 'REPLIED_INCOMPLETE', reply: result });
    }
    const optOut = result.kind === 'opt-out';
    return this.finishMission(ctx, m, m.currentStepIndex, 'ESCALATED',
      optOut ? 'La persona pidió detener el contacto.' : 'No se pudo verificar el resultado de la llamada.',
      undefined, { id: attempt.id, status: optOut ? 'OPT_OUT' : 'UNKNOWN' });
  }

  private async reconcileWhatsapp(
    ctx: AuthUserContext, mission: AgentMission,
    attempt: { id: string; createdAt: Date; providerJobId: string | null },
    now: Date,
    immediate?: 'SENT' | 'FAILED',
  ) {
    const outcome = immediate ? { status: immediate } : attempt.providerJobId && this.whatsappService
      ? await this.whatsappService.getSendStatus(ctx, attempt.providerJobId).catch(() => null)
      : null;
    const delivered = outcome?.status === 'SENT';
    const rejected = outcome?.status === 'FAILED';
    const expired = !delivered && !rejected && now.getTime() - attempt.createdAt.getTime() >= 15 * 60_000;
    const summary = delivered ? 'Envío confirmado por WhatsApp.'
      : rejected ? 'WhatsApp no entregó el mensaje.'
        : 'Sin acuse de WhatsApp. Verifica el envío antes de reintentar.';
    // Only a definitive failure can advance to another channel. On a timeout
    // the provider might have delivered the message, so stop for manual review.
    const updated = await this.prisma.$transaction(async tx => {
      const claimed = await tx.agentMission.updateMany({
        where: { id: mission.id, tenantId: ctx.tenantId, status: 'WAITING_REPLY', updatedAt: mission.updatedAt,
          currentChannel: 'WHATSAPP', attempts: { some: { id: attempt.id, status: 'PENDING' } } },
        data: expired
          ? { status: 'FAILED', nextRetryAt: null, resolvedAt: now, outcomeSummary: summary }
          : immediate && rejected ? { status: 'PROCESSING', nextRetryAt: null }
          : { nextRetryAt: new Date(now.getTime() + (delivered ? mission.slaMinutes * 60_000
            : rejected ? 0 : RETRY_INTERVAL_MS)) },
      });
      if (claimed.count && (delivered || rejected || expired)) {
        return tx.missionAttempt.update({
          where: { id: attempt.id, status: 'PENDING' },
          data: { status: delivered ? 'WAITING_REPLY' : rejected ? 'FAILED' : 'UNKNOWN', responseSummary: summary },
          select: { updatedAt: true },
        });
      }
    });
    if (!updated) return;
    if (delivered && mission.projectId && mission.targetPhone && typeof this.prisma.siteEvent?.findMany === 'function') {
      await this.releaseWhatsappReply(ctx.tenantId, mission.projectId, mission.targetPhone, attempt, updated.updatedAt)
        .catch(() => this.logger.warn('Revisa la respuesta de WhatsApp vinculada al acuse.'));
    }
    return summary;
  }

  private async releaseWhatsappReply(
    tenantId: string, projectId: string, phone: string, attempt: { id: string; createdAt: Date }, acknowledged: Date,
  ) {
    const fromPhone = normalizeDigits(phone);
    const chatId = fromPhone + '@c.us';
    // Only a direct text already tagged by the inbox with this attempt can
    // qualify. Multiple replies can be contradictory and require review.
    const replies = await this.prisma.siteEvent.findMany({
      where: {
        tenantId, projectId, channel: 'WHATSAPP_DM', senderRef: chatId, isHseCritical: false,
        externalId: { not: null }, createdAt: { gte: attempt.createdAt, lte: acknowledged },
        extractedJson: { path: ['missionAttemptId'], equals: attempt.id },
      },
      select: { externalId: true, capturedAt: true, rawText: true },
      take: 2,
    });
    if (replies.length !== 1 || !replies[0].externalId) return;
    await this.handleInboundWhatsappReply({
      tenantId, projectId, fromPhone, chatId, sharedInbox: true, missionAttemptId: attempt.id,
      text: replies[0].rawText, capturedAt: replies[0].capturedAt, externalId: replies[0].externalId,
    });
  }

  // PostgreSQL is the durable queue. Claim rows before any external effects;
  // uncertain interrupted sends require manual review rather than a duplicate.
  async processDueWork() {
    if (this.polling) return;
    this.polling = true;
    try {
      const now = new Date();
      await this.supply?.scanDueSupply(now).catch(()=>this.logger.warn("Error en seguimiento de abastecimiento."));
      if (process.env.SUPPLY_PILOT === 'true') return;
      const cutoff = new Date(now.getTime() - 15 * 60_000);
      await this.prisma.agentMission.updateMany({
        where: { status: { in: ['PROCESSING', 'IN_PROGRESS'] }, updatedAt: { lt: cutoff } },
        data: { status: 'FAILED', nextRetryAt: null, resolvedAt: now, outcomeSummary: 'Intento interrumpido. Revisa el proveedor.' },
      });
      await this.prisma.automationRun.updateMany({
        where: { status: 'PROCESSING', nextRetryAt: { lt: cutoff } },
        data: { status: 'FAILED', nextRetryAt: null, summary: 'Ejecución interrumpida. Revisa los efectos.' },
      });
      const retryAt = new Date(now.getTime() + RETRY_INTERVAL_MS);
      const queued = await this.prisma.automationRun.findMany({
        where: { mode: 'LIVE', status: 'DEFERRED_HOURS', nextRetryAt: { lte: now } },
        orderBy: { nextRetryAt: 'asc' }, take: 25, include: { rule: true, project: true },
      });
      for (const run of queued) {
        const where = { id: run.id, status: 'DEFERRED_HOURS', nextRetryAt: run.nextRetryAt };
        if (run.project && !evaluateWorkingHoursWindow(now, run.project.workingHoursJson as WorkingHoursPolicy).withinWindow) {
          await this.prisma.automationRun.updateMany({ where, data: { nextRetryAt: retryAt } });
          continue;
        }
        const claimed = await this.prisma.automationRun.updateMany({
          where, data: { status: 'PROCESSING', nextRetryAt: now },
        });
        if (!claimed.count) continue;
        try {
          const ctx = run.actorUserId && await this.resolveSystemContext(run.tenantId, run.actorUserId);
          const ids = z.array(z.string()).min(1).safeParse(run.deferredEntityIds);
          if (!ctx || !run.rule.enabled || !run.projectId || !ids.success) throw new ForbiddenException();
          await this.executeRuleInternal({
            ctx, rule: this.mapRuleRow(run.rule), projectId: run.projectId, dryRun: false,
            triggerSource: run.triggerSource === 'EVENT' ? 'EVENT' : 'MANUAL',
            scopedEntityIds: ids.data, deferredRunId: run.id, autoSimulateReply: false, ignoreWorkingHours: false,
          });
        } catch {
          await this.prisma.automationRun.updateMany({
            where: { id: run.id, status: 'PROCESSING' },
            data: { status: 'FAILED', nextRetryAt: null, summary: 'La ejecución diferida no pudo completarse.' },
          });
        }
      }
      // Recover a committed activation that was interrupted before its first queue claim.
      const ready = await this.prisma.agentMission.findMany({
        where: { status: 'LOOKAHEAD_READY', nextRetryAt: { lte: now } }, take: 25, orderBy: { nextRetryAt: 'asc' },
      });
      for (const mission of ready) {
        if (mission.status !== 'LOOKAHEAD_READY') continue;
        try {
          const actor = mission.actorUserId && await this.resolveSystemContext(mission.tenantId, mission.actorUserId);
          if (!actor || !mission.projectId) throw new ForbiddenException();
          authorizeProjectAccess(actor, mission.projectId, 'write');
          assertManager(actor, mission.projectId);
          await this.startLookaheadMission(actor, mission.id);
        } catch {
          await this.prisma.agentMission.updateMany({ where: { id: mission.id, status: 'LOOKAHEAD_READY' },
            data: { status: 'CANCELLED', nextRetryAt: null, resolvedAt: now, outcomeSummary: 'Revisa la activación de Lookahead.' } });
        }
      }
      const pending = await this.prisma.agentMission.findMany({
        where: { status: 'WAITING_REPLY', nextRetryAt: { lte: now } },
        orderBy: { nextRetryAt: 'asc' }, take: 25,
        include: {
          project: true, rule: true,
          attempts: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
        },
      });
      for (const m of pending) {
        if (m.rule?.continuous) continue;
        const where = { id: m.id, status: 'WAITING_REPLY', updatedAt: m.updatedAt };
        try {
          if (!m.actorUserId || !m.projectId || m.project?.status !== 'ACTIVE' || !await this.missionSourceActive(m)) {
            throw new ForbiddenException();
          }
          const ctx = await this.resolveSystemContext(m.tenantId, m.actorUserId);
          if (!ctx) throw new ForbiddenException();
          authorizeProjectAccess(ctx, m.projectId, 'write');
          if (m.lookaheadPlanId) assertManager(ctx, m.projectId);
          if (!m.simulated && m.currentChannel === 'CALL') {
            const latest = m.attempts[0];
            if (!latest || latest.channel !== 'CALL' || latest.stepIndex !== m.currentStepIndex) {
              throw new ForbiddenException();
            }
            if (latest.status !== 'NO_ANSWER') {
              await this.reconcileVoice(ctx, m, latest, now, m.project.workingHoursJson as WorkingHoursPolicy);
              continue;
            }
          }
          if (m.attempts[0]?.status === 'PENDING') {
            await this.reconcileWhatsapp(ctx, m, m.attempts[0], now);
            continue;
          }
          if ((m.rule?.respectWorkingHours || (m.lookaheadPlanId && !m.simulated)) &&
              !evaluateWorkingHoursWindow(now, m.project.workingHoursJson as WorkingHoursPolicy).withinWindow) {
            await this.prisma.agentMission.updateMany({ where, data: { nextRetryAt: retryAt } });
            continue;
          }
          await this.transition(ctx, m.id, { action: 'NO_ANSWER_NEXT_CHANNEL' }, m.updatedAt);
        } catch {
          await this.prisma.agentMission.updateMany({
            where, data: { status: 'CANCELLED', resolvedAt: now, nextRetryAt: null, outcomeSummary: 'No se pudo autorizar el reintento.' },
          });
        }
      }
    } finally {
      this.polling = false;
    }
  }
}
