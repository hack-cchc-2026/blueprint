import { AutomationsService } from '../automations/automations.service';
import { assertManager } from '../automations/supply-policy';
import { pilot } from '../automations/supply-pilot';
import { evaluateWorkingHoursWindow, type WorkingHoursPolicy } from '@destraba/shared';
import { addDaysIso, calendar, fromHistory, prepareAutomations, validated, editAutomation,
  createAutomation, completion, controlSummary, type TaskAutomation, type PlanOptions } from './lookahead-control';
export { computeIsoWeekNumber } from './lookahead-control';
import * as fs from 'fs';
import * as path from 'path';
import {
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@destraba/database';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import { readRows, parseWeeklyPlan } from './weekly-import';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { GovernanceService } from '../governance/governance.service';
import { assertHseClear, auditHseDenial, blocksTarget, hseBlocks, lockHse, requireHseSigner } from '../governance/hse-gates';
import { ErpService } from '../integrations/erp/erp.service';
import { VoiceService } from '../voice/voice.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import type { AuthUserContext } from '../common/tenant-context';

export type ConstraintCategory =
  | 'MATERIALES'
  | 'MANO_DE_OBRA'
  | 'SEGURIDAD'
  | 'TERRENO'
  | 'ARQUITECTURA';

export type ExecutionMode = 'POR_LA_CASA' | 'SUBCONTRATISTA';

export type ConstraintOrigin = 'TEMPLATE' | 'AI_SUGGESTED' | 'MANUAL' | 'LEARNED';

export type ConstraintApprovalStatus = 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';

export type ConstraintReleaseStatus =
  | 'PENDIENTE'
  | 'EN_GESTION'
  | 'BLOQUEADA'
  | 'LIBERADA';

export type UnblockActionType =
  | 'VERIFY_ERP'
  | 'CALL_SUPPLIER'
  | 'WHATSAPP_SUBCONTRACTOR'
  | 'CALL_SUBCONTRACTOR'
  | 'CALL_FIELD_CHIEF'
  | 'WHATSAPP_FIELD_CHIEF'
  | 'MARK_RELEASED';

export interface ErpCheckSnapshot {
  matched: boolean;
  sku?: string;
  resourceName?: string;
  budgetSpec?: string;
  requiredQty?: number;
  unit?: string;
  onHandQty?: number;
  availableQty?: number;
  shortageQty?: number;
  poNumber?: string;
  supplierName?: string;
  poRemainingQty?: number;
  budgetAccountLabel?: string;
  budgetRemainingClp?: number;
  summary: string;
}

export interface ConstraintAutomationLog {
  id: string;
  action: UnblockActionType;
  channel: 'ERP' | 'WHATSAPP' | 'CALL' | 'MANUAL';
  targetName: string;
  targetPhone?: string;
  status: 'OK' | 'FALLBACK' | 'ERROR';
  detail: string;
  replyText?: string;
  timestamp: string;
}

export interface LookaheadConstraintItem {
  id: string;
  category: ConstraintCategory;
  title: string;
  detail: string;
  origin: ConstraintOrigin;
  approvalStatus: ConstraintApprovalStatus;
  releaseStatus: ConstraintReleaseStatus;
  learnedIntoTemplate?: boolean;
  materialQuery?: string;
  requiredQty?: number;
  unit?: string;
  recommendedAction: UnblockActionType;
  erp?: ErpCheckSnapshot;
  automationLogs: ConstraintAutomationLog[];
  updatedAt: string;
}

export interface LookaheadTask {
  automations?: TaskAutomation[];
  completionStatus?: 'PENDING' | 'COMPLETED' | 'DELAYED';
  delayReason?: string;
  shiftDays?: number;
  owner?: string;
  id: string;
  wbsCode: string;
  ganttRef?: string;
  weekNumber: number;
  name: string;
  zone: string;
  plannedStart: string;
  plannedEnd: string;
  executionMode: ExecutionMode;
  subcontractorName?: string;
  subcontractorPhone?: string;
  templateKey?: string;
  templateMatched: boolean;
  constraints: LookaheadConstraintItem[];
}

export interface ErpProjectSummary {
  connected: boolean;
  systemName: string;
  lastSyncedAt: string;
  materialsBudgetClp: number;
  materialsAvailableClp: number;
  subcontractsBudgetClp: number;
  skuCount: number;
  openPoCount: number;
}

export interface LookaheadPlanRecord {
  status?: string;
  startWeekNumber?: number;
  endWeekNumber?: number;
  startDate?: string;
  endDate?: string;
  buildingId?: string;
  buildingName?: string;
  buildingCode?: string;
  version?: number;
  updatedBy?: string;
  updatedAt?: string;
  id: string;
  tenantId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  title: string;
  sourceFilename: string;
  horizonWeeks: number;
  uploadedBy: string;
  uploadedAt: string;
  erpSummary: ErpProjectSummary;
  tasks: LookaheadTask[];
}

export interface ChecklistTemplateItem {
  id: string;
  category: ConstraintCategory;
  title: string;
  detail: string;
  materialQuery?: string;
  defaultQty?: number;
  unit?: string;
  recommendedAction: UnblockActionType;
  learned?: boolean;
  createdAt: string;
}

export interface ChecklistTemplate {
  key: string;
  name: string;
  keywords: string[];
  defaultExecutionMode: ExecutionMode;
  items: ChecklistTemplateItem[];
  learnedCount: number;
}

interface PersistedLookaheadStore {
  plans: LookaheadPlanRecord[];
  templatesByTenant: Record<string, ChecklistTemplate[]>;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeColKey(k: string): string {
  return normalizeText(k)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function defaultTemplates(): ChecklistTemplate[] {
  const now = new Date().toISOString();
  return [
    {
      key: 'ceramica_bano',
      name: 'Instalación de cerámica en baño',
      keywords: ['ceramica', 'porcelanato', 'revestimiento', 'enchape'],
      defaultExecutionMode: 'SUBCONTRATISTA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_cer_1',
          category: 'MATERIALES',
          title: 'Cerámica / Porcelanato según presupuesto',
          detail: 'Verificar modelo, lote/tono y m² presupuestados disponibles en bodega.',
          materialQuery: 'porcelanato',
          defaultQty: 28,
          unit: 'm2',
          recommendedAction: 'VERIFY_ERP',
          createdAt: now,
        },
        {
          id: 'tpl_cer_2',
          category: 'MATERIALES',
          title: 'Adhesivo / Pegamento cerámico',
          detail: 'Confirmar stock en bodega de sacos de adhesivo según rendimiento presupuestado.',
          materialQuery: 'adhesivo',
          defaultQty: 12,
          unit: 'saco',
          recommendedAction: 'CALL_SUPPLIER',
          createdAt: now,
        },
        {
          id: 'tpl_cer_3',
          category: 'MATERIALES',
          title: 'Fragüe y separadores plásticos (crucetas)',
          detail: 'Verificar disponibilidad de fragüe del color especificado y separadores de 2 mm.',
          materialQuery: 'frague',
          defaultQty: 6,
          unit: 'kg',
          recommendedAction: 'CALL_SUPPLIER',
          createdAt: now,
        },
        {
          id: 'tpl_cer_4',
          category: 'MANO_DE_OBRA',
          title: 'Maestro ceramista confirmado para el lunes',
          detail: 'Confirmar asistencia de cuadrilla, herramientas de corte y compromiso de inicio.',
          recommendedAction: 'WHATSAPP_SUBCONTRACTOR',
          createdAt: now,
        },
        {
          id: 'tpl_cer_5',
          category: 'SEGURIDAD',
          title: 'Charla de inducción y capacitación uso de esmeril angular',
          detail: 'Validar registro firmado de inducción HSE y EPP (careta, guantes, protección auditiva).',
          recommendedAction: 'CALL_FIELD_CHIEF',
          createdAt: now,
        },
        {
          id: 'tpl_cer_6',
          category: 'TERRENO',
          title: 'Iluminación provisoria y punto de agua/electricidad',
          detail: 'Confirmar foco LED provisorio, tablero eléctrico y agua disponible en el baño.',
          recommendedAction: 'WHATSAPP_FIELD_CHIEF',
          createdAt: now,
        },
      ],
    },
    {
      key: 'wc_vanitorio',
      name: 'Instalación de WC y mueble vanitorio',
      keywords: ['wc', 'vanitorio', 'sanitario', 'inodoro', 'lavamanos'],
      defaultExecutionMode: 'SUBCONTRATISTA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_wc_1',
          category: 'MATERIALES',
          title: 'Kit Artefactos Sanitarios (WC + Lavamanos)',
          detail: 'Confirmar disponibilidad en bodega y revisión visual sin fisuras.',
          materialQuery: 'sanitario',
          defaultQty: 6,
          unit: 'unidad',
          recommendedAction: 'CALL_SUPPLIER',
          createdAt: now,
        },
        {
          id: 'tpl_wc_2',
          category: 'MATERIALES',
          title: 'Mueble vanitorio, sello de cera y flexibles',
          detail: 'Validar vanitorios completos con fijaciones, pernos anclaje y silicona antihongos.',
          materialQuery: 'vanitorio',
          defaultQty: 6,
          unit: 'unidad',
          recommendedAction: 'VERIFY_ERP',
          createdAt: now,
        },
        {
          id: 'tpl_wc_3',
          category: 'MANO_DE_OBRA',
          title: 'Maestro gasfiter / instalador sanitario comprometido',
          detail: 'Confirmar cuadrilla sanitaria asignada para iniciar lunes a las 08:00.',
          recommendedAction: 'WHATSAPP_SUBCONTRACTOR',
          createdAt: now,
        },
        {
          id: 'tpl_wc_4',
          category: 'TERRENO',
          title: 'Cerámica de piso y muro terminada y fraguada (Semana 1)',
          detail: 'Verificar liberación de cancha previa y puntos de descarga despejados.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          createdAt: now,
        },
      ],
    },
    {
      key: 'griferia_espejo',
      name: 'Instalación de grifería, sifón y espejo',
      keywords: ['griferia', 'sifon', 'espejo', 'accesorio', 'llave'],
      defaultExecutionMode: 'POR_LA_CASA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_gri_1',
          category: 'MATERIALES',
          title: 'Grifería monomando, sifón y espejo',
          detail: 'Verificar kit completo en bodega según especificación de terminaciones.',
          materialQuery: 'griferia',
          defaultQty: 6,
          unit: 'kit',
          recommendedAction: 'VERIFY_ERP',
          createdAt: now,
        },
        {
          id: 'tpl_gri_2',
          category: 'MANO_DE_OBRA',
          title: 'Maestro de terminaciones (Por la casa) asignado',
          detail: 'Confirmar disponibilidad de maestro propio con Jefe de Terreno.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          createdAt: now,
        },
        {
          id: 'tpl_gri_3',
          category: 'TERRENO',
          title: 'WC y vanitorio instalados + presión de red verificada',
          detail: 'Asegurar prueba de presión de agua fría/caliente antes de instalar grifería.',
          recommendedAction: 'WHATSAPP_FIELD_CHIEF',
          createdAt: now,
        },
      ],
    },
    {
      key: 'enfierradura_hormigon',
      name: 'Obra gruesa: Enfierradura / Hormigón',
      keywords: ['fierro', 'enfierradura', 'hormigon', 'losa', 'muro', 'moldaje'],
      defaultExecutionMode: 'POR_LA_CASA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_og_1',
          category: 'MATERIALES',
          title: 'Acero A630S / Hormigón H30 según presupuesto',
          detail: 'Cruzar cubicación requerida con stock en bodega y OC vigente en ERP.',
          materialQuery: 'acero',
          defaultQty: 3000,
          unit: 'kg',
          recommendedAction: 'CALL_SUPPLIER',
          createdAt: now,
        },
        {
          id: 'tpl_og_2',
          category: 'SEGURIDAD',
          title: 'Permiso de trabajo en altura y recepción ITO',
          detail: 'Verificar barandas perimetrales, arnés y aviso previo a ITO.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          createdAt: now,
        },
      ],
    },
  ];
}

function fallbackAiSuggestionsForTask(
  taskName: string,
  executionMode: ExecutionMode,
  existingTitles: string[],
): Array<{
  category: ConstraintCategory;
  title: string;
  detail: string;
  recommendedAction: UnblockActionType;
}> {
  const norm = normalizeText(taskName);
  const existingNorm = existingTitles.map(normalizeText);
  const candidates: Array<{
    category: ConstraintCategory;
    title: string;
    detail: string;
    recommendedAction: UnblockActionType;
  }> = [];

  if (norm.includes('ceram') || norm.includes('porcelan')) {
    candidates.push(
      {
        category: 'ARQUITECTURA',
        title: 'Definir "partida" de cerámica y color de fragüe con arquitecto',
        detail:
          'Confirmar eje de inicio de palmetas y tono de fragüe aprobado para evitar rehacer el lunes.',
        recommendedAction: 'CALL_FIELD_CHIEF',
      },
      {
        category: 'TERRENO',
        title: 'Verificar plomo, impermeabilización y limpieza de tabiques',
        detail:
          'Asegurar que la impermeabilización en zona húmeda esté seca y recibida antes de pegar cerámica.',
        recommendedAction: 'WHATSAPP_FIELD_CHIEF',
      },
    );
  } else if (norm.includes('wc') || norm.includes('vanitorio') || norm.includes('sanitar')) {
    candidates.push(
      {
        category: 'ARQUITECTURA',
        title: 'Validar altura de montaje de vanitorio y descarga en plano sanitario',
        detail:
          'Confirmar cotas de eje WC y altura de mueble vanitorio con arquitectura/ITO.',
        recommendedAction: 'CALL_FIELD_CHIEF',
      },
      {
        category: 'SEGURIDAD',
        title: 'Protocolo de prueba de estanqueidad y protección de cerámica instalada',
        detail:
          'Proteger porcelanato recién instalado con cartón corrugado antes de ingresar artefactos.',
        recommendedAction: 'WHATSAPP_FIELD_CHIEF',
      },
    );
  } else if (norm.includes('grifer') || norm.includes('sifon') || norm.includes('espejo')) {
    candidates.push(
      {
        category: 'ARQUITECTURA',
        title: 'Confirmar ubicación y altura de espejo y accesorios con arquitectura',
        detail:
          'Validar plantilla de perforaciones para no dañar cañerías embutidas en muro.',
        recommendedAction: 'CALL_FIELD_CHIEF',
      },
      {
        category: 'TERRENO',
        title: 'Protocolo de entrega limpia y verificación de filtraciones en sifón',
        detail:
          'Asegurar llave de paso operativa y prueba de descarga continua sin goteos.',
        recommendedAction: 'WHATSAPP_FIELD_CHIEF',
      },
    );
  } else {
    candidates.push(
      {
        category: 'SEGURIDAD',
        title: 'Charla de 5 minutos y AST específica de la partida',
        detail:
          'Verificar análisis seguro de trabajo firmado y EPP específico antes del inicio.',
        recommendedAction: 'CALL_FIELD_CHIEF',
      },
      {
        category: 'MANO_DE_OBRA',
        title:
          executionMode === 'SUBCONTRATISTA'
            ? 'Confirmar dotación y herramientas del subcontratista'
            : 'Confirmar asignación de cuadrilla propia con Jefe de Terreno',
        detail:
          'Asegurar disponibilidad completa de personal y herramientas menores antes del viernes.',
        recommendedAction:
          executionMode === 'SUBCONTRATISTA'
            ? 'WHATSAPP_SUBCONTRACTOR'
            : 'CALL_FIELD_CHIEF',
      },
    );
  }

  return candidates.filter(
    (c) => !existingNorm.some((e) => e.includes(normalizeText(c.title).slice(0, 18))),
  );
}

@Injectable()
export class LookaheadService {
  private readonly storagePath: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiService: AiService,
    private readonly governance: GovernanceService,
    private readonly voiceService: VoiceService,
    private readonly whatsappService: WhatsappService,
    @Optional() private readonly erpService?: ErpService,
    @Optional() private readonly automations?: AutomationsService,
  ) {
    this.storagePath =
      process.env.LOOKAHEAD_LOG_PATH ||
      path.join(
        path.dirname(
          process.env.VOICE_LOG_PATH ||
            path.join(process.cwd(), 'data', 'voice-calls-log.json'),
        ),
        'lookahead-plans.json',
      );
  }

  // Import the old volume once. A restored file must never overwrite a newer database record.
  async onModuleInit() {
    if (!fs.existsSync(this.storagePath)) return;
    const old = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8')) as PersistedLookaheadStore;
    for (const plan of old.plans) {
      const { tenantId, projectId } = plan;
      if (!await this.prisma.project.findFirst({ where: { tenantId, id: projectId } })) continue;
      await this.prisma.lookaheadState.createMany({ skipDuplicates: true,
        data: [{ tenantId, projectId, buildingId: plan.buildingId, planId: plan.id, payload: this.json(plan) }] });
    }
    for (const [tenantId, templates] of Object.entries(old.templatesByTenant ?? {})) {
      if (!await this.prisma.tenant.findUnique({ where: { id: tenantId } })) continue;
      await this.prisma.lookaheadLibrary.createMany({ skipDuplicates: true,
        data: [{ tenantId, payload: this.json(templates) }] });
    }
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value));
  }

  private async library(tenantId: string) {
    const row = await this.prisma.lookaheadLibrary.findUnique({ where: { tenantId } });
    return { version: row?.version ?? 0, templates: row ? row.payload as unknown as ChecklistTemplate[] : defaultTemplates() };
  }

  async listTemplates(ctx: AuthUserContext) {
    return (await this.library(ctx.tenantId)).templates;
  }

  async listPlans(ctx: AuthUserContext, projectId?: string, buildingId?: string) {
    if (projectId) authorizeProjectAccess(ctx, projectId, 'read');
    return this.prisma.$transaction(async tx => {
      if (buildingId) {
        if (!projectId) throw new BadRequestException('Selecciona una obra para consultar el edificio.');
        const rows = await tx.lookaheadPlan.findMany({
          where: { tenantId: ctx.tenantId, projectId, buildingId, project: { status: 'ACTIVE' } },
          include: { project: { select: { name: true, code: true } } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        const current = await tx.lookaheadState.findFirst({ where: { tenantId: ctx.tenantId, projectId, buildingId } });
        const history = rows.filter(r => r.id !== current?.planId).map(fromHistory);
        if (current) history.unshift({ ...(current.payload as unknown as LookaheadPlanRecord), version: current.version });
        return this.addHseBlocks(tx, ctx.tenantId, history);
      }
      const rows = await tx.lookaheadState.findMany({ where: {
        tenantId: ctx.tenantId, project: { status: 'ACTIVE' },
        projectId: projectId || (ctx.tenantRole === 'MEMBER' ? { in: ctx.projectRoles.map(r => r.projectId) } : undefined),
      } });
      const plans = rows.map(row => ({
        ...(row.payload as unknown as LookaheadPlanRecord), version: row.version,
      })).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
      return this.addHseBlocks(tx, ctx.tenantId, plans);
    }, { isolationLevel: 'RepeatableRead' });
  }

  // Compute the same live status for GET and mutation responses. Never write
  // these derived folios to the JSON snapshot of a plan.
  private async addHseBlocks(tx: Prisma.TransactionClient, tenantId: string, plans: LookaheadPlanRecord[]) {
    const scope = { tenantId, projectId: { in: plans.map(p => p.projectId) } };
    const alerts = await tx.hseAlert.findMany({
      where: { ...scope, status: { not: 'RESOLVED' },
        OR: [{ constraintId: { not: null } }, { lookaheadConstraintId: { not: null } }] },
      select: { projectId: true, constraintId: true, lookaheadConstraintId: true, folio: true, status: true },
    });
    const ids = alerts.flatMap(a => a.constraintId ? [a.constraintId] : []);
    const constraints = ids.length ? await tx.planningConstraint.findMany({
      where: { ...scope, id: { in: ids } }, select: { projectId: true, id: true, wbsCode: true },
    }) : [];
    return plans.map(plan => {
      const blocks = hseBlocks(constraints.filter(c => c.projectId === plan.projectId),
        alerts.filter(a => a.projectId === plan.projectId), plan);
      return { ...plan, hseBlocks: blocks.map(b => b.folio), tasks: plan.tasks.map(task => ({
        ...task, hseBlocks: blocks.filter(b => blocksTarget(b, { wbsCode: task.ganttRef || task.wbsCode })).map(b => b.folio),
      })) };
    });
  }

  // Store the revision alongside the project snapshot used by the safety gates.
  // Older building plans keep their own ID. Editing one never replaces a later publication.
  private async history(tx: Prisma.TransactionClient, plan: LookaheadPlanRecord, previous?: string) {
    const { id, tenantId, projectId, buildingId, buildingName, title, sourceFilename, uploadedBy, horizonWeeks } = plan;
    const dates = calendar(plan.tasks.map(t => t.weekNumber), plan.tasks.map(t => t.plannedStart), plan.startDate);
    const data = {
      ...dates, startWeekNumber: plan.startWeekNumber ?? dates.startWeekNumber,
      endWeekNumber: plan.endWeekNumber ?? dates.endWeekNumber, endDate: plan.endDate ?? dates.endDate,
      buildingId, buildingName, title, sourceFilename, uploadedBy, horizonWeeks,
      status: plan.status ?? 'DRAFT', tasksJson: this.json(plan.tasks), erpSummaryJson: this.json(plan.erpSummary),
    };
    if (previous) {
      const changed = await tx.lookaheadPlan.updateMany({
        where: { id, tenantId, projectId, updatedAt: new Date(previous) }, data,
      });
      if (!changed.count) throw new ConflictException('La revisión del edificio cambió. Vuelve a cargarla.');
      return;
    }
    await tx.lookaheadPlan.upsert({
      where: { tenantId_id: { tenantId, id } }, create: { id, tenantId, projectId, ...data }, update: data,
    });
  }

  private async save(ctx: AuthUserContext, plan: LookaheadPlanRecord, action: string,
    library?: { templates: ChecklistTemplate[]; version: number },
    release?: { lookaheadConstraintId?: string; wbsCode: string; safety: boolean }) {
    const { projectId, tenantId } = plan;
    authorizeProjectAccess(ctx, projectId, 'write');
    const version = plan.version ?? 0;
    const historical = !version && action !== 'LOOKAHEAD_PLAN_CREATED' && action !== 'LOOKAHEAD_PLAN_UPLOADED';
    const previous = plan.updatedAt;
    if (!historical) plan.version = version + 1;
    prepareAutomations(plan.tasks);
    plan.updatedBy = ctx.fullName;
    plan.updatedAt = new Date().toISOString();
    const stale = () => new ConflictException('El plan cambió. Actualiza la vista antes de continuar.');
    await this.prisma.$transaction(async tx => {
      if (release || action === 'LOOKAHEAD_PLAN_CREATED' || action === 'LOOKAHEAD_PLAN_UPLOADED') {
        await assertHseClear(tx, ctx, projectId, action, release ?? {});
        if (release?.safety) await requireHseSigner(tx, ctx, projectId, action, release);
      } else {
        // Always acquire locks in the same order as linked HSE publication.
        await lockHse(tx, projectId);
      }
      const buildingId = plan.buildingId ?? null;
      const data = { tenantId, projectId, buildingId, planId: plan.id, version: plan.version, payload: this.json(plan) };
      if (historical) {
        if (!previous) throw stale();
        await this.history(tx, plan, previous);
      } else if (!version) await tx.lookaheadState.create({ data });
      else if (!(await tx.lookaheadState.updateMany({ where: { tenantId, projectId, buildingId, version }, data })).count) throw stale();
      if (!historical) await this.history(tx, plan);
      if (library) {
        const payload = this.json(library.templates);
        if (!library.version) await tx.lookaheadLibrary.create({ data: { tenantId, payload } });
        else if (!(await tx.lookaheadLibrary.updateMany({ where: { tenantId, version: library.version },
          data: { payload, version: { increment: 1 } } })).count) throw stale();
      }
      await this.governance.appendAuditEntry(tx, { tenantId, projectId, action, actorUserId: ctx.userId,
        actorEmail: ctx.email, payload: { planId: plan.id, buildingId, version: plan.version, tasks: plan.tasks.length, ...release } });
      Object.assign(plan, (await this.addHseBlocks(tx, tenantId, [plan]))[0]);
    }).catch(error => {
      if (error.code === 'P2002') throw stale();
      return auditHseDenial(error, this.prisma, this.governance);
    });
    return plan;
  }

  private async getErpContext(ctx: AuthUserContext, projectId: string) {
    authorizeProjectAccess(ctx, projectId, 'write');
    const tenantId = ctx.tenantId;
    const [project, prismaResources, budgetAccounts, contacts, users] = await Promise.all([
      this.prisma.project.findFirst({
        where: { id: projectId, tenantId, status: 'ACTIVE' },
        include: { lookaheadStates: { select: { version: true, buildingId: true } }, buildings: { where: { status: 'ACTIVE' }, select: { id: true, name: true, code: true } } },
      }),
      this.prisma.resourceItem.findMany({
        where: { tenantId, projectId },
        include: {
          stocks: true,
          purchaseOrders: { orderBy: { createdAt: 'desc' } },
        },
      }),
      this.prisma.budgetAccount.findMany({
        where: { tenantId, projectId },
      }),
      this.prisma.externalContact.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [{ projectId }, { projectId: null }],
        },
      }),
      this.prisma.user.findMany({
        where: { tenantId, isActive: true },
        include: {
          projectRoles: { where: { projectId } },
        },
      }),
    ]);

    if (!project) {
      throw new NotFoundException('Obra no encontrada en tu constructora.');
    }

    // Merge live Defontana ERP mock data when enabled for this project
    let liveErpConnected = false;
    let liveErpName: string | null = null;
    type MergedResource = {
      sku: string;
      name: string;
      unit: string;
      stocks: Array<{ onHandQty: number; availableQty: number }>;
      purchaseOrders: Array<{
        poNumber: string;
        supplierName: string;
        remainingQty: number;
        status: string;
      }>;
    };

    const mergedBySku = new Map<string, MergedResource>();
    for (const r of prismaResources) {
      mergedBySku.set(r.sku, {
        sku: r.sku,
        name: r.name,
        unit: r.unit,
        stocks: r.stocks.map((s) => ({ onHandQty: s.onHandQty, availableQty: s.availableQty })),
        purchaseOrders: r.purchaseOrders.map((po) => ({
          poNumber: po.poNumber,
          supplierName: po.supplierName,
          remainingQty: po.remainingQty,
          status: po.status,
        })),
      });
    }

    if (this.erpService) {
      const snap = await this.erpService.projectSnapshot(ctx, project);
      if (snap) {
        mergedBySku.clear();
        liveErpConnected = true;
        liveErpName = snap.source;
        for (const item of snap.items) {
          const itemOrders = snap.orders
            .filter((o) => o.sku === item.sku)
            .map((o) => ({
              poNumber: o.poNumber,
              supplierName: o.supplierName,
              remainingQty: o.remainingQty,
              status: o.remainingQty > 0 ? 'OPEN' : 'CLOSED',
            }));
          mergedBySku.set(item.sku, {
            sku: item.sku,
            name: item.name,
            unit: item.unit,
            stocks: [{ onHandQty: item.availableQty, availableQty: item.availableQty }],
            purchaseOrders: itemOrders,
          });
        }
      }
    }

    const resources = Array.from(mergedBySku.values());
    const matBudget = budgetAccounts.find((b) => b.accountType === 'MATERIALES');
    const subBudget = budgetAccounts.find((b) => b.accountType === 'SUBCONTRATOS');
    const openPoCount = resources.reduce(
      (acc, r) => acc + r.purchaseOrders.filter((po) => po.status === 'OPEN').length,
      0,
    );

    const materialsBudgetClp = Math.round(matBudget?.budgetClp || 0);
    const materialsAvailableClp = Math.max(
      0,
      Math.round(
        (matBudget?.budgetClp || 0) -
          (matBudget?.spentClp || 0) -
          (matBudget?.committedClp || 0),
      ),
    );

    const erpSummary: ErpProjectSummary = {
      connected: liveErpConnected,
      systemName: liveErpConnected
        ? `${liveErpName || 'Defontana ERP'} (Live) · Bodega & Presupuesto`
        : 'Bodega local',
      lastSyncedAt: new Date().toISOString(),
      materialsBudgetClp,
      materialsAvailableClp,
      subcontractsBudgetClp: Math.round(subBudget?.budgetClp || 0),
      skuCount: resources.length,
      openPoCount,
    };

    return { project, resources, budgetAccounts, contacts, users, erpSummary, templates: await this.listTemplates(ctx) };
  }

  private matchErpForConstraint(
    query: string | undefined,
    requiredQty: number | undefined,
    unit: string | undefined,
    resources: Array<{
      sku: string;
      name: string;
      unit: string;
      stocks: Array<{ onHandQty: number; availableQty: number }>;
      purchaseOrders: Array<{
        poNumber: string;
        supplierName: string;
        remainingQty: number;
        status: string;
      }>;
    }>,
    materialsAvailableClp: number,
  ): ErpCheckSnapshot {
    if (!query) {
      return {
        matched: false,
        summary: 'Sin cruce directo en bodega ERP; verificar en terreno.',
      };
    }

    const q = normalizeText(query);
    const exact = resources.filter(r => normalizeText(r.sku) === q || normalizeText(r.name) === q);
    const candidates = exact.length ? exact : resources.filter(r => {
      const words = normalizeText(r.name).split(/[^a-z0-9]+/);
      return words.includes(q) || (q === 'sanitario' && words.includes('wc'));
    });
    const matchedRes = candidates.length === 1 ? candidates[0] : undefined;
    if (!matchedRes || !matchedRes.stocks.length || (unit && unit !== matchedRes.unit)) {
      return {
        matched: false,
        requiredQty,
        unit: unit || 'unidad',
        budgetAccountLabel: '01 · Materiales',
        budgetRemainingClp: materialsAvailableClp,
        summary: `SKU o unidad sin identificar para "${query}" (Presupuesto disponible Materiales: $${materialsAvailableClp.toLocaleString('es-CL')}).`,
      };
    }

    const stock = matchedRes.stocks[0];
    const onHandQty = stock?.onHandQty ?? 0;
    const availableQty = stock?.availableQty ?? 0;
    const req = requiredQty ?? 1;
    const shortageQty = Math.max(0, req - availableQty);
    const openPo = matchedRes.purchaseOrders.find((po) => po.status === 'OPEN');

    const summary =
      shortageQty <= 0
        ? `Stock OK en ERP (${availableQty} ${matchedRes.unit} disponibles vs ${req} ${matchedRes.unit} presupuestados · SKU ${matchedRes.sku}).`
        : openPo
          ? `Faltan ${shortageQty} ${matchedRes.unit} en bodega (${availableQty}/${req}). Existe ${openPo.poNumber} con ${openPo.supplierName} (${openPo.remainingQty} ${matchedRes.unit} de saldo, fecha sin confirmar).`
          : `Faltan ${shortageQty} ${matchedRes.unit} en bodega (${availableQty}/${req}) y no hay OC abierta registrada en ERP.`;

    return {
      matched: true,
      sku: matchedRes.sku,
      resourceName: matchedRes.name,
      budgetSpec: `${matchedRes.name} (${matchedRes.sku})`,
      requiredQty: req,
      unit: matchedRes.unit,
      onHandQty,
      availableQty,
      shortageQty,
      poNumber: openPo?.poNumber,
      supplierName: openPo?.supplierName,
      poRemainingQty: openPo?.remainingQty,
      budgetAccountLabel: '01 · Materiales',
      budgetRemainingClp: materialsAvailableClp,
      summary,
    };
  }

  private findMatchingTemplate(
    templates: ChecklistTemplate[],
    taskName: string,
  ): ChecklistTemplate | undefined {
    const norm = normalizeText(taskName);
    return templates.find((tpl) =>
      tpl.keywords.some((kw) => norm.includes(normalizeText(kw))),
    );
  }

  private async buildTaskWithChecklist(
    tenantId: string,
    raw: {
      wbsCode: string;
      ganttRef?: string;
      weekNumber: number;
      name: string;
      zone: string;
      plannedStart: string;
      plannedEnd: string;
      executionMode?: ExecutionMode;
      owner?: string;
      materialHint?: string;
      qtyHint?: number;
      unitHint?: string;
    },
    erpCtx: Awaited<ReturnType<LookaheadService['getErpContext']>>,
  ): Promise<LookaheadTask> {
    const templates = erpCtx.templates;
    const matchedTemplate = this.findMatchingTemplate(templates, raw.name);
    const executionMode: ExecutionMode =
      raw.executionMode || matchedTemplate?.defaultExecutionMode || 'SUBCONTRATISTA';

    const contractors = erpCtx.contacts.filter(c => c.contactType === 'SUBCONTRACTOR');
    const assigned = contractors.filter(c => c.projectId === erpCtx.project.id);
    const candidates = assigned.length ? assigned : contractors;
    const subcontractor = candidates.length === 1 ? candidates[0] : undefined;

    const now = new Date().toISOString();
    const constraints: LookaheadConstraintItem[] = [];

    if (matchedTemplate) {
      const primary = matchedTemplate.items.find(i => i.category === 'MATERIALES');
      for (const tplItem of matchedTemplate.items) {
        const isMaterial = tplItem.category === 'MATERIALES';
        const primaryRow = tplItem === primary && !!raw.materialHint;
        const requiredQty = (primaryRow && raw.qtyHint) || tplItem.defaultQty;
        const unit = (primaryRow && raw.unitHint) || tplItem.unit;
        const hint = normalizeText(raw.materialHint || '');
        const matchesTemplate = tplItem.materialQuery && (hint.includes(tplItem.materialQuery) ||
          (tplItem.materialQuery === 'sanitario' && /\bwc\b/.test(hint)));
        const materialQuery = primaryRow && !matchesTemplate ? raw.materialHint : tplItem.materialQuery;
        const erp = isMaterial
          ? this.matchErpForConstraint(
              materialQuery, requiredQty, unit,
              erpCtx.resources,
              erpCtx.erpSummary.materialsAvailableClp,
            )
          : undefined;

        let releaseStatus: ConstraintReleaseStatus = 'PENDIENTE';
        if (erp) {
          releaseStatus =
            erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA';
        }

        const recommendedAction: UnblockActionType =
          tplItem.category === 'MANO_DE_OBRA'
            ? executionMode === 'SUBCONTRATISTA'
              ? 'WHATSAPP_SUBCONTRACTOR'
              : 'CALL_FIELD_CHIEF'
            : erp && erp.matched && (erp.shortageQty ?? 0) > 0
              ? 'CALL_SUPPLIER'
              : tplItem.recommendedAction;

        constraints.push({
          id: makeId('cst'),
          category: tplItem.category,
          title:
            erp?.matched && erp.budgetSpec
              ? `${tplItem.title} — ${erp.budgetSpec}`
              : tplItem.title,
          detail: tplItem.detail,
          origin: tplItem.learned ? 'LEARNED' : 'TEMPLATE',
          approvalStatus: 'APPROVED',
          releaseStatus,
          learnedIntoTemplate: tplItem.learned,
          materialQuery, requiredQty, unit,
          recommendedAction,
          erp,
          automationLogs: [],
          updatedAt: now,
        });
      }
    } else if (raw.materialHint) {
      const erp = this.matchErpForConstraint(
        raw.materialHint,
        raw.qtyHint || 1,
        raw.unitHint || 'unidad',
        erpCtx.resources,
        erpCtx.erpSummary.materialsAvailableClp,
      );
      constraints.push({
        id: makeId('cst'),
        category: 'MATERIALES',
        title: `Material requerido: ${raw.materialHint}`,
        detail: 'Validar disponibilidad en bodega ERP y despacho.',
        origin: 'TEMPLATE',
        approvalStatus: 'APPROVED',
        releaseStatus: erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA',
        materialQuery: raw.materialHint,
        requiredQty: raw.qtyHint || 1,
        unit: raw.unitHint || 'unidad',
        recommendedAction: erp.matched && (erp.shortageQty ?? 0) > 0 ? 'CALL_SUPPLIER' : 'VERIFY_ERP',
        erp,
        automationLogs: [],
        updatedAt: now,
      });
    }

    // Generate AI recommendations (with automatic domain fallback)
    const erpSummaryText = constraints
      .filter((c) => c.erp)
      .map((c) => `${c.title}: ${c.erp?.summary}`)
      .join(' | ');

    const aiSuggestions =
      (await this.aiService.suggestChecklistConstraints({
        taskName: raw.name,
        weekNumber: raw.weekNumber,
        executionMode,
        existingTitles: constraints.map((c) => c.title),
        erpContext: erpSummaryText,
      })) ||
      fallbackAiSuggestionsForTask(
        raw.name,
        executionMode,
        constraints.map((c) => c.title),
      );

    for (const sug of aiSuggestions.slice(0, 3)) {
      constraints.push({
        id: makeId('ai'),
        category: sug.category,
        title: sug.title,
        detail: sug.detail,
        origin: 'AI_SUGGESTED',
        approvalStatus: 'PENDING_REVIEW',
        releaseStatus: 'PENDIENTE',
        recommendedAction: sug.recommendedAction,
        automationLogs: [],
        updatedAt: now,
      });
    }

    return {
      id: makeId('tsk'),
      wbsCode: raw.wbsCode,
      ganttRef: raw.ganttRef,
      weekNumber: raw.weekNumber,
      name: raw.name,
      owner: raw.owner || (executionMode === 'SUBCONTRATISTA' ? 'Subcontratista' : 'Jefatura de obra'),
      zone: raw.zone,
      plannedStart: raw.plannedStart,
      plannedEnd: raw.plannedEnd,
      executionMode,
      subcontractorName: subcontractor?.name,
      subcontractorPhone: subcontractor?.phone || undefined,
      templateKey: matchedTemplate?.key,
      templateMatched: Boolean(matchedTemplate),
      constraints,
    };
  }

  private planScope(project: { buildings: {id: string; name: string; code: string}[] }, options: PlanOptions, tasks: LookaheadTask[]) {
    const building = options.buildingId ? project.buildings.find(b => b.id === options.buildingId) : undefined;
    if (options.buildingId && !building) throw new BadRequestException('El edificio no pertenece a la obra.');
    const span = calendar(tasks.map(t => t.weekNumber), tasks.map(t => t.plannedStart), options.startDate);
    for (const task of tasks) {
      if (!task.plannedStart) {
        task.plannedStart = addDaysIso(span.startDate, (task.weekNumber - span.startWeekNumber) * 7);
        task.plannedEnd ||= addDaysIso(task.plannedStart, 4);
      }
    }
    return { ...span, buildingId: building?.id, buildingName: building?.name, buildingCode: building?.code, status: 'DRAFT' };
  }

  async createBathroomDemoPlan(
    ctx: AuthUserContext,
    projectId: string,
    options: PlanOptions = {},
  ): Promise<LookaheadPlanRecord> {
    const erpCtx = await this.getErpContext(ctx, projectId);
    const demoRows = [
      {
        wbsCode: 'B-S1',
        weekNumber: 1 as const,
        name: 'Instalar cerámica en baño (piso y muros)',
        zone: 'Baño Tipo · Piso 3',
        plannedStart: '2026-12-21',
        plannedEnd: '2026-12-25',
        executionMode: 'SUBCONTRATISTA' as const,
        materialHint: 'porcelanato',
        qtyHint: 28,
        unitHint: 'm2',
      },
      {
        wbsCode: 'B-S2',
        weekNumber: 2 as const,
        name: 'Instalar WC y mueble vanitorio',
        zone: 'Baño Tipo · Piso 3',
        plannedStart: '2026-12-28',
        plannedEnd: '2027-01-01',
        executionMode: 'SUBCONTRATISTA' as const,
        materialHint: 'sanitario',
        qtyHint: 6,
        unitHint: 'unidad',
      },
      {
        wbsCode: 'B-S3',
        weekNumber: 3 as const,
        name: 'Instalar grifería, sifón y espejo',
        zone: 'Baño Tipo · Piso 3',
        plannedStart: '2027-01-04',
        plannedEnd: '2027-01-08',
        executionMode: 'POR_LA_CASA' as const,
        materialHint: 'griferia',
        qtyHint: 6,
        unitHint: 'kit',
      },
    ];

    const tasks = await Promise.all(
      demoRows.map((row) => this.buildTaskWithChecklist(ctx.tenantId, row, erpCtx)),
    );

    if (options.startDate) for (const task of tasks) {
      task.plannedStart = addDaysIso(options.startDate, (task.weekNumber - 1) * 7);
      task.plannedEnd = addDaysIso(task.plannedStart, 4);
    }
    const record: LookaheadPlanRecord = {
      id: makeId('lkp'),
      version: erpCtx.project.lookaheadStates.find(r => r.buildingId === (options.buildingId ?? null))?.version ?? 0,
      tenantId: ctx.tenantId,
      projectId: erpCtx.project.id,
      projectName: erpCtx.project.name,
      projectCode: erpCtx.project.code,
      title: 'Planificación 3 Semanas · Terminación Baño',
      sourceFilename: 'planificacion-bano-3-semanas.csv',
      ...this.planScope(erpCtx.project, options, tasks),
      uploadedBy: ctx.email,
      uploadedAt: new Date().toISOString(),
      erpSummary: erpCtx.erpSummary,
      tasks,
    };

    this.allocate(record, erpCtx);
    return this.save(ctx, record, 'LOOKAHEAD_PLAN_CREATED');
  }

  async uploadLookaheadPlan(
    ctx: AuthUserContext,
    projectId: string,
    file: Express.Multer.File,
    options: PlanOptions = {},
  ): Promise<LookaheadPlanRecord> {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Adjunta un archivo Excel (.xlsx) o CSV.');
    }

    authorizeProjectAccess(ctx, projectId, 'write');
    if (!/\.(csv|xlsx)$/i.test(file.originalname)) throw new BadRequestException('Adjunta CSV o XLSX.');
    const rawRows = readRows(file.buffer, file.originalname).filter(row => Object.values(row).some(v => String(v ?? '').trim()));
    const MAX_LOOKAHEAD_TASKS = 60;
    if (rawRows.length > MAX_LOOKAHEAD_TASKS) {
      throw new BadRequestException(`Adjunta hasta ${MAX_LOOKAHEAD_TASKS} partidas por plan.`);
    }
    const validated = parseWeeklyPlan(file.buffer, file.originalname);
    const parsedTasks = rawRows
      .slice(0, MAX_LOOKAHEAD_TASKS)
      .map((raw, idx) => {
        const norm: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) {
          norm[normalizeColKey(k)] = String(v ?? '').trim();
        }
        const name = validated[idx].taskName;

        const week = norm.semana || norm.week || '1';
        const weekNumber = Number(week);
        if (!/^\d+$/.test(week) || weekNumber < 1 || weekNumber > 53)
          throw new BadRequestException('Fila ' + (idx+2) + '. Semana inválida. Usa un entero de 1 a 53.');
        const modeRaw = normalizeText(norm.modalidad || norm.ejecucion || norm.tipo_mano_obra || '');
        const executionMode: ExecutionMode | undefined = modeRaw.includes('casa')
          ? 'POR_LA_CASA'
          : modeRaw.includes('sub')
            ? 'SUBCONTRATISTA'
            : undefined;

        return {
          wbsCode: validated[idx].wbsCode,
          ganttRef: validated[idx].ganttRef,
          weekNumber,
          name,
          zone: norm.zona || norm.sector || norm.ubicacion || 'Sector Obra',
          plannedStart: validated[idx].plannedStart,
          plannedEnd: validated[idx].plannedEnd,
          owner: validated[idx].owner,
          executionMode,
          materialHint: validated[idx].sku || norm.material || norm.insumo || undefined,
          qtyHint: validated[idx].requiredQty || undefined,
          unitHint: norm.unidad || norm.unit || undefined,
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    if (parsedTasks.length === 0) {
      throw new BadRequestException(
        'No se encontraron tareas válidas. Incluye columnas como "semana", "tarea", "fecha_inicio".',
      );
    }

    const erpCtx = await this.getErpContext(ctx, projectId);
    const tasks = await Promise.all(
      parsedTasks.map((row) => this.buildTaskWithChecklist(ctx.tenantId, row, erpCtx)),
    );

    const span = this.planScope(erpCtx.project, options, tasks);
    const record: LookaheadPlanRecord = {
      id: makeId('lkp'),
      version: erpCtx.project.lookaheadStates.find(r => r.buildingId === (options.buildingId ?? null))?.version ?? 0,
      tenantId: ctx.tenantId,
      projectId: erpCtx.project.id,
      projectName: erpCtx.project.name,
      projectCode: erpCtx.project.code,
      title: `Planificación ${span.horizonWeeks} Semanas · ${file.originalname.replace(/\.[^.]+$/, '')}`,
      sourceFilename: file.originalname,
      ...span,
      uploadedBy: ctx.email,
      uploadedAt: new Date().toISOString(),
      erpSummary: erpCtx.erpSummary,
      tasks,
    };

    this.allocate(record, erpCtx);
    return this.save(ctx, record, 'LOOKAHEAD_PLAN_UPLOADED');
  }

  private allocate(plan: LookaheadPlanRecord, context: Awaited<ReturnType<LookaheadService['getErpContext']>>) {
    const resources = structuredClone(context.resources);
    const ordered = [...plan.tasks].sort((a,b) => a.plannedStart.localeCompare(b.plannedStart));
    for (const task of ordered) for (const item of task.constraints) {
      if (item.category !== 'MATERIALES' || item.approvalStatus !== 'APPROVED') continue;
      const result = this.matchErpForConstraint(item.materialQuery || item.title, item.requiredQty,
        item.unit, resources, context.erpSummary.materialsAvailableClp);
      item.erp = result;
      if (result.matched) {
        const resource = resources.find(r => r.sku === result.sku)!;
        resource.stocks[0].availableQty = Math.max(0, result.availableQty! - result.requiredQty!);
      }
      if (item.automationLogs[0]?.action !== 'MARK_RELEASED') {
        item.releaseStatus = result.matched && result.shortageQty === 0 ? 'LIBERADA' : 'BLOQUEADA';
      }
    }
    plan.erpSummary = context.erpSummary;
  }

  private async loadPlan(ctx: AuthUserContext, planId: string, access: 'read' | 'write') {
    const where = { tenantId: ctx.tenantId, project: { status: 'ACTIVE' } };
    const current = await this.prisma.lookaheadState.findFirst({ where: { ...where, planId } });
    if (current) {
      authorizeProjectAccess(ctx, current.projectId, access);
      return { ...(current.payload as unknown as LookaheadPlanRecord), version: current.version };
    }
    const row = await this.prisma.lookaheadPlan.findFirst({ where: { ...where, id: planId },
      include: { project: { select: { name: true, code: true } } } });
    if (!row) throw new NotFoundException('Planificación no encontrada.');
    authorizeProjectAccess(ctx, row.projectId, access);
    return fromHistory(row);
  }

  private async findPlanAndTask(ctx: AuthUserContext, planId: string, taskId: string) {
    const plan = await this.loadPlan(ctx, planId, 'write');
    const task = plan.tasks.find((t) => t.id === taskId);
    if (!task) throw new NotFoundException('Tarea no encontrada en la planificación.');
    return { plan, task };
  }

  async updateTaskAutomation(ctx: AuthUserContext, planId: string, taskId: string, id: string, input: unknown) {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const auto = task.automations?.find(a => a.id === id);
    if (!auto) throw new NotFoundException('Gestión no encontrada en la partida.');
    if (plan.status === 'ACTIVE' || auto.linkedMissionId) throw new ConflictException('La planificación ya se activó.');
    Object.assign(auto, validated(editAutomation, input));
    return this.save(ctx, plan, 'LOOKAHEAD_AUTOMATION_UPDATED');
  }

  async createTaskAutomation(ctx: AuthUserContext, planId: string, taskId: string, input: unknown) {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    if (plan.status === 'ACTIVE') throw new ConflictException('La planificación ya se activó.');
    const data = validated(createAutomation, input);
    const proposal = data.generateWithAi
      ? await this.aiService.generateTaskAutomationProposal(task.name, data.name) : null;
    (task.automations ??= []).push({
      id: makeId('auto'), name: proposal?.name ?? data.name,
      objectivePrompt: data.objectivePrompt ?? proposal?.objectivePrompt ?? data.name,
      executionOwner: data.executionOwner ?? 'AGENT', enabled: data.enabled ?? true,
      channels: data.channels ?? ['WHATSAPP'],
    });
    return this.save(ctx, plan, 'LOOKAHEAD_AUTOMATION_CREATED');
  }

  async updateTaskCompletion(ctx: AuthUserContext, planId: string, taskId: string, input: unknown) {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const change = validated(completion, input);
    if (change.moveToNextWeek && (change.completionStatus !== 'DELAYED' || !change.delayReason))
      throw new BadRequestException('Indica el motivo del atraso antes de reprogramar.');
    task.completionStatus = change.completionStatus;
    task.delayReason = change.completionStatus === 'DELAYED' ? change.delayReason : undefined;
    if (change.moveToNextWeek) {
      if (task.weekNumber >= 53) throw new BadRequestException('Inicia el plan del próximo año.');
      task.weekNumber++;
      task.shiftDays = (task.shiftDays ?? 0) + 7;
      task.plannedStart = addDaysIso(task.plannedStart, 7);
      task.plannedEnd = addDaysIso(task.plannedEnd, 7);
      if (task.weekNumber > plan.endWeekNumber!) {
        plan.endWeekNumber = task.weekNumber;
        plan.horizonWeeks++;
        plan.endDate = addDaysIso(plan.endDate!, 7);
      }
    }
    return this.save(ctx, plan, change.moveToNextWeek ? 'LOOKAHEAD_TASK_MOVED' : 'LOOKAHEAD_TASK_STATUS',
      undefined, { wbsCode: task.ganttRef || task.wbsCode, safety: false });
  }

  // Reserve every mission and the activation in the same transaction before
  // dispatch. Retries of the HTTP request can never send a second copy.
  private async launch(ctx: AuthUserContext, planId: string, mode: 'real' | 'sim', week?: number) {
    if (!this.automations || pilot()) throw new ConflictException('No se pueden activar estas gestiones en el piloto privado.');
    if (mode !== 'sim' && mode !== 'real') throw new BadRequestException('Modo de envío inválido.');
    const plan = await this.loadPlan(ctx, planId, 'write');
    const { tenantId, projectId } = plan;
    assertManager(ctx, projectId);
    const checkin = week !== undefined;
    if (checkin && (!Number.isInteger(week) || week < 1 || week > plan.horizonWeeks || plan.status !== 'ACTIVE'))
      throw new BadRequestException('Selecciona una semana del plan activo.');
    const { users, contacts, project } = await this.getErpContext(ctx, projectId);
    if (plan.buildingId && !project.buildings.some(b => b.id === plan.buildingId))
      throw new ConflictException('El edificio ya no está activo en la obra.');
    if (mode === 'real' && !evaluateWorkingHoursWindow(new Date(), project.workingHoursJson as WorkingHoursPolicy).withinWindow)
      throw new ConflictException('Fuera del horario de la obra.');
    const chief = ['FIELD_CHIEF','SITE_CHIEF','SITE_ADMIN'].map(role => ({
      role, people: users.filter(u => u.projectRoles.some(r => r.role === role)),
    })).find(r => r.people.length);
    const label = [plan.projectName, plan.buildingName].filter(Boolean).join(' · ');
    const message = 'Check-in Cierre Semanal · ' + label + ' · Semana ' + ((plan.startWeekNumber ?? 1) + (week ?? 1) - 1) +
      '. ¿Qué partidas se completaron y cuáles siguen bloqueadas?';
    const ids = await this.prisma.$transaction(async tx => {
      await lockHse(tx, projectId);
      const row = await tx.lookaheadPlan.findFirst({ where: { id: planId, tenantId, projectId } });
      if (!row) throw new NotFoundException('Revisión no encontrada.');
      if (!checkin && row.status === 'ACTIVE') return [];
      if (checkin && await tx.agentMission.findFirst({ where: {
        tenantId, projectId, lookaheadPlanId: planId, entityType: 'LOOKAHEAD_CHECKIN', entityId: String(week),
      } })) return [];
      const active = await tx.lookaheadState.findFirst({ where: { tenantId, projectId, planId } });
      if (plan.version ? active?.version !== plan.version : row.updatedAt.toISOString() !== plan.updatedAt)
        throw new ConflictException('La planificación cambió. Actualiza la vista.');
      const jobs: string[] = [];
      const reserve = async (task?: LookaheadTask, auto?: TaskAutomation) => {
        const c = task?.constraints.find(c => c.id === auto?.constraintId);
        if (auto && (!auto.enabled || auto.linkedMissionId || (auto.constraintId &&
            (!c || c.approvalStatus !== 'APPROVED' || c.releaseStatus === 'LIBERADA')))) return;
        const reminder = auto?.executionOwner === 'FIELD_CHIEF_REMINDER';
        const supplier = !reminder && c?.erp?.supplierName;
        const subcontractor = !reminder && c?.category === 'MANO_DE_OBRA' && task?.executionMode === 'SUBCONTRATISTA'
          ? task.subcontractorName : undefined;
        const candidates = supplier ? contacts.filter(d => d.contactType === 'SUPPLIER' &&
          normalizeText(d.erpSupplierMatch || d.company || '') === normalizeText(supplier))
          : subcontractor ? contacts.filter(d => d.contactType === 'SUBCONTRACTOR' && d.name === subcontractor) : [];
        const local = candidates.filter(d => d.projectId === projectId);
        const matches = local.length ? local : candidates;
        const contact = matches.length === 1 ? matches[0] : undefined;
        const person = !supplier && !subcontractor && chief?.people.length === 1 ? chief.people[0] : undefined;
        if (!contact && !person) throw new ConflictException('Falta un destinatario único para ' + (auto?.name ?? 'el cierre semanal') + '.');
        const channels = reminder || !auto ? ['WHATSAPP'] : auto.channels;
        const mission = await tx.agentMission.create({ data: {
          tenantId, projectId, lookaheadPlanId: planId, ruleId: null, actorUserId: ctx.userId,
          simulated: mode === 'sim', contactId: contact?.id, targetUserId: person?.id,
          targetRole: person ? chief!.role : undefined,
          targetName: contact?.name ?? person!.fullName, targetRoleOrType: contact?.contactType ?? chief!.role,
          targetPhone: contact?.phone ?? person?.phone ?? null, targetEmail: contact?.email ?? person?.email ?? null,
          entityType: checkin ? 'LOOKAHEAD_CHECKIN' : 'LOOKAHEAD_TASK',
          entityId: auto?.id ?? String(week), entityTitle: task ? [label, task.wbsCode, auto!.name].join(' · ') : label,
          objectivePrompt: auto ? (reminder ? 'Recordatorio de gestión propia. ' : '') + auto.objectivePrompt : message,
          channelLadderJson: [...channels, 'ESCALATE_INTERNAL'], currentChannel: channels[0],
          expectedFieldsJson: ['estado', 'plazo'], status: 'LOOKAHEAD_READY', nextRetryAt: new Date(),
        } });
        jobs.push(mission.id);
        if (auto) auto.linkedMissionId = mission.id;
      };
      if (checkin) await reserve();
      else {
        for (const task of plan.tasks) for (const auto of task.automations ?? []) await reserve(task, auto);
        plan.status = 'ACTIVE';
        await this.history(tx, plan, row.updatedAt.toISOString());
        if (active) {
          plan.version = active.version + 1;
          await tx.lookaheadState.update({ where: { tenantId_planId: { tenantId, planId } },
            data: { version: plan.version, payload: this.json(plan) } });
        }
      }
      await this.governance.appendAuditEntry(tx, { tenantId, projectId, actorUserId: ctx.userId,
        actorEmail: ctx.email, action: checkin ? 'LOOKAHEAD_WEEKLY_CHECKIN' : 'LOOKAHEAD_PLAN_ACTIVATED',
        payload: { planId, mode, launchedCount: jobs.length, week: week ?? null } });
      return jobs;
    });
    for (const id of ids) await this.automations.startLookaheadMission(ctx, id);
    const checkinMission = checkin && ids.length ? await this.prisma.agentMission.findFirst({
      where: { id: ids[0], tenantId, projectId }, select: { attempts: { select: { status: true } } },
    }) : null;
    const sent = checkinMission?.attempts.some(a => ['WAITING_REPLY', 'REPLIED_ACHIEVED', 'REPLIED_INCOMPLETE'].includes(a.status));
    return { plan, launchedCount: ids.length, messageSent: sent ? message : undefined };
  }

  activatePlan(ctx: AuthUserContext, planId: string, mode: 'real' | 'sim' = 'sim') {
    return this.launch(ctx, planId, mode);
  }

  triggerWeeklyCheckin(ctx: AuthUserContext, planId: string, week: number, mode: 'real' | 'sim' = 'sim') {
    if (!Number.isInteger(week)) throw new BadRequestException('Indica la semana.');
    return this.launch(ctx, planId, mode, week);
  }

  async getControlSummary(ctx: AuthUserContext, query: { projectId: string; planId: string; buildingId?: string }) {
    if (!query.planId || !query.projectId) throw new BadRequestException('Selecciona obra y planificación.');
    const plan = await this.loadPlan(ctx, query.planId, 'read');
    if (plan.projectId !== query.projectId || (query.buildingId && plan.buildingId !== query.buildingId))
      throw new NotFoundException('Revisión no encontrada en el edificio.');
    const scope = { tenantId: ctx.tenantId, projectId: plan.projectId };
    const project = await this.prisma.project.findFirst({ where: { id: scope.projectId, tenantId: scope.tenantId, status: 'ACTIVE' } });
    if (!project) throw new NotFoundException('Obra no encontrada.');
    const missions = await this.prisma.agentMission.findMany({ where: { ...scope, lookaheadPlanId: plan.id } });
    return controlSummary(plan, missions, project.siteFixedDailyClp);
  }

  private learnConstraintIntoTemplate(
    templates: ChecklistTemplate[],
    task: LookaheadTask,
    item: LookaheadConstraintItem,
  ): boolean {

    let tpl = task.templateKey
      ? templates.find((t) => t.key === task.templateKey)
      : this.findMatchingTemplate(templates, task.name);

    if (!tpl) {
      const slug = normalizeColKey(task.name).slice(0, 32) || makeId('tpl');
      tpl = {
        key: slug,
        name: task.name,
        keywords: normalizeText(task.name)
          .split(/\s+/)
          .filter((w) => w.length >= 4)
          .slice(0, 3),
        defaultExecutionMode: task.executionMode,
        items: [],
        learnedCount: 0,
      };
      templates.push(tpl);
      task.templateKey = tpl.key;
      task.templateMatched = true;
    }

    const exists = tpl.items.some(
      (existing) => normalizeText(existing.title) === normalizeText(item.title),
    );
    if (exists) return false;

    tpl.items.push({
      id: makeId('tpl_lrn'),
      category: item.category,
      title: item.title,
      detail: item.detail,
      materialQuery: item.materialQuery,
      defaultQty: item.requiredQty,
      unit: item.unit,
      recommendedAction: item.recommendedAction,
      learned: true,
      createdAt: new Date().toISOString(),
    });
    tpl.learnedCount += 1;
    return true;
  }

  async updateTaskExecutionMode(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    executionMode: ExecutionMode,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    if (!task.owner || ['Subcontratista', 'Jefatura de obra'].includes(task.owner)) {
      task.owner = executionMode === 'SUBCONTRATISTA' ? 'Subcontratista' : 'Jefatura de obra';
    }
    task.executionMode = executionMode;
    for (const c of task.constraints) {
      if (c.category === 'MANO_DE_OBRA') {
        c.recommendedAction =
          executionMode === 'SUBCONTRATISTA'
            ? 'WHATSAPP_SUBCONTRACTOR'
            : 'CALL_FIELD_CHIEF';
        c.updatedAt = new Date().toISOString();
      }
    }
    await this.save(ctx, plan, 'LOOKAHEAD_MODE');
    return plan;
  }

  async reviewConstraint(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    constraintId: string,
    decision: 'APPROVE' | 'REJECT',
    saveToTemplate = true,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const item = task.constraints.find((c) => c.id === constraintId);
    if (!item) throw new NotFoundException('Restricción no encontrada.');

    if (item.approvalStatus !== 'PENDING_REVIEW') throw new ConflictException('La sugerencia ya fue revisada.');
    item.approvalStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    item.updatedAt = new Date().toISOString();

    const library = await this.library(ctx.tenantId);
    if (decision === 'APPROVE' && saveToTemplate) {
      const learned = this.learnConstraintIntoTemplate(library.templates, task, item);
      if (learned) item.learnedIntoTemplate = true;
    }

    if (decision === 'APPROVE' && item.category === 'MATERIALES') {
      this.allocate(plan, await this.getErpContext(ctx, plan.projectId));
    }
    await this.save(ctx, plan, 'LOOKAHEAD_REVIEW', saveToTemplate && decision === 'APPROVE' ? library : undefined);
    return plan;
  }

  async addManualConstraint(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    input: {
      category: ConstraintCategory;
      title: string;
      detail?: string;
      materialQuery?: string;
      requiredQty?: number;
      unit?: string;
      saveToTemplate?: boolean;
    },
  ): Promise<LookaheadPlanRecord> {
    if (!input || !['MATERIALES', 'MANO_DE_OBRA', 'SEGURIDAD', 'TERRENO', 'ARQUITECTURA'].includes(input.category) ||
        (input.requiredQty != null && (!Number.isFinite(input.requiredQty) || input.requiredQty <= 0))) {
      throw new BadRequestException('Revisa la categoría y la cantidad requerida.');
    }
    if (typeof input.title !== 'string' || !input.title.trim()) {
      throw new BadRequestException('Ingresa un título para la restricción.');
    }
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);

    let erp: ErpCheckSnapshot | undefined;
    let releaseStatus: ConstraintReleaseStatus = 'PENDIENTE';
    const erpCtx = input.category === 'MATERIALES' ? await this.getErpContext(ctx, plan.projectId) : undefined;
    if (erpCtx) {
      erp = this.matchErpForConstraint(
        input.materialQuery || input.title,
        input.requiredQty || 1,
        input.unit || 'unidad',
        erpCtx.resources,
        erpCtx.erpSummary.materialsAvailableClp,
      );
      releaseStatus =
        erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA';
    }

    const recommendedAction: UnblockActionType =
      input.category === 'MATERIALES'
        ? erp && erp.matched && (erp.shortageQty ?? 0) > 0
          ? 'CALL_SUPPLIER'
          : 'VERIFY_ERP'
        : input.category === 'MANO_DE_OBRA' && task.executionMode === 'SUBCONTRATISTA'
          ? 'WHATSAPP_SUBCONTRACTOR'
          : 'CALL_FIELD_CHIEF';

    const newItem: LookaheadConstraintItem = {
      id: makeId('man'),
      category: input.category,
      title: input.title.trim(),
      detail:
        input.detail?.trim() ||
        'Restricción agregada manualmente por el equipo de obra.',
      origin: 'MANUAL',
      approvalStatus: 'APPROVED',
      releaseStatus,
      materialQuery: input.materialQuery,
      requiredQty: input.requiredQty,
      unit: input.unit,
      recommendedAction,
      erp,
      automationLogs: [],
      updatedAt: new Date().toISOString(),
    };

    const library = await this.library(ctx.tenantId);
    if (input.saveToTemplate !== false) {
      const learned = this.learnConstraintIntoTemplate(library.templates, task, newItem);
      if (learned) newItem.learnedIntoTemplate = true;
    }

    task.constraints.push(newItem);
    if (erpCtx) this.allocate(plan, erpCtx);
    await this.save(ctx, plan, 'LOOKAHEAD_CONSTRAINT', input.saveToTemplate === false ? undefined : library);
    return plan;
  }

  async regenerateAiSuggestions(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpSummaryText = task.constraints
      .filter((c) => c.erp)
      .map((c) => `${c.title}: ${c.erp?.summary}`)
      .join(' | ');

    const existingTitles = task.constraints
      .filter((c) => c.approvalStatus !== 'REJECTED')
      .map((c) => c.title);

    const suggestions =
      (await this.aiService.suggestChecklistConstraints({
        taskName: task.name,
        weekNumber: task.weekNumber,
        executionMode: task.executionMode,
        existingTitles,
        erpContext: erpSummaryText,
      })) || fallbackAiSuggestionsForTask(task.name, task.executionMode, existingTitles);

    const now = new Date().toISOString();
    for (const sug of suggestions) {
      const dup = task.constraints.some(
        (c) => normalizeText(c.title) === normalizeText(sug.title),
      );
      if (!dup) {
        task.constraints.push({
          id: makeId('ai'),
          category: sug.category,
          title: sug.title,
          detail: sug.detail,
          origin: 'AI_SUGGESTED',
          approvalStatus: 'PENDING_REVIEW',
          releaseStatus: 'PENDIENTE',
          recommendedAction: sug.recommendedAction,
          automationLogs: [],
          updatedAt: now,
        });
      }
    }

    await this.save(ctx, plan, 'LOOKAHEAD_SUGGESTIONS');
    return plan;
  }

  async triggerUnblockAction(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    constraintId: string,
    action: UnblockActionType,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const item = task.constraints.find((c) => c.id === constraintId);
    if (!item) throw new NotFoundException('Restricción no encontrada.');

    const now = new Date().toISOString();

    if (item.approvalStatus !== 'APPROVED') throw new BadRequestException('Primero aprueba la restricción.');
    if (action === 'MARK_RELEASED') {
      item.releaseStatus = 'LIBERADA';
      item.updatedAt = now;
      item.automationLogs.unshift({
        id: makeId('log'),
        action,
        channel: 'MANUAL',
        targetName: ctx.email,
        status: 'OK',
        detail: 'Restricción marcada como liberada para iniciar la tarea el lunes.',
        timestamp: now,
      });
      await this.save(ctx, plan, 'LOOKAHEAD_RELEASE', undefined, {
        lookaheadConstraintId: item.id, wbsCode: task.ganttRef || task.wbsCode, safety: item.category === 'SEGURIDAD',
      });
      return plan;
    }

    if (action === 'VERIFY_ERP' && item.category !== 'MATERIALES') {
      throw new BadRequestException('La verificación ERP solo libera restricciones de materiales.');
    }
    const erpCtx = await this.getErpContext(ctx, plan.projectId);

    if (action === 'VERIFY_ERP') {
      const erp = this.matchErpForConstraint(
        item.materialQuery || item.title,
        item.requiredQty,
        item.unit,
        erpCtx.resources,
        erpCtx.erpSummary.materialsAvailableClp,
      );
      item.erp = erp;
      item.releaseStatus =
        erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA';
      item.updatedAt = now;
      item.automationLogs.unshift({
        id: makeId('log'),
        action,
        channel: 'ERP',
        targetName: erpCtx.erpSummary.systemName,
        status: 'OK',
        detail: erp.summary,
        timestamp: now,
      });
      this.allocate(plan, erpCtx);
      item.automationLogs[0].detail = item.erp.summary;
      await this.save(ctx, plan, 'LOOKAHEAD_ERP');
      return plan;
    }

    // Resolve contact target
    const fieldChief =
      erpCtx.users.find((u) =>
        u.projectRoles.some(
          (r) => r.role === 'FIELD_CHIEF' || r.role === 'SITE_CHIEF' || r.role === 'SITE_ADMIN',
        ),
      );

    const supplierContact =
      (item.erp?.supplierName &&
        erpCtx.contacts.find(
          (c) =>
            normalizeText(c.company || '').includes(normalizeText(item.erp!.supplierName!)) ||
            normalizeText(c.erpSupplierMatch || '').includes(
              normalizeText(item.erp!.supplierName!),
            ),
        )) ||
      undefined;

    const subContact =
      erpCtx.contacts.find((c) => c.contactType === 'SUBCONTRACTOR' && c.name === task.subcontractorName);

    const isSubAction =
      action === 'WHATSAPP_SUBCONTRACTOR' || action === 'CALL_SUBCONTRACTOR';
    const isSupplierAction = action === 'CALL_SUPPLIER';

    const targetName = isSupplierAction
      ? supplierContact?.name || item.erp?.supplierName || 'Proveedor / Bodega'
      : isSubAction
        ? subContact?.name || task.subcontractorName || 'Subcontratista'
        : fieldChief?.fullName || 'Jefe de Terreno';

    const targetPhone = isSupplierAction ? supplierContact?.phone
      : isSubAction ? subContact?.phone : fieldChief?.phone;
    if (!targetPhone) throw new BadRequestException('Confirma el contacto de esta obra antes de iniciar la gestión.');

    const isCall =
      action === 'CALL_SUPPLIER' ||
      action === 'CALL_SUBCONTRACTOR' ||
      action === 'CALL_FIELD_CHIEF';

    const messageObjective = isSupplierAction
      ? `Consultar despacho urgente para "${item.title}" en obra ${plan.projectName} (Tarea: ${task.name}, inicio ${task.plannedStart}). ${item.erp?.summary || ''}`
      : isSubAction
        ? `Confirmar compromiso del subcontratista para "${task.name}" (Semana ${task.weekNumber}, inicio ${task.plannedStart}) en ${plan.projectName}: ¿están confirmados los maestros y herramientas para partir el lunes?`
        : `Seguimiento de restricción "${item.title}" para la tarea "${task.name}" (inicio ${task.plannedStart}) en ${plan.projectName}. Confirmar si queda liberada antes del viernes.`;

    let logEntry: ConstraintAutomationLog;
    if (isCall) {
      try {
        const call = await this.voiceService.createOutboundCall(ctx, {
          to: targetPhone,
          projectId: plan.projectId,
          objective: messageObjective,
        });
        logEntry = {
          id: makeId('log'),
          action,
          channel: 'CALL',
          targetName,
          targetPhone,
          status: 'OK',
          detail: call.transportMode === 'sim' ? 'Simulación de voz.' : `Llamada iniciada a ${targetName} (${call.status}).`,
          replyText: call.summary || undefined,
          timestamp: now,
        };
      } catch (err) {
        logEntry = {
          id: makeId('log'),
          action,
          channel: 'CALL',
          targetName,
          targetPhone,
          status: 'ERROR',
          detail: `No se confirmó la llamada para ${targetName} (${err instanceof Error ? err.message : 'modo demo'}).`,
          timestamp: now,
        };
      }
    } else {
      const waText = [
        `📋 *Destraba · Chequeo de Restricciones (Semana ${task.weekNumber})*`,
        `• *Obra:* ${plan.projectName}`,
        `• *Tarea:* ${task.wbsCode} · ${task.name} (inicio ${task.plannedStart})`,
        `• *Restricción:* ${item.title}`,
        `• *Consulta:* ${messageObjective}`,
        `Responde este mensaje para confirmar y liberar la restricción antes del viernes.`,
      ].join('\n');

      try {
        const res = await this.whatsappService.sendMessage(ctx, {
          to: targetPhone,
          message: waText,
          projectId: plan.projectId,
        });
        const reply = (res as { simulatedReply?: { senderName: string; text: string } })
          .simulatedReply;
        logEntry = {
          id: makeId('log'),
          action,
          channel: 'WHATSAPP',
          targetName,
          targetPhone,
          status: 'OK',
          detail: reply ? 'Simulación de WhatsApp.' : 'En cola. Entrega sin confirmar.',
          replyText: reply ? `${reply.senderName}: ${reply.text}` : undefined,
          timestamp: now,
        };
      } catch (err) {
        logEntry = {
          id: makeId('log'),
          action,
          channel: 'WHATSAPP',
          targetName,
          targetPhone,
          status: 'ERROR',
          detail: `No se confirmó el WhatsApp para ${targetName} (${err instanceof Error ? err.message : 'cola local'}).`,
          timestamp: now,
        };
      }
    }

    if (logEntry.status === 'OK' && !logEntry.detail.startsWith('Simulación') && !item.erp &&
        !(item.category === 'SEGURIDAD' && item.releaseStatus === 'BLOQUEADA')) item.releaseStatus = 'EN_GESTION';
    item.updatedAt = now;
    item.automationLogs.unshift(logEntry);
    await this.save(ctx, plan, 'LOOKAHEAD_CONTACT');

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: plan.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: 'CONSTRAINT_UNBLOCK_TRIGGERED',
        payload: {
          planId,
          taskId,
          constraintId,
          action,
          targetName,
        },
      })
      .catch(() => undefined);

    return plan;
  }

  private assertTemplateAdmin(ctx: AuthUserContext) {
    if (ctx.tenantRole !== 'TENANT_ADMIN' && ctx.tenantRole !== 'OPERATIONS_MANAGER') {
      throw new ForbiddenException('Solo administración u operaciones puede gestionar plantillas.');
    }
  }

  private async saveLibrary(ctx: AuthUserContext, templates: ChecklistTemplate[], libraryVersion: number) {
    const tenantId = ctx.tenantId;
    await this.prisma.$transaction(async (tx) => {
      const payload = this.json(templates);
      if (!libraryVersion) await tx.lookaheadLibrary.create({ data: { tenantId, payload } });
      else if (
        !(
          await tx.lookaheadLibrary.updateMany({
            where: { tenantId, version: libraryVersion },
            data: { payload, version: { increment: 1 } },
          })
        ).count
      ) {
        throw new ConflictException('Las plantillas cambiaron. Actualiza antes de continuar.');
      }
    }).catch((error) => {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('Las plantillas cambiaron. Actualiza antes de continuar.');
      }
      throw error;
    });
    return templates;
  }

  private normalizeTemplateKey(name: string) {
    const key = normalizeText(name).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48);
    if (!key) throw new BadRequestException('Ingresa un nombre válido para la plantilla.');
    return key;
  }

  async createTemplate(
    ctx: AuthUserContext,
    input: { name: string; keywords?: string[]; defaultExecutionMode?: ExecutionMode },
  ) {
    this.assertTemplateAdmin(ctx);
    const name = String(input?.name || '').trim();
    if (!name) throw new BadRequestException('Ingresa un nombre para la plantilla.');
    const lib = await this.library(ctx.tenantId);
    const keyBase = this.normalizeTemplateKey(name);
    let key = keyBase;
    let i = 2;
    while (lib.templates.some((t) => t.key === key)) key = `${keyBase}_${i++}`;
    const keywords = Array.isArray(input?.keywords)
      ? input.keywords.map((k) => normalizeText(String(k))).filter(Boolean).slice(0, 20)
      : [];
    const defaultExecutionMode: ExecutionMode =
      input?.defaultExecutionMode === 'POR_LA_CASA' ? 'POR_LA_CASA' : 'SUBCONTRATISTA';
    const template: ChecklistTemplate = { key, name, keywords, defaultExecutionMode, items: [], learnedCount: 0 };
    lib.templates.push(template);
    await this.saveLibrary(ctx, lib.templates, lib.version);
    return template;
  }

  async updateTemplate(
    ctx: AuthUserContext,
    key: string,
    input: { name?: string; keywords?: string[]; defaultExecutionMode?: ExecutionMode },
  ) {
    this.assertTemplateAdmin(ctx);
    const lib = await this.library(ctx.tenantId);
    const tpl = lib.templates.find((t) => t.key === key);
    if (!tpl) throw new NotFoundException('Plantilla no encontrada.');
    if (typeof input?.name === 'string' && input.name.trim()) tpl.name = input.name.trim();
    if (Array.isArray(input?.keywords)) {
      tpl.keywords = input.keywords.map((k) => normalizeText(String(k))).filter(Boolean).slice(0, 20);
    }
    if (input?.defaultExecutionMode === 'POR_LA_CASA' || input?.defaultExecutionMode === 'SUBCONTRATISTA') {
      tpl.defaultExecutionMode = input.defaultExecutionMode;
    }
    await this.saveLibrary(ctx, lib.templates, lib.version);
    return tpl;
  }

  async deleteTemplate(ctx: AuthUserContext, key: string) {
    this.assertTemplateAdmin(ctx);
    const lib = await this.library(ctx.tenantId);
    const next = lib.templates.filter((t) => t.key !== key);
    if (next.length === lib.templates.length) throw new NotFoundException('Plantilla no encontrada.');
    await this.saveLibrary(ctx, next, lib.version);
    return { ok: true };
  }

  async addTemplateItem(
    ctx: AuthUserContext,
    key: string,
    input: {
      category: ConstraintCategory;
      title: string;
      detail?: string;
      materialQuery?: string;
      defaultQty?: number;
      unit?: string;
      recommendedAction?: UnblockActionType;
    },
  ) {
    this.assertTemplateAdmin(ctx);
    const lib = await this.library(ctx.tenantId);
    const tpl = lib.templates.find((t) => t.key === key);
    if (!tpl) throw new NotFoundException('Plantilla no encontrada.');
    const title = String(input?.title || '').trim();
    if (!title) throw new BadRequestException('Ingresa un título para la restricción.');
    const category = input?.category;
    if (!['MATERIALES', 'MANO_DE_OBRA', 'SEGURIDAD', 'TERRENO', 'ARQUITECTURA'].includes(category)) {
      throw new BadRequestException('Categoría inválida.');
    }
    const allowedActions: UnblockActionType[] = [
      'VERIFY_ERP',
      'CALL_SUPPLIER',
      'WHATSAPP_SUBCONTRACTOR',
      'CALL_SUBCONTRACTOR',
      'CALL_FIELD_CHIEF',
      'WHATSAPP_FIELD_CHIEF',
      'MARK_RELEASED',
    ];
    const recommendedAction = allowedActions.includes(input?.recommendedAction as UnblockActionType)
      ? (input.recommendedAction as UnblockActionType)
      : 'MARK_RELEASED';
    const item: ChecklistTemplateItem = {
      id: makeId('tpl'),
      category,
      title,
      detail: String(input?.detail || '').trim(),
      materialQuery: input?.materialQuery?.trim() || undefined,
      defaultQty:
        input?.defaultQty != null && Number.isFinite(Number(input.defaultQty)) && Number(input.defaultQty) > 0
          ? Number(input.defaultQty)
          : undefined,
      unit: input?.unit?.trim() || undefined,
      recommendedAction,
      learned: false,
      createdAt: new Date().toISOString(),
    };
    tpl.items.push(item);
    await this.saveLibrary(ctx, lib.templates, lib.version);
    return item;
  }

  async updateTemplateItem(
    ctx: AuthUserContext,
    key: string,
    itemId: string,
    input: Partial<{
      category: ConstraintCategory;
      title: string;
      detail: string;
      materialQuery: string;
      defaultQty: number;
      unit: string;
      recommendedAction: UnblockActionType;
    }>,
  ) {
    this.assertTemplateAdmin(ctx);
    const lib = await this.library(ctx.tenantId);
    const tpl = lib.templates.find((t) => t.key === key);
    if (!tpl) throw new NotFoundException('Plantilla no encontrada.');
    const item = tpl.items.find((it) => it.id === itemId);
    if (!item) throw new NotFoundException('Ítem de plantilla no encontrado.');
    if (typeof input?.title === 'string') {
      const t = input.title.trim();
      if (!t) throw new BadRequestException('El título no puede quedar vacío.');
      item.title = t;
    }
    if (typeof input?.detail === 'string') item.detail = input.detail.trim();
    if (input?.category && ['MATERIALES', 'MANO_DE_OBRA', 'SEGURIDAD', 'TERRENO', 'ARQUITECTURA'].includes(input.category)) item.category = input.category;
    if (typeof input?.materialQuery === 'string') item.materialQuery = input.materialQuery.trim() || undefined;
    if (typeof input?.unit === 'string') item.unit = input.unit.trim() || undefined;
    if (input?.defaultQty != null) {
      const n = Number(input.defaultQty);
      item.defaultQty = Number.isFinite(n) && n > 0 ? n : undefined;
    }
    if (input?.recommendedAction) item.recommendedAction = input.recommendedAction;
    await this.saveLibrary(ctx, lib.templates, lib.version);
    return item;
  }

  async deleteTemplateItem(ctx: AuthUserContext, key: string, itemId: string) {
    this.assertTemplateAdmin(ctx);
    const lib = await this.library(ctx.tenantId);
    const tpl = lib.templates.find((t) => t.key === key);
    if (!tpl) throw new NotFoundException('Plantilla no encontrada.');
    const next = tpl.items.filter((it) => it.id !== itemId);
    if (next.length === tpl.items.length) throw new NotFoundException('Ítem de plantilla no encontrado.');
    tpl.items = next;
    await this.saveLibrary(ctx, lib.templates, lib.version);
    return { ok: true };
  }
}
