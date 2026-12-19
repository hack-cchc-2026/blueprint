import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma } from '@destraba/database';
import * as XLSX from 'xlsx';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { GovernanceService } from '../governance/governance.service';
import { RealtimeEventsService } from '../governance/realtime-events.service';
import { ErpService } from '../integrations/erp/erp.service';
import { EmailChannelService } from '../omnichannel/email-channel.service';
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

export type TaskAutomationChannel = 'WHATSAPP' | 'CALL' | 'EMAIL';

export type TaskAutomationOwner = 'AGENT' | 'FIELD_CHIEF_REMINDER';

export type TaskAutomationSchedule =
  | 'ON_PLAN_ACTIVATE'
  | 'DAILY_FOLLOWUP'
  | 'WEEKLY_THU_FRI_CHECKIN';

export type TaskAutomationStatus =
  | 'DRAFT'
  | 'READY'
  | 'IN_PROGRESS'
  | 'WAITING_REPLY'
  | 'ACHIEVED'
  | 'ESCALATED'
  | 'SKIPPED';

export type TaskCompletionStatus = 'PENDING' | 'COMPLETED' | 'DELAYED';

export type LookaheadPlanStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED';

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
  action: UnblockActionType | string;
  channel: 'ERP' | 'WHATSAPP' | 'CALL' | 'EMAIL' | 'MANUAL';
  targetName: string;
  targetPhone?: string;
  status: 'OK' | 'FALLBACK' | 'ERROR';
  detail: string;
  replyText?: string;
  timestamp: string;
}

export interface TaskAutomation {
  id: string;
  constraintId?: string;
  origin: 'TEMPLATE' | 'AI_GENERATED' | 'MANUAL';
  name: string;
  description: string;
  enabled: boolean;
  executionOwner: TaskAutomationOwner;
  channels: TaskAutomationChannel[];
  targetType: 'ROLE' | 'CONTACT';
  targetRole?: string;
  targetContactId?: string;
  targetName: string;
  targetRoleLabel: string;
  targetPhone?: string;
  targetEmail?: string;
  objectivePrompt: string;
  expectedFields: string[];
  schedulePolicy: TaskAutomationSchedule;
  status: TaskAutomationStatus;
  linkedMissionId?: string;
  lastOutcome?: string;
  lastReplyText?: string;
  updatedAt: string;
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
  riskDays: number;
  riskClp: number;
  automationId?: string;
  recommendedAction: UnblockActionType;
  erp?: ErpCheckSnapshot;
  automationLogs: ConstraintAutomationLog[];
  updatedAt: string;
}

export interface LookaheadTask {
  id: string;
  wbsCode: string;
  weekNumber: number;
  calendarWeekNumber: number;
  name: string;
  zone: string;
  plannedStart: string;
  plannedEnd: string;
  executionMode: ExecutionMode;
  completionStatus: TaskCompletionStatus;
  completedAt?: string;
  delayReason?: string;
  riskDays: number;
  riskClp: number;
  subcontractorName?: string;
  subcontractorPhone?: string;
  templateKey?: string;
  templateMatched: boolean;
  constraints: LookaheadConstraintItem[];
  automations: TaskAutomation[];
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
  id: string;
  tenantId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  buildingId: string | null;
  buildingName: string | null;
  title: string;
  sourceFilename: string;
  startDate: string;
  endDate: string;
  startWeekNumber: number;
  endWeekNumber: number;
  horizonWeeks: number;
  status: LookaheadPlanStatus;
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
  defaultAutomationName?: string;
  defaultAutomationPrompt?: string;
  defaultChannels?: TaskAutomationChannel[];
  defaultExpectedFields?: string[];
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

export interface LookaheadDirectoryResponse {
  roles: Array<{
    role: string;
    roleLabel: string;
    userId?: string;
    userName: string;
    phone?: string;
    email?: string;
  }>;
  contacts: Array<{
    id: string;
    name: string;
    company: string | null;
    contactType: string;
    roleLabel: string;
    phone: string | null;
    email: string | null;
    preferredChannel: TaskAutomationChannel;
  }>;
}

export interface ControlRestrictionRow {
  planId: string;
  planTitle: string;
  taskId: string;
  taskWbs: string;
  taskName: string;
  weekNumber: number;
  calendarWeekNumber: number;
  executionMode: ExecutionMode;
  constraint: LookaheadConstraintItem;
  automation?: TaskAutomation;
  mission?: {
    id: string;
    status: string;
    currentChannel: string;
    targetName: string;
    targetRoleOrType: string;
    outcomeSummary: string | null;
    updatedAt: string;
    attempts: Array<{
      id: string;
      channel: string;
      recipient: string;
      outboundPayload: string;
      status: string;
      responseSummary: string | null;
      createdAt: string;
    }>;
  };
}

export interface LookaheadControlSummary {
  projectId: string;
  projectName: string;
  buildingId: string | null;
  buildingName: string | null;
  siteFixedDailyClp: number;
  activePlan: LookaheadPlanRecord | null;
  plansHistory: Array<{
    id: string;
    title: string;
    status: LookaheadPlanStatus;
    startDate: string;
    endDate: string;
    startWeekNumber: number;
    endWeekNumber: number;
    horizonWeeks: number;
    uploadedAt: string;
    tasksCount: number;
  }>;
  openRestrictions: {
    agentManaged: ControlRestrictionRow[];
    humanManaged: ControlRestrictionRow[];
    unassigned: ControlRestrictionRow[];
    releasedCount: number;
    totalCount: number;
  };
  financialImpact: {
    siteFixedDailyClp: number;
    preventiveRiskDays: number;
    preventiveRiskClp: number;
    actualDelayDays: number;
    actualDelayClp: number;
    protectedClp: number;
    delayedTasksCount: number;
    blockedRestrictionsCount: number;
    cpmDecisions: Array<{
      id: string;
      folio: string;
      wbsCode: string;
      title: string;
      costClp: string;
      recoverDays: number;
      projectedBenefitClp: string;
      status: string;
      createdAt: string;
    }>;
  };
  weeklyProgress: Array<{
    weekNumber: number;
    calendarWeekNumber: number;
    calendarWeekLabel: string;
    startDate: string;
    endDate: string;
    plannedTasks: number;
    completedTasks: number;
    delayedTasks: number;
    pendingTasks: number;
    restrictionsTotal: number;
    restrictionsReleased: number;
  }>;
  weeklyCheckins: Array<{
    missionId: string;
    title: string;
    targetName: string;
    channel: string;
    status: string;
    outcomeSummary: string | null;
    createdAt: string;
  }>;
}

interface PersistedLookaheadStore {
  plans: LookaheadPlanRecord[];
  templatesByTenant: Record<string, ChecklistTemplate[]>;
}

const ROLE_LABELS_ES: Record<string, string> = {
  SITE_ADMIN: 'Administrador de Obra',
  SITE_CHIEF: 'Jefe de Obra',
  FIELD_CHIEF: 'Jefe de Terreno',
  WAREHOUSE_KEEPER: 'Bodeguero',
  PROCUREMENT: 'Adquisiciones / Compras',
  HSE_OFFICER: 'Prevencionista (HSE)',
  BIM_COORDINATOR: 'Coordinador Técnico / Arquitectura',
  MACHINERY_CHIEF: 'Jefe de Maquinaria',
};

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

export function nextMondayIso(fromDate = new Date()): string {
  const d = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate()));
  const day = d.getUTCDay();
  const delta = day === 1 ? 0 : day === 0 ? 1 : 8 - day;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function addDaysIso(baseIso: string, days: number): string {
  const parsed = Date.parse(`${baseIso}T00:00:00Z`);
  const safeBase = Number.isNaN(parsed) ? Date.now() : parsed;
  return new Date(safeBase + days * 86_400_000).toISOString().slice(0, 10);
}

export function computeIsoWeekNumber(dateIso: string): number {
  const parsed = Date.parse(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(parsed)) return 1;
  const d = new Date(parsed);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.max(1, Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7));
}

function estimateConstraintRiskDays(
  category: ConstraintCategory,
  releaseStatus: ConstraintReleaseStatus,
  erp?: ErpCheckSnapshot,
): number {
  if (releaseStatus === 'LIBERADA') return 0;
  if (category === 'MATERIALES') {
    if (erp && (erp.shortageQty ?? 0) > 0) {
      return erp.poNumber ? 2 : 3;
    }
    return 2;
  }
  if (category === 'MANO_DE_OBRA') return 2;
  return 1;
}

function defaultTemplates(): ChecklistTemplate[] {
  const now = new Date().toISOString();
  return [
    {
      key: 'ceramica_bano',
      name: 'Instalación de cerámica en baño',
      keywords: ['ceramica', 'porcelanato', 'revestimiento', 'enchape'],
      defaultExecutionMode: 'POR_LA_CASA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_cer_1',
          category: 'MATERIALES',
          title: 'Cerámica / Porcelanato según presupuesto',
          detail: 'Verificar stock disponible en bodega ERP, lote/tono y despacho de OC.',
          materialQuery: 'porcelanato',
          defaultQty: 28,
          unit: 'm2',
          recommendedAction: 'CALL_SUPPLIER',
          defaultAutomationName: 'Consultar stock omnicanal y despacho de cerámica',
          defaultAutomationPrompt:
            'Confirmar stock disponible en bodega y fecha exacta de recepción de cerámica/porcelanato para iniciar instalación el lunes.',
          defaultChannels: ['WHATSAPP', 'CALL'],
          defaultExpectedFields: ['stock_disponible', 'fecha_llegada', 'lote_tono'],
          createdAt: now,
        },
        {
          id: 'tpl_cer_2',
          category: 'MATERIALES',
          title: 'Adhesivo / Pegamento cerámico y fragüe',
          detail: 'Confirmar stock en bodega de sacos de adhesivo, fragüe y separadores.',
          materialQuery: 'adhesivo',
          defaultQty: 12,
          unit: 'saco',
          recommendedAction: 'CALL_SUPPLIER',
          defaultAutomationName: 'Verificar adhesivo cerámico y fragüe con Bodega',
          defaultAutomationPrompt:
            'Consultar a Bodega disponibilidad de adhesivo cerámico y fragüe reservados para la partida.',
          defaultChannels: ['WHATSAPP', 'CALL'],
          defaultExpectedFields: ['sacos_disponibles', 'reserva_confirmada'],
          createdAt: now,
        },
        {
          id: 'tpl_cer_4',
          category: 'MANO_DE_OBRA',
          title: 'Personal / Cuadrilla de maestros ceramistas confirmada',
          detail: 'Confirmar reserva de maestros ceramistas y herramientas de corte para el lunes.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Reservar cuadrilla de maestros ceramistas',
          defaultAutomationPrompt:
            'Solicitar confirmación de dotación de maestros ceramistas asignados y herramientas de corte operativas para el lunes 08:00.',
          defaultChannels: ['WHATSAPP', 'CALL'],
          defaultExpectedFields: ['dotacion_confirmada', 'herramientas_ok'],
          createdAt: now,
        },
        {
          id: 'tpl_cer_5',
          category: 'SEGURIDAD',
          title: 'Charla HSE y permiso de uso de esmeril angular',
          detail: 'Validar registro firmado de inducción HSE y EPP específico de corte.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Validar inducción HSE y EPP con Prevencionista',
          defaultAutomationPrompt:
            'Confirmar con Prevención de Riesgos que los maestros cuenten con charla de uso de esmeril angular y EPP al día.',
          defaultChannels: ['WHATSAPP'],
          defaultExpectedFields: ['induccion_firmada', 'epp_verificado'],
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
          detail: 'Confirmar disponibilidad en bodega ERP y revisión sin fisuras.',
          materialQuery: 'wc',
          defaultQty: 12,
          unit: 'unidad',
          recommendedAction: 'CALL_SUPPLIER',
          defaultAutomationName: 'Seguimiento omnicanal stock y OC de WC sanitarios',
          defaultAutomationPrompt:
            'Consultar despacho pendiente de WC sanitarios y confirmar recepción en bodega antes del inicio semanal.',
          defaultChannels: ['WHATSAPP', 'CALL', 'EMAIL'],
          defaultExpectedFields: ['unidades_confirmadas', 'fecha_despacho'],
          createdAt: now,
        },
        {
          id: 'tpl_wc_3',
          category: 'MANO_DE_OBRA',
          title: 'Compromiso de subcontratista sanitario para inicio',
          detail: 'Confirmar cuadrilla sanitaria asignada para iniciar lunes a las 08:00.',
          recommendedAction: 'WHATSAPP_SUBCONTRACTOR',
          defaultAutomationName: 'Confirmar inicio y dotación con Subcontratista Sanitario',
          defaultAutomationPrompt:
            'Confirmar con el subcontratista sanitario que cuenta con maestros, sellos y herramientas listas para iniciar el lunes.',
          defaultChannels: ['WHATSAPP', 'CALL'],
          defaultExpectedFields: ['compromiso_inicio', 'cantidad_maestros'],
          createdAt: now,
        },
        {
          id: 'tpl_wc_4',
          category: 'TERRENO',
          title: 'Cancha liberada: cerámica instalada y fraguada',
          detail: 'Verificar recepción de cerámica previa y puntos de descarga despejados.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Confirmar liberación de cancha en terreno',
          defaultAutomationPrompt:
            'Verificar con Jefe de Terreno que los baños tengan cerámica fraguada y descargas despejadas para recibir WC.',
          defaultChannels: ['WHATSAPP'],
          defaultExpectedFields: ['cancha_liberada'],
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
          title: 'Kit Grifería monomando, sifón y espejo',
          detail: 'Verificar kit completo en bodega según especificación de terminaciones.',
          materialQuery: 'griferia',
          defaultQty: 6,
          unit: 'kit',
          recommendedAction: 'CALL_SUPPLIER',
          defaultAutomationName: 'Consultar stock de grifería y espejos en Bodega/Proveedor',
          defaultAutomationPrompt:
            'Confirmar disponibilidad de kits de grifería, sifones y espejos en bodega o fecha de entrega del proveedor.',
          defaultChannels: ['WHATSAPP', 'EMAIL'],
          defaultExpectedFields: ['kits_disponibles', 'fecha_entrega'],
          createdAt: now,
        },
        {
          id: 'tpl_gri_2',
          category: 'MANO_DE_OBRA',
          title: 'Maestro de terminaciones (Por la casa) asignado',
          detail: 'Confirmar reserva de maestro propio con RRHH / Jefe de Terreno.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Reservar maestro de terminaciones (Por la casa)',
          defaultAutomationPrompt:
            'Confirmar asignación de maestro de terminaciones propio para montaje de griferías y pruebas de presión.',
          defaultChannels: ['WHATSAPP'],
          defaultExpectedFields: ['maestro_asignado'],
          createdAt: now,
        },
      ],
    },
    {
      key: 'enfierradura_hormigon',
      name: 'Obra gruesa: Moldaje, Enfierradura y Hormigón',
      keywords: ['fierro', 'enfierradura', 'hormigon', 'losa', 'muro', 'moldaje', 'elevacion'],
      defaultExecutionMode: 'POR_LA_CASA',
      learnedCount: 0,
      items: [
        {
          id: 'tpl_og_1',
          category: 'MATERIALES',
          title: 'Acero A630S / Hormigón H30 según cubicación ERP',
          detail: 'Cruzar cubicación requerida con stock en bodega y OC vigente en ERP.',
          materialQuery: 'acero',
          defaultQty: 3000,
          unit: 'kg',
          recommendedAction: 'CALL_SUPPLIER',
          defaultAutomationName: 'Seguimiento despacho Acero / Hormigón con Proveedor',
          defaultAutomationPrompt:
            'Confirmar camión y horario exacto de despacho de acero/hormigón según orden de compra abierta.',
          defaultChannels: ['CALL', 'WHATSAPP', 'EMAIL'],
          defaultExpectedFields: ['fecha_despacho', 'tonelaje_confirmado'],
          createdAt: now,
        },
        {
          id: 'tpl_og_2',
          category: 'MANO_DE_OBRA',
          title: 'Cuadrilla de enfierradores / carpinteros y grúa reservada',
          detail: 'Verificar dotación completa y ventana de uso de grúa torre.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Coordinar cuadrilla de obra gruesa y ventana de grúa',
          defaultAutomationPrompt:
            'Confirmar con Jefe de Terreno dotación de cuadrilla y reserva de grúa torre sin traslape de pisos.',
          defaultChannels: ['WHATSAPP', 'CALL'],
          defaultExpectedFields: ['cuadrilla_ok', 'ventana_grua_ok'],
          createdAt: now,
        },
        {
          id: 'tpl_og_3',
          category: 'SEGURIDAD',
          title: 'Permiso de trabajo en altura, barandas y recepción ITO',
          detail: 'Verificar barandas perimetrales, líneas de vida y aviso previo a ITO.',
          recommendedAction: 'CALL_FIELD_CHIEF',
          defaultAutomationName: 'Validar protocolo trabajo en altura y citación ITO',
          defaultAutomationPrompt:
            'Confirmar revisión de barandas perimetrales con HSE y hora de recepción con ITO.',
          defaultChannels: ['WHATSAPP'],
          defaultExpectedFields: ['permiso_altura_ok', 'hora_ito'],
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
    candidates.push({
      category: 'ARQUITECTURA',
      title: 'Definir tipo/modelo de cerámica, partida de arranque y color de fragüe',
      detail:
        'Confirmar especificación exacta de cerámica y tono de fragüe con arquitectura antes de instalar.',
      recommendedAction: 'CALL_FIELD_CHIEF',
    });
  } else if (norm.includes('wc') || norm.includes('vanitorio') || norm.includes('sanitar')) {
    candidates.push({
      category: 'ARQUITECTURA',
      title: 'Validar cotas de montaje de vanitorio y eje de descarga sanitaria',
      detail: 'Confirmar plano sanitario vigente y protección de piso recién instalado.',
      recommendedAction: 'CALL_FIELD_CHIEF',
    });
  } else if (norm.includes('grifer') || norm.includes('sifon') || norm.includes('espejo')) {
    candidates.push({
      category: 'TERRENO',
      title: 'Prueba de presión de red y verificación de ausencia de filtraciones',
      detail: 'Asegurar llave de paso operativa y prueba de estanqueidad previa.',
      recommendedAction: 'WHATSAPP_FIELD_CHIEF',
    });
  } else {
    candidates.push(
      {
        category: 'MANO_DE_OBRA',
        title:
          executionMode === 'SUBCONTRATISTA'
            ? 'Confirmar compromiso, dotación y herramientas del subcontratista'
            : 'Confirmar reserva de cuadrilla propia con RRHH / Jefe de Terreno',
        detail: 'Validar disponibilidad completa de personal antes del inicio de la semana.',
        recommendedAction:
          executionMode === 'SUBCONTRATISTA' ? 'WHATSAPP_SUBCONTRACTOR' : 'CALL_FIELD_CHIEF',
      },
      {
        category: 'ARQUITECTURA',
        title: 'Confirmar planos vigentes y definiciones técnicas de la partida',
        detail: 'Verificar que no existan RDI abiertas que detengan la ejecución en terreno.',
        recommendedAction: 'CALL_FIELD_CHIEF',
      },
    );
  }

  return candidates.filter(
    (c) => !existingNorm.some((e) => e.includes(normalizeText(c.title).slice(0, 18))),
  );
}

@Injectable()
export class LookaheadService {
  private readonly logger = new Logger(LookaheadService.name);
  private fallbackStore: PersistedLookaheadStore = {
    plans: [],
    templatesByTenant: {},
  };
  private readonly storagePath: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiService: AiService,
    private readonly governance: GovernanceService,
    private readonly voiceService: VoiceService,
    private readonly whatsappService: WhatsappService,
    @Optional() private readonly erpService?: ErpService,
    @Optional() private readonly emailChannel?: EmailChannelService,
    @Optional() private readonly realtimeEvents?: RealtimeEventsService,
  ) {
    this.storagePath =
      process.env.LOOKAHEAD_LOG_PATH ||
      path.join(
        path.dirname(
          process.env.VOICE_LOG_PATH || path.join(process.cwd(), 'data', 'voice-calls-log.json'),
        ),
        'lookahead-plans.json',
      );
    this.loadFallbackFromDisk();
  }

  private get hasPrismaLookahead(): boolean {
    return Boolean(
      this.prisma &&
        typeof (this.prisma as unknown as { lookaheadPlan?: { findMany?: unknown } }).lookaheadPlan
          ?.findMany === 'function',
    );
  }

  private loadFallbackFromDisk() {
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedLookaheadStore;
        if (parsed && Array.isArray(parsed.plans)) {
          this.fallbackStore = {
            plans: parsed.plans.slice(0, 50),
            templatesByTenant: parsed.templatesByTenant || {},
          };
        }
      }
    } catch (err) {
      this.logger.warn(`No se pudo leer cache local lookahead: ${err instanceof Error ? err.message : ''}`);
    }
  }

  private persistFallbackToDisk() {
    try {
      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(this.fallbackStore, null, 2),
        'utf-8',
      );
    } catch {
      // ignore disk write errors in read-only environments
    }
  }

  private async ensureTemplatesForTenant(tenantId: string): Promise<ChecklistTemplate[]> {
    if (!this.hasPrismaLookahead) {
      if (!this.fallbackStore.templatesByTenant[tenantId]) {
        this.fallbackStore.templatesByTenant[tenantId] = defaultTemplates();
        this.persistFallbackToDisk();
      }
      return this.fallbackStore.templatesByTenant[tenantId];
    }

    const rows = await this.prisma.lookaheadTemplate.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
    });

    if (rows.length > 0) {
      return rows.map((r) => ({
        key: r.key,
        name: r.name,
        keywords: Array.isArray(r.keywordsJson) ? (r.keywordsJson as string[]) : [],
        defaultExecutionMode:
          r.defaultExecutionMode === 'POR_LA_CASA' ? 'POR_LA_CASA' : 'SUBCONTRATISTA',
        items: Array.isArray(r.itemsJson) ? (r.itemsJson as unknown as ChecklistTemplateItem[]) : [],
        learnedCount: r.learnedCount,
      }));
    }

    const seeded = defaultTemplates();
    await this.prisma.lookaheadTemplate.createMany({
      data: seeded.map((tpl) => ({
        tenantId,
        key: tpl.key,
        name: tpl.name,
        keywordsJson: tpl.keywords as unknown as Prisma.InputJsonValue,
        defaultExecutionMode: tpl.defaultExecutionMode,
        itemsJson: tpl.items as unknown as Prisma.InputJsonValue,
        learnedCount: tpl.learnedCount,
      })),
      skipDuplicates: true,
    });
    return seeded;
  }

  private async saveTemplateForTenant(tenantId: string, tpl: ChecklistTemplate): Promise<void> {
    if (!this.hasPrismaLookahead) {
      const list = await this.ensureTemplatesForTenant(tenantId);
      const idx = list.findIndex((t) => t.key === tpl.key);
      if (idx >= 0) list[idx] = tpl;
      else list.push(tpl);
      this.persistFallbackToDisk();
      return;
    }

    await this.prisma.lookaheadTemplate.upsert({
      where: { tenantId_key: { tenantId, key: tpl.key } },
      update: {
        name: tpl.name,
        keywordsJson: tpl.keywords as unknown as Prisma.InputJsonValue,
        defaultExecutionMode: tpl.defaultExecutionMode,
        itemsJson: tpl.items as unknown as Prisma.InputJsonValue,
        learnedCount: tpl.learnedCount,
      },
      create: {
        tenantId,
        key: tpl.key,
        name: tpl.name,
        keywordsJson: tpl.keywords as unknown as Prisma.InputJsonValue,
        defaultExecutionMode: tpl.defaultExecutionMode,
        itemsJson: tpl.items as unknown as Prisma.InputJsonValue,
        learnedCount: tpl.learnedCount,
      },
    });
  }

  async listTemplates(ctx: AuthUserContext): Promise<ChecklistTemplate[]> {
    return this.ensureTemplatesForTenant(ctx.tenantId);
  }

  private mapRowToPlanRecord(
    row: {
      id: string;
      tenantId: string;
      projectId: string;
      buildingId: string | null;
      buildingName: string | null;
      title: string;
      sourceFilename: string;
      startDate: string;
      endDate: string;
      startWeekNumber: number;
      endWeekNumber: number;
      horizonWeeks: number;
      status: string;
      uploadedBy: string;
      erpSummaryJson: Prisma.JsonValue;
      tasksJson: Prisma.JsonValue;
      createdAt: Date;
    },
    projectMeta?: { name: string; code: string },
  ): LookaheadPlanRecord {
    const tasks = Array.isArray(row.tasksJson)
      ? (row.tasksJson as unknown as LookaheadTask[])
      : [];
    return {
      id: row.id,
      tenantId: row.tenantId,
      projectId: row.projectId,
      projectName: projectMeta?.name || 'Obra',
      projectCode: projectMeta?.code || 'OBRA',
      buildingId: row.buildingId,
      buildingName: row.buildingName,
      title: row.title,
      sourceFilename: row.sourceFilename,
      startDate: row.startDate,
      endDate: row.endDate,
      startWeekNumber: row.startWeekNumber,
      endWeekNumber: row.endWeekNumber,
      horizonWeeks: row.horizonWeeks,
      status: (row.status as LookaheadPlanStatus) || 'DRAFT',
      uploadedBy: row.uploadedBy,
      uploadedAt: row.createdAt.toISOString(),
      erpSummary: row.erpSummaryJson as unknown as ErpProjectSummary,
      tasks: tasks.map((t) => ({
        ...t,
        calendarWeekNumber: t.calendarWeekNumber || row.startWeekNumber + (t.weekNumber - 1),
        completionStatus: t.completionStatus || 'PENDING',
        riskDays: t.riskDays ?? 0,
        riskClp: t.riskClp ?? 0,
        automations: Array.isArray(t.automations) ? t.automations : [],
        constraints: Array.isArray(t.constraints) ? t.constraints : [],
      })),
    };
  }

  private async savePlanRecord(record: LookaheadPlanRecord, isNew = false): Promise<LookaheadPlanRecord> {
    if (!this.hasPrismaLookahead) {
      const idx = this.fallbackStore.plans.findIndex((p) => p.id === record.id);
      if (idx >= 0) this.fallbackStore.plans[idx] = record;
      else this.fallbackStore.plans.unshift(record);
      this.persistFallbackToDisk();
      return record;
    }

    if (isNew) {
      const created = await this.prisma.lookaheadPlan.create({
        data: {
          id: record.id,
          tenantId: record.tenantId,
          projectId: record.projectId,
          buildingId: record.buildingId,
          buildingName: record.buildingName,
          title: record.title,
          sourceFilename: record.sourceFilename,
          startDate: record.startDate,
          endDate: record.endDate,
          startWeekNumber: record.startWeekNumber,
          endWeekNumber: record.endWeekNumber,
          horizonWeeks: record.horizonWeeks,
          status: record.status,
          uploadedBy: record.uploadedBy,
          erpSummaryJson: record.erpSummary as unknown as Prisma.InputJsonValue,
          tasksJson: record.tasks as unknown as Prisma.InputJsonValue,
        },
        include: { project: { select: { name: true, code: true } } },
      });
      return this.mapRowToPlanRecord(created, created.project);
    }

    const updated = await this.prisma.lookaheadPlan.update({
      where: { tenantId_id: { tenantId: record.tenantId, id: record.id } },
      data: {
        title: record.title,
        buildingId: record.buildingId,
        buildingName: record.buildingName,
        startDate: record.startDate,
        endDate: record.endDate,
        startWeekNumber: record.startWeekNumber,
        endWeekNumber: record.endWeekNumber,
        horizonWeeks: record.horizonWeeks,
        status: record.status,
        erpSummaryJson: record.erpSummary as unknown as Prisma.InputJsonValue,
        tasksJson: record.tasks as unknown as Prisma.InputJsonValue,
      },
      include: { project: { select: { name: true, code: true } } },
    });
    return this.mapRowToPlanRecord(updated, updated.project);
  }

  private async syncLiveMissionsIntoPlan(
    tenantId: string,
    plan: LookaheadPlanRecord,
  ): Promise<LookaheadPlanRecord> {
    if (!this.prisma?.agentMission?.findMany) return plan;

    const missionIds = plan.tasks
      .flatMap((t) => t.automations.map((a) => a.linkedMissionId))
      .filter((id): id is string => Boolean(id));

    if (missionIds.length === 0) return plan;

    const missions = await this.prisma.agentMission.findMany({
      where: { tenantId, id: { in: missionIds } },
      include: { attempts: { orderBy: { createdAt: 'desc' }, take: 3 } },
    });
    if (missions.length === 0) return plan;

    const byId = new Map(missions.map((m) => [m.id, m]));
    let mutated = false;

    for (const task of plan.tasks) {
      for (const auto of task.automations) {
        if (!auto.linkedMissionId) continue;
        const m = byId.get(auto.linkedMissionId);
        if (!m) continue;

        const mappedStatus: TaskAutomationStatus =
          m.status === 'ACHIEVED'
            ? 'ACHIEVED'
            : m.status === 'ESCALATED'
              ? 'ESCALATED'
              : m.status === 'WAITING_REPLY'
                ? 'WAITING_REPLY'
                : 'IN_PROGRESS';

        const latestReply = m.attempts.find((a) => a.responseSummary)?.responseSummary || undefined;
        if (
          auto.status !== mappedStatus ||
          (m.outcomeSummary && auto.lastOutcome !== m.outcomeSummary) ||
          (latestReply && auto.lastReplyText !== latestReply)
        ) {
          auto.status = mappedStatus;
          if (m.outcomeSummary) auto.lastOutcome = m.outcomeSummary;
          if (latestReply) auto.lastReplyText = latestReply;
          mutated = true;
        }
      }
    }

    if (mutated) {
      await this.savePlanRecord(plan, false).catch(() => undefined);
    }
    return plan;
  }

  async listPlans(
    ctx: AuthUserContext,
    projectId?: string,
    buildingId?: string,
  ): Promise<LookaheadPlanRecord[]> {
    if (!this.hasPrismaLookahead) {
      return this.fallbackStore.plans.filter(
        (p) =>
          p.tenantId === ctx.tenantId &&
          (!projectId || p.projectId === projectId) &&
          (!buildingId || p.buildingId === buildingId || p.buildingId === null),
      );
    }

    let includeNullBuilding = false;
    if (projectId && buildingId) {
      const firstBuilding = await this.prisma.projectBuilding.findFirst({
        where: { tenantId: ctx.tenantId, projectId },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      includeNullBuilding = firstBuilding?.id === buildingId;
    }

    const rows = await this.prisma.lookaheadPlan.findMany({
      where: {
        tenantId: ctx.tenantId,
        ...(projectId ? { projectId } : {}),
        ...(buildingId
          ? includeNullBuilding
            ? { OR: [{ buildingId }, { buildingId: null }] }
            : { buildingId }
          : {}),
      },
      include: { project: { select: { name: true, code: true } } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    const mapped = rows.map((r) => this.mapRowToPlanRecord(r, r.project));
    if (mapped[0]) {
      mapped[0] = await this.syncLiveMissionsIntoPlan(ctx.tenantId, mapped[0]);
    }
    return mapped;
  }

  async getPlanById(ctx: AuthUserContext, planId: string): Promise<LookaheadPlanRecord> {
    if (!this.hasPrismaLookahead) {
      const found = this.fallbackStore.plans.find(
        (p) => p.id === planId && p.tenantId === ctx.tenantId,
      );
      if (!found) throw new NotFoundException('Planificación no encontrada.');
      return found;
    }

    const row = await this.prisma.lookaheadPlan.findFirst({
      where: { id: planId, tenantId: ctx.tenantId },
      include: { project: { select: { name: true, code: true } } },
    });
    if (!row) throw new NotFoundException('Planificación no encontrada.');
    const plan = this.mapRowToPlanRecord(row, row.project);
    return this.syncLiveMissionsIntoPlan(ctx.tenantId, plan);
  }

  async getDirectory(ctx: AuthUserContext, projectId: string): Promise<LookaheadDirectoryResponse> {
    const erpCtx = await this.getErpContext(ctx, projectId);
    const roles: LookaheadDirectoryResponse['roles'] = [];

    for (const [roleKey, roleLabel] of Object.entries(ROLE_LABELS_ES)) {
      const matchedUser =
        erpCtx.users.find((u) => u.projectRoles.some((r) => r.role === roleKey)) ||
        erpCtx.users[0];
      roles.push({
        role: roleKey,
        roleLabel,
        userId: matchedUser?.id,
        userName: matchedUser?.fullName || roleLabel,
        phone: matchedUser?.phone || undefined,
        email: matchedUser?.email,
      });
    }

    const contacts: LookaheadDirectoryResponse['contacts'] = erpCtx.contacts.map((c) => ({
      id: c.id,
      name: c.name,
      company: c.company,
      contactType: c.contactType,
      roleLabel: c.roleLabel || (c.contactType === 'SUBCONTRACTOR' ? 'Subcontratista' : 'Proveedor'),
      phone: c.phone,
      email: c.email,
      preferredChannel:
        c.preferredChannel === 'CALL' || c.preferredChannel === 'EMAIL'
          ? c.preferredChannel
          : 'WHATSAPP',
    }));

    return { roles, contacts };
  }

  getSampleCsvContent(startDate?: string): { filename: string; csv: string } {
    const base = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : nextMondayIso();
    const w1End = addDaysIso(base, 4);
    const w2Start = addDaysIso(base, 7);
    const w2End = addDaysIso(base, 11);
    const w3Start = addDaysIso(base, 14);
    const w3End = addDaysIso(base, 18);

    const lines = [
      'semana,wbs,tarea,zona,fecha_inicio,fecha_fin,modalidad,material,cantidad,unidad',
      `1,ED-S1-01,Instalar cerámica en baño (piso y muros),Piso 3 · Baños Tipo,${base},${w1End},Por la casa,Porcelanato Rectificado 60x60 cm,28,m2`,
      `1,ED-S1-02,Moldaje y enfierradura elevaciones eje C,Piso 5 · Sector Norte,${base},${w1End},Por la casa,Acero A630S,3200,kg`,
      `2,ED-S2-01,Instalar WC y mueble vanitorio,Piso 3 · Baños Tipo,${w2Start},${w2End},Subcontratista,WC Sanitario,20,unidad`,
      `3,ED-S3-01,Instalar grifería sifón y espejo,Piso 3 · Baños Tipo,${w3Start},${w3End},Por la casa,Kit Grifería Monomando,6,kit`,
    ];
    return {
      filename: 'plantilla-planificacion-3-semanas.csv',
      csv: lines.join('\n'),
    };
  }

  private async getErpContext(ctx: AuthUserContext, projectId: string) {
    const tenantId = ctx.tenantId;
    const [project, prismaResources, budgetAccounts, contacts, users] = await Promise.all([
      this.prisma.project.findFirst({
        where: { id: projectId, tenantId },
        include: { buildings: { orderBy: { createdAt: 'asc' } } },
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
      try {
        const snap = await this.erpService.projectSnapshot(ctx, project);
        if (snap) {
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
      } catch {
        // Fallback silently to Prisma ERP tables when external ERP is offline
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
      connected: true,
      systemName: liveErpConnected
        ? `${liveErpName || 'Cordillera ERP'} (Conectado)`
        : 'ERP Obra · Bodega & Presupuesto',
      lastSyncedAt: new Date().toISOString(),
      materialsBudgetClp,
      materialsAvailableClp,
      subcontractsBudgetClp: Math.round(subBudget?.budgetClp || 0),
      skuCount: resources.length,
      openPoCount,
    };

    return { project, resources, budgetAccounts, contacts, users, erpSummary };
  }

  private resolveBuilding(
    project: { buildings: Array<{ id: string; name: string; code: string }> },
    buildingId?: string,
  ): { id: string | null; name: string | null } {
    if (buildingId) {
      const matched = project.buildings.find((b) => b.id === buildingId);
      if (!matched) {
        throw new BadRequestException('El edificio seleccionado no pertenece a esta obra.');
      }
      return { id: matched.id, name: matched.name };
    }
    const first = project.buildings[0];
    return first ? { id: first.id, name: first.name } : { id: null, name: null };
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
        summary: 'Sin cruce directo en bodega ERP; requiere confirmación.',
      };
    }

    const q = normalizeText(query);
    const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
    const matchedRes = resources.find((r) => {
      const rn = normalizeText(`${r.name} ${r.sku}`);
      return (
        rn.includes(q) ||
        tokens.some((tok) => rn.includes(tok)) ||
        (q.includes('ceram') && (rn.includes('porcelan') || rn.includes('ceram'))) ||
        ((q.includes('wc') || q.includes('sanitar')) &&
          (rn.includes('sanitar') || rn.includes('wc') || rn.includes('san-wc'))) ||
        (q.includes('pegamento') && rn.includes('adhesiv'))
      );
    });

    if (!matchedRes) {
      return {
        matched: false,
        requiredQty,
        unit: unit || 'unidad',
        budgetAccountLabel: '01 · Materiales',
        budgetRemainingClp: materialsAvailableClp,
        summary: `Sin stock registrado en bodega ERP para "${query}" (Presupuesto disponible Materiales: $${materialsAvailableClp.toLocaleString('es-CL')}).`,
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
        ? `Stock verificado en ERP (${availableQty} ${matchedRes.unit} disponibles vs ${req} ${matchedRes.unit} requeridos · SKU ${matchedRes.sku}).`
        : openPo
          ? `Faltan ${shortageQty} ${matchedRes.unit} en bodega (${availableQty}/${req}). Orden abierta ${openPo.poNumber} con ${openPo.supplierName} (${openPo.remainingQty} ${matchedRes.unit} pendientes).`
          : `Faltan ${shortageQty} ${matchedRes.unit} en bodega (${availableQty}/${req}) y sin OC abierta en ERP.`;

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

  private buildDefaultAutomationForConstraint(params: {
    taskName: string;
    executionMode: ExecutionMode;
    constraint: LookaheadConstraintItem;
    tplItem?: ChecklistTemplateItem;
    erpCtx: Awaited<ReturnType<LookaheadService['getErpContext']>>;
  }): TaskAutomation | null {
    const { taskName, executionMode, constraint, tplItem, erpCtx } = params;
    // Satisfied restrictions do not require an automation proposal
    if (constraint.releaseStatus === 'LIBERADA') {
      return null;
    }

    const now = new Date().toISOString();
    const fieldChief =
      erpCtx.users.find((u) =>
        u.projectRoles.some((r) => r.role === 'FIELD_CHIEF' || r.role === 'SITE_CHIEF'),
      ) || erpCtx.users[0];
    const warehouseKeeper =
      erpCtx.users.find((u) => u.projectRoles.some((r) => r.role === 'WAREHOUSE_KEEPER')) ||
      fieldChief;
    const hseOfficer =
      erpCtx.users.find((u) => u.projectRoles.some((r) => r.role === 'HSE_OFFICER')) ||
      fieldChief;
    const bimCoord =
      erpCtx.users.find((u) => u.projectRoles.some((r) => r.role === 'BIM_COORDINATOR')) ||
      fieldChief;

    const supplierContact =
      (constraint.erp?.supplierName &&
        erpCtx.contacts.find(
          (c) =>
            normalizeText(c.company || '').includes(normalizeText(constraint.erp!.supplierName!)) ||
            normalizeText(c.erpSupplierMatch || '').includes(
              normalizeText(constraint.erp!.supplierName!),
            ),
        )) ||
      erpCtx.contacts.find((c) => c.contactType === 'SUPPLIER');

    const subContact =
      erpCtx.contacts.find((c) => c.contactType === 'SUBCONTRACTOR') || supplierContact;

    let targetType: 'ROLE' | 'CONTACT' = 'ROLE';
    let targetRole: string | undefined = 'FIELD_CHIEF';
    let targetContactId: string | undefined;
    let targetName = fieldChief?.fullName || 'Jefe de Terreno';
    let targetRoleLabel = 'Jefe de Terreno';
    let targetPhone = fieldChief?.phone || undefined;
    let targetEmail = fieldChief?.email || undefined;
    let channels: TaskAutomationChannel[] = tplItem?.defaultChannels || ['WHATSAPP', 'CALL'];
    let name = tplItem?.defaultAutomationName || `Destrabar: ${constraint.title}`;
    let objectivePrompt =
      tplItem?.defaultAutomationPrompt ||
      `Gestionar y confirmar liberación de "${constraint.title}" para la tarea "${taskName}".`;
    let expectedFields = tplItem?.defaultExpectedFields || ['confirmacion', 'fecha_compromiso'];

    if (constraint.category === 'MATERIALES') {
      if (constraint.erp?.poNumber && supplierContact) {
        targetType = 'CONTACT';
        targetRole = undefined;
        targetContactId = supplierContact.id;
        targetName = supplierContact.name;
        targetRoleLabel = supplierContact.company
          ? `Proveedor · ${supplierContact.company}`
          : 'Proveedor ERP';
        targetPhone = supplierContact.phone || undefined;
        targetEmail = supplierContact.email || undefined;
        name =
          tplItem?.defaultAutomationName ||
          `Seguimiento omnicanal despacho ${constraint.erp.poNumber}`;
        objectivePrompt = `Confirmar despacho urgente de ${constraint.erp.shortageQty || constraint.requiredQty || ''} ${constraint.erp.unit || ''} (${constraint.erp.resourceName || constraint.title}, ${constraint.erp.poNumber}) para la partida "${taskName}".`;
        channels = ['WHATSAPP', 'CALL', 'EMAIL'];
        expectedFields = ['fecha_despacho', 'cantidad_confirmada'];
      } else {
        targetType = 'ROLE';
        targetRole = 'WAREHOUSE_KEEPER';
        targetName = warehouseKeeper?.fullName || 'Bodega de Obra';
        targetRoleLabel = 'Bodeguero / Adquisiciones';
        targetPhone = warehouseKeeper?.phone || undefined;
        targetEmail = warehouseKeeper?.email || undefined;
        name = tplItem?.defaultAutomationName || `Consultar stock y compra a Bodega`;
        objectivePrompt = `Verificar disponibilidad o gestionar compra urgente de "${constraint.title}" para "${taskName}". ${constraint.erp?.summary || ''}`.trim();
        channels = ['WHATSAPP', 'CALL'];
        expectedFields = ['stock_disponible', 'accion_abastecimiento'];
      }
    } else if (constraint.category === 'MANO_DE_OBRA') {
      if (executionMode === 'SUBCONTRATISTA' && subContact) {
        targetType = 'CONTACT';
        targetRole = undefined;
        targetContactId = subContact.id;
        targetName = subContact.name;
        targetRoleLabel = subContact.company
          ? `Subcontratista · ${subContact.company}`
          : 'Subcontratista';
        targetPhone = subContact.phone || undefined;
        targetEmail = subContact.email || undefined;
        name = `Confirmar cuadrilla y compromiso con Subcontratista`;
        objectivePrompt = `Confirmar que el subcontratista tiene maestros, materiales propios y herramientas listos para iniciar "${taskName}" según fecha planificada.`;
        channels = ['WHATSAPP', 'CALL'];
        expectedFields = ['compromiso_inicio', 'dotacion_maestros'];
      } else {
        targetType = 'ROLE';
        targetRole = 'FIELD_CHIEF';
        targetName = fieldChief?.fullName || 'RRHH / Jefe de Terreno';
        targetRoleLabel = 'RRHH / Jefe de Terreno';
        name = `Reservar personal propio para "${taskName}"`;
        objectivePrompt = `Solicitar reserva y asignación de personal/maestros por la casa para ejecutar "${taskName}".`;
        channels = ['WHATSAPP', 'CALL'];
        expectedFields = ['personal_reservado', 'cuadrilla_asignada'];
      }
    } else if (constraint.category === 'SEGURIDAD') {
      targetType = 'ROLE';
      targetRole = 'HSE_OFFICER';
      targetName = hseOfficer?.fullName || 'Prevencionista HSE';
      targetRoleLabel = 'Prevencionista de Riesgos (HSE)';
      targetPhone = hseOfficer?.phone || undefined;
      targetEmail = hseOfficer?.email || undefined;
      channels = ['WHATSAPP'];
      expectedFields = ['induccion_ok', 'permiso_firmado'];
    } else if (constraint.category === 'ARQUITECTURA') {
      targetType = 'ROLE';
      targetRole = 'BIM_COORDINATOR';
      targetName = bimCoord?.fullName || 'Oficina Técnica / Arquitectura';
      targetRoleLabel = 'Coordinador Técnico / Arquitectura';
      targetPhone = bimCoord?.phone || undefined;
      targetEmail = bimCoord?.email || undefined;
      channels = ['WHATSAPP', 'EMAIL'];
      expectedFields = ['especificacion_confirmada', 'plano_vigente'];
    }

    return {
      id: makeId('aut'),
      constraintId: constraint.id,
      origin: constraint.origin === 'AI_SUGGESTED' ? 'AI_GENERATED' : 'TEMPLATE',
      name,
      description: `Automatización de planificación vinculada a "${constraint.title}"`,
      enabled: true,
      executionOwner: 'AGENT',
      channels,
      targetType,
      targetRole,
      targetContactId,
      targetName,
      targetRoleLabel,
      targetPhone,
      targetEmail,
      objectivePrompt,
      expectedFields,
      schedulePolicy: 'ON_PLAN_ACTIVATE',
      status: 'READY',
      updatedAt: now,
    };
  }

  private recomputeTaskRisk(task: LookaheadTask, siteFixedDailyClp: number) {
    const activeUnsatisfied = task.constraints.filter(
      (c) => c.approvalStatus !== 'REJECTED' && c.releaseStatus !== 'LIBERADA',
    );
    const maxRiskDays = activeUnsatisfied.reduce(
      (max, c) => Math.max(max, c.riskDays || 0),
      0,
    );
    task.riskDays = maxRiskDays;
    task.riskClp = maxRiskDays * siteFixedDailyClp;
  }

  private async buildTaskWithChecklist(
    tenantId: string,
    raw: {
      wbsCode: string;
      weekNumber: number;
      calendarWeekNumber: number;
      name: string;
      zone: string;
      plannedStart: string;
      plannedEnd: string;
      executionMode?: ExecutionMode;
      materialHint?: string;
      qtyHint?: number;
      unitHint?: string;
    },
    erpCtx: Awaited<ReturnType<LookaheadService['getErpContext']>>,
  ): Promise<LookaheadTask> {
    const templates = await this.ensureTemplatesForTenant(tenantId);
    const matchedTemplate = this.findMatchingTemplate(templates, raw.name);
    const executionMode: ExecutionMode =
      raw.executionMode || matchedTemplate?.defaultExecutionMode || 'POR_LA_CASA';

    const subcontractor =
      erpCtx.contacts.find((c) => c.contactType === 'SUBCONTRACTOR') || erpCtx.contacts[0];

    const now = new Date().toISOString();
    const dailyClp = erpCtx.project.siteFixedDailyClp || 1_200_000;
    const constraints: LookaheadConstraintItem[] = [];
    const automations: TaskAutomation[] = [];

    // Subcontracted tasks focus on subcontractor readiness unless material is explicitly required in-house
    if (matchedTemplate) {
      for (const tplItem of matchedTemplate.items) {
        if (executionMode === 'SUBCONTRATISTA' && tplItem.category === 'MATERIALES' && !raw.materialHint) {
          continue;
        }
        const isMaterial = tplItem.category === 'MATERIALES';
        const isPrimaryTemplateMaterial = tplItem.id === matchedTemplate.items[0]?.id;
        const erp = isMaterial
          ? this.matchErpForConstraint(
              tplItem.materialQuery || raw.materialHint,
              (isPrimaryTemplateMaterial ? raw.qtyHint : undefined) || tplItem.defaultQty,
              (isPrimaryTemplateMaterial ? raw.unitHint : undefined) || tplItem.unit,
              erpCtx.resources,
              erpCtx.erpSummary.materialsAvailableClp,
            )
          : undefined;

        let releaseStatus: ConstraintReleaseStatus = 'BLOQUEADA';
        if (erp) {
          releaseStatus =
            erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA';
        }

        const riskDays = estimateConstraintRiskDays(tplItem.category, releaseStatus, erp);
        const recommendedAction: UnblockActionType =
          tplItem.category === 'MANO_DE_OBRA'
            ? executionMode === 'SUBCONTRATISTA'
              ? 'WHATSAPP_SUBCONTRACTOR'
              : 'CALL_FIELD_CHIEF'
            : erp && erp.matched && (erp.shortageQty ?? 0) > 0
              ? 'CALL_SUPPLIER'
              : tplItem.recommendedAction;

        const cst: LookaheadConstraintItem = {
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
          materialQuery: tplItem.materialQuery || raw.materialHint,
          requiredQty: (isPrimaryTemplateMaterial ? raw.qtyHint : undefined) || tplItem.defaultQty,
          unit: (isPrimaryTemplateMaterial ? raw.unitHint : undefined) || tplItem.unit,
          riskDays,
          riskClp: riskDays * dailyClp,
          recommendedAction,
          erp,
          automationLogs: [],
          updatedAt: now,
        };

        const auto = this.buildDefaultAutomationForConstraint({
          taskName: raw.name,
          executionMode,
          constraint: cst,
          tplItem,
          erpCtx,
        });
        if (auto) {
          cst.automationId = auto.id;
          automations.push(auto);
        }
        constraints.push(cst);
      }
    } else if (raw.materialHint && executionMode === 'POR_LA_CASA') {
      const erp = this.matchErpForConstraint(
        raw.materialHint,
        raw.qtyHint || 1,
        raw.unitHint || 'unidad',
        erpCtx.resources,
        erpCtx.erpSummary.materialsAvailableClp,
      );
      const releaseStatus: ConstraintReleaseStatus =
        erp.matched && (erp.shortageQty ?? 0) <= 0 ? 'LIBERADA' : 'BLOQUEADA';
      const riskDays = estimateConstraintRiskDays('MATERIALES', releaseStatus, erp);

      const cst: LookaheadConstraintItem = {
        id: makeId('cst'),
        category: 'MATERIALES',
        title: `Stock en bodega ERP: ${raw.materialHint}`,
        detail: 'Verificación automática de existencias en bodega y órdenes de compra abiertas.',
        origin: 'TEMPLATE',
        approvalStatus: 'APPROVED',
        releaseStatus,
        materialQuery: raw.materialHint,
        requiredQty: raw.qtyHint || 1,
        unit: raw.unitHint || 'unidad',
        riskDays,
        riskClp: riskDays * dailyClp,
        recommendedAction: releaseStatus === 'LIBERADA' ? 'MARK_RELEASED' : 'CALL_SUPPLIER',
        erp,
        automationLogs: [],
        updatedAt: now,
      };
      const auto = this.buildDefaultAutomationForConstraint({
        taskName: raw.name,
        executionMode,
        constraint: cst,
        erpCtx,
      });
      if (auto) {
        cst.automationId = auto.id;
        automations.push(auto);
      }
      constraints.push(cst);
    }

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

    for (const sug of aiSuggestions.slice(0, 2)) {
      const riskDays = estimateConstraintRiskDays(sug.category, 'BLOQUEADA');
      const cst: LookaheadConstraintItem = {
        id: makeId('ai'),
        category: sug.category,
        title: sug.title,
        detail: sug.detail,
        origin: 'AI_SUGGESTED',
        approvalStatus: 'APPROVED',
        releaseStatus: 'BLOQUEADA',
        riskDays,
        riskClp: riskDays * dailyClp,
        recommendedAction: sug.recommendedAction,
        automationLogs: [],
        updatedAt: now,
      };
      const auto = this.buildDefaultAutomationForConstraint({
        taskName: raw.name,
        executionMode,
        constraint: cst,
        erpCtx,
      });
      if (auto) {
        cst.automationId = auto.id;
        automations.push(auto);
      }
      constraints.push(cst);
    }

    const task: LookaheadTask = {
      id: makeId('tsk'),
      wbsCode: raw.wbsCode,
      weekNumber: raw.weekNumber,
      calendarWeekNumber: raw.calendarWeekNumber,
      name: raw.name,
      zone: raw.zone,
      plannedStart: raw.plannedStart,
      plannedEnd: raw.plannedEnd,
      executionMode,
      completionStatus: 'PENDING',
      riskDays: 0,
      riskClp: 0,
      subcontractorName: subcontractor?.name,
      subcontractorPhone: subcontractor?.phone || undefined,
      templateKey: matchedTemplate?.key,
      templateMatched: Boolean(matchedTemplate),
      constraints,
      automations,
    };
    this.recomputeTaskRisk(task, dailyClp);
    return task;
  }

  async createBathroomDemoPlan(
    ctx: AuthUserContext,
    projectId: string,
    options?: { buildingId?: string; startDate?: string; endDate?: string; title?: string },
  ): Promise<LookaheadPlanRecord> {
    const erpCtx = await this.getErpContext(ctx, projectId);
    const building = this.resolveBuilding(erpCtx.project, options?.buildingId);
    const startDate =
      options?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(options.startDate)
        ? options.startDate
        : nextMondayIso();
    const horizonWeeks = 3;
    const endDate =
      options?.endDate && /^\d{4}-\d{2}-\d{2}$/.test(options.endDate)
        ? options.endDate
        : addDaysIso(startDate, horizonWeeks * 7 - 1);
    const startWeekNumber = computeIsoWeekNumber(startDate);
    const endWeekNumber = startWeekNumber + horizonWeeks - 1;

    const demoRows = [
      {
        wbsCode: 'ED-S1-01',
        weekNumber: 1,
        calendarWeekNumber: startWeekNumber,
        name: 'Instalar cerámica en baño (piso y muros)',
        zone: `${building.name || 'Edificio'} · Piso 3`,
        plannedStart: startDate,
        plannedEnd: addDaysIso(startDate, 4),
        executionMode: 'POR_LA_CASA' as const,
        materialHint: 'porcelanato',
        qtyHint: 28,
        unitHint: 'm2',
      },
      {
        wbsCode: 'ED-S1-02',
        weekNumber: 1,
        calendarWeekNumber: startWeekNumber,
        name: 'Moldaje y enfierradura elevaciones eje C',
        zone: `${building.name || 'Edificio'} · Piso 5`,
        plannedStart: startDate,
        plannedEnd: addDaysIso(startDate, 4),
        executionMode: 'POR_LA_CASA' as const,
        materialHint: 'acero',
        qtyHint: 3200,
        unitHint: 'kg',
      },
      {
        wbsCode: 'ED-S2-01',
        weekNumber: 2,
        calendarWeekNumber: startWeekNumber + 1,
        name: 'Instalar WC y mueble vanitorio',
        zone: `${building.name || 'Edificio'} · Piso 3`,
        plannedStart: addDaysIso(startDate, 7),
        plannedEnd: addDaysIso(startDate, 11),
        executionMode: 'SUBCONTRATISTA' as const,
        materialHint: 'wc',
        qtyHint: 20,
        unitHint: 'unidad',
      },
      {
        wbsCode: 'ED-S3-01',
        weekNumber: 3,
        calendarWeekNumber: startWeekNumber + 2,
        name: 'Instalar grifería, sifón y espejo',
        zone: `${building.name || 'Edificio'} · Piso 3`,
        plannedStart: addDaysIso(startDate, 14),
        plannedEnd: addDaysIso(startDate, 18),
        executionMode: 'POR_LA_CASA' as const,
        materialHint: 'griferia',
        qtyHint: 6,
        unitHint: 'kit',
      },
    ];

    await this.ensureTemplatesForTenant(ctx.tenantId);
    const tasks = await Promise.all(
      demoRows.map((row) => this.buildTaskWithChecklist(ctx.tenantId, row, erpCtx)),
    );

    const record: LookaheadPlanRecord = {
      id: makeId('lkp'),
      tenantId: ctx.tenantId,
      projectId: erpCtx.project.id,
      projectName: erpCtx.project.name,
      projectCode: erpCtx.project.code,
      buildingId: building.id,
      buildingName: building.name,
      title:
        options?.title?.trim() ||
        `Planificación Sem. ${startWeekNumber}–${endWeekNumber}${building.name ? ` · ${building.name}` : ''}`,
      sourceFilename: 'planificacion-obra-3-semanas.xlsx',
      startDate,
      endDate,
      startWeekNumber,
      endWeekNumber,
      horizonWeeks,
      status: 'DRAFT',
      uploadedBy: ctx.email,
      uploadedAt: new Date().toISOString(),
      erpSummary: erpCtx.erpSummary,
      tasks,
    };

    const saved = await this.savePlanRecord(record, true);

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: erpCtx.project.id,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: 'LOOKAHEAD_PLAN_CREATED',
        payload: {
          planId: saved.id,
          buildingId: saved.buildingId,
          startDate: saved.startDate,
          endDate: saved.endDate,
          tasks: saved.tasks.length,
        },
      })
      .catch(() => undefined);

    return saved;
  }

  async uploadLookaheadPlan(
    ctx: AuthUserContext,
    projectId: string,
    file: Express.Multer.File,
    options?: {
      buildingId?: string;
      startDate?: string;
      endDate?: string;
      title?: string;
    },
  ): Promise<LookaheadPlanRecord> {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Adjunta un archivo Excel (.xlsx) o CSV.');
    }

    const erpCtx = await this.getErpContext(ctx, projectId);
    const building = this.resolveBuilding(erpCtx.project, options?.buildingId);
    const startDate =
      options?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(options.startDate)
        ? options.startDate
        : nextMondayIso();
    const baseCalendarWeek = computeIsoWeekNumber(startDate);

    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) {
      throw new BadRequestException('El archivo no contiene hojas de datos.');
    }

    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      workbook.Sheets[firstSheet],
      { defval: '', raw: false },
    );

    if (rawRows.length === 0) {
      throw new BadRequestException('El archivo está vacío.');
    }

    const rawWeekNumbers: number[] = [];
    const prelimRows = rawRows
      .slice(0, 40)
      .map((raw, idx) => {
        const norm: Record<string, string> = {};
        for (const [k, v] of Object.entries(raw)) {
          norm[normalizeColKey(k)] = String(v ?? '').trim();
        }
        const name =
          norm.tarea ||
          norm.partida ||
          norm.actividad ||
          norm.descripcion ||
          norm.description ||
          norm.nombre ||
          '';
        if (!name) return null;

        let explicitWeek = Number(
          (norm.semana || norm.week || '').replace(/[^0-9]/g, ''),
        );
        const rowStart = norm.fecha_inicio || norm.inicio || norm.start || '';
        if (!explicitWeek && /^\d{4}-\d{2}-\d{2}$/.test(rowStart)) {
          const diffDays = Math.floor(
            (Date.parse(`${rowStart}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) /
              86_400_000,
          );
          explicitWeek = Math.max(1, Math.floor(diffDays / 7) + 1);
        }
        if (!explicitWeek || Number.isNaN(explicitWeek)) {
          explicitWeek = (idx % 3) + 1;
        }
        rawWeekNumbers.push(explicitWeek);

        const modeRaw = normalizeText(
          norm.modalidad || norm.ejecucion || norm.responsable || norm.tipo_mano_obra || '',
        );
        const executionMode: ExecutionMode | undefined = modeRaw.includes('casa')
          ? 'POR_LA_CASA'
          : modeRaw.includes('sub') || modeRaw.includes('contrat')
            ? 'SUBCONTRATISTA'
            : undefined;

        return {
          idx,
          explicitWeek,
          wbs: norm.wbs || norm.codigo || norm.id || '',
          name,
          zone:
            norm.zona ||
            norm.sector ||
            norm.ubicacion ||
            norm.nivel ||
            building.name ||
            'Sector Obra',
          rowStart,
          rowEnd: norm.fecha_fin || norm.fin || norm.end || '',
          executionMode,
          materialHint: norm.material || norm.insumo || norm.recurso || undefined,
          qtyHint:
            Number((norm.cantidad || norm.cantidad_requerida || norm.qty || '0').replace(',', '.')) ||
            undefined,
          unitHint: norm.unidad || norm.unit || undefined,
        };
      })
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    if (prelimRows.length === 0) {
      throw new BadRequestException(
        'No se encontraron tareas válidas. Incluye columnas como "semana", "tarea" o "partida".',
      );
    }

    const minRawWeek = Math.min(...rawWeekNumbers);
    const usesAbsoluteCalendarWeeks = minRawWeek > 6;
    const startWeekNumber = usesAbsoluteCalendarWeeks ? minRawWeek : baseCalendarWeek;

    const normalizedRows = prelimRows.map((r) => {
      const weekNumber = Math.max(1, Math.min(26, r.explicitWeek - minRawWeek + 1));
      const calendarWeekNumber = startWeekNumber + (weekNumber - 1);
      const defaultStart = addDaysIso(startDate, (weekNumber - 1) * 7);
      const defaultEnd = addDaysIso(defaultStart, 4);
      return {
        wbsCode: r.wbs || `S${weekNumber}-${r.idx + 1}`,
        weekNumber,
        calendarWeekNumber,
        name: r.name,
        zone: r.zone,
        plannedStart: /^\d{4}-\d{2}-\d{2}$/.test(r.rowStart) ? r.rowStart : defaultStart,
        plannedEnd: /^\d{4}-\d{2}-\d{2}$/.test(r.rowEnd) ? r.rowEnd : defaultEnd,
        executionMode: r.executionMode,
        materialHint: r.materialHint,
        qtyHint: r.qtyHint,
        unitHint: r.unitHint,
      };
    });

    const horizonWeeks = Math.max(1, ...normalizedRows.map((r) => r.weekNumber));
    const endWeekNumber = startWeekNumber + horizonWeeks - 1;
    const endDate =
      options?.endDate && /^\d{4}-\d{2}-\d{2}$/.test(options.endDate)
        ? options.endDate
        : addDaysIso(startDate, horizonWeeks * 7 - 1);

    await this.ensureTemplatesForTenant(ctx.tenantId);
    const tasks = await Promise.all(
      normalizedRows.map((row) => this.buildTaskWithChecklist(ctx.tenantId, row, erpCtx)),
    );

    const cleanFileTitle = file.originalname.replace(/\.[^.]+$/, '');
    const record: LookaheadPlanRecord = {
      id: makeId('lkp'),
      tenantId: ctx.tenantId,
      projectId: erpCtx.project.id,
      projectName: erpCtx.project.name,
      projectCode: erpCtx.project.code,
      buildingId: building.id,
      buildingName: building.name,
      title:
        options?.title?.trim() ||
        `Sem. ${startWeekNumber}–${endWeekNumber} · ${cleanFileTitle}`,
      sourceFilename: file.originalname,
      startDate,
      endDate,
      startWeekNumber,
      endWeekNumber,
      horizonWeeks,
      status: 'DRAFT',
      uploadedBy: ctx.email,
      uploadedAt: new Date().toISOString(),
      erpSummary: erpCtx.erpSummary,
      tasks,
    };

    const saved = await this.savePlanRecord(record, true);

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: erpCtx.project.id,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: 'LOOKAHEAD_PLAN_UPLOADED',
        payload: {
          planId: saved.id,
          buildingId: saved.buildingId,
          filename: file.originalname,
          startDate: saved.startDate,
          endDate: saved.endDate,
          horizonWeeks: saved.horizonWeeks,
          tasks: saved.tasks.length,
        },
      })
      .catch(() => undefined);

    return saved;
  }

  private async findPlanAndTask(ctx: AuthUserContext, planId: string, taskId: string) {
    const plan = await this.getPlanById(ctx, planId);
    const task = plan.tasks.find((t) => t.id === taskId);
    if (!task) throw new NotFoundException('Tarea no encontrada en la planificación.');
    return { plan, task };
  }

  private async learnConstraintIntoTemplate(
    tenantId: string,
    task: LookaheadTask,
    item: LookaheadConstraintItem,
    linkedAuto?: TaskAutomation,
  ): Promise<boolean> {
    const templates = await this.ensureTemplatesForTenant(tenantId);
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
      defaultAutomationName: linkedAuto?.name,
      defaultAutomationPrompt: linkedAuto?.objectivePrompt,
      defaultChannels: linkedAuto?.channels,
      defaultExpectedFields: linkedAuto?.expectedFields,
      learned: true,
      createdAt: new Date().toISOString(),
    });
    tpl.learnedCount += 1;
    await this.saveTemplateForTenant(tenantId, tpl);
    return true;
  }

  async updateTaskExecutionMode(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    executionMode: ExecutionMode,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    task.executionMode = executionMode;
    for (const c of task.constraints) {
      if (c.category === 'MANO_DE_OBRA') {
        c.recommendedAction =
          executionMode === 'SUBCONTRATISTA' ? 'WHATSAPP_SUBCONTRACTOR' : 'CALL_FIELD_CHIEF';
        c.updatedAt = new Date().toISOString();
        const linkedAuto = task.automations.find((a) => a.constraintId === c.id);
        if (linkedAuto && !linkedAuto.linkedMissionId) {
          const rebuilt = this.buildDefaultAutomationForConstraint({
            taskName: task.name,
            executionMode,
            constraint: c,
            erpCtx,
          });
          if (rebuilt) {
            linkedAuto.name = rebuilt.name;
            linkedAuto.targetType = rebuilt.targetType;
            linkedAuto.targetRole = rebuilt.targetRole;
            linkedAuto.targetContactId = rebuilt.targetContactId;
            linkedAuto.targetName = rebuilt.targetName;
            linkedAuto.targetRoleLabel = rebuilt.targetRoleLabel;
            linkedAuto.targetPhone = rebuilt.targetPhone;
            linkedAuto.targetEmail = rebuilt.targetEmail;
            linkedAuto.objectivePrompt = rebuilt.objectivePrompt;
            linkedAuto.updatedAt = rebuilt.updatedAt;
          }
        }
      }
    }
    return this.savePlanRecord(plan, false);
  }

  async updateTaskAutomation(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    autoId: string,
    patch: {
      name?: string;
      description?: string;
      enabled?: boolean;
      executionOwner?: TaskAutomationOwner;
      channels?: TaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      objectivePrompt?: string;
      expectedFields?: string[];
      schedulePolicy?: TaskAutomationSchedule;
    },
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const auto = task.automations.find((a) => a.id === autoId);
    if (!auto) throw new NotFoundException('Automatización de tarea no encontrada.');

    if (patch.name !== undefined && patch.name.trim()) auto.name = patch.name.trim();
    if (patch.description !== undefined) auto.description = patch.description.trim();
    if (patch.enabled !== undefined) {
      auto.enabled = Boolean(patch.enabled);
      if (!auto.linkedMissionId) {
        auto.status = auto.enabled ? 'READY' : 'SKIPPED';
      }
    }
    if (patch.executionOwner) {
      auto.executionOwner = patch.executionOwner;
      if (patch.executionOwner === 'FIELD_CHIEF_REMINDER') {
        auto.enabled = true;
        if (!auto.linkedMissionId) auto.status = 'READY';
      }
    }
    if (Array.isArray(patch.channels) && patch.channels.length > 0) {
      auto.channels = patch.channels;
    }
    if (patch.targetType) auto.targetType = patch.targetType;
    if (patch.targetRole !== undefined) auto.targetRole = patch.targetRole || undefined;
    if (patch.targetContactId !== undefined) {
      auto.targetContactId = patch.targetContactId || undefined;
    }
    if (patch.targetName !== undefined && patch.targetName.trim()) {
      auto.targetName = patch.targetName.trim();
    }
    if (patch.targetRoleLabel !== undefined && patch.targetRoleLabel.trim()) {
      auto.targetRoleLabel = patch.targetRoleLabel.trim();
    }
    if (patch.targetPhone !== undefined) auto.targetPhone = patch.targetPhone.trim() || undefined;
    if (patch.targetEmail !== undefined) auto.targetEmail = patch.targetEmail.trim() || undefined;
    if (patch.objectivePrompt !== undefined && patch.objectivePrompt.trim()) {
      auto.objectivePrompt = patch.objectivePrompt.trim();
    }
    if (Array.isArray(patch.expectedFields) && patch.expectedFields.length > 0) {
      auto.expectedFields = patch.expectedFields.map((f) => f.trim()).filter(Boolean);
    }
    if (patch.schedulePolicy) auto.schedulePolicy = patch.schedulePolicy;

    auto.updatedAt = new Date().toISOString();
    return this.savePlanRecord(plan, false);
  }

  async createTaskAutomation(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    input: {
      constraintId?: string;
      name?: string;
      objectivePrompt?: string;
      channels?: TaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      expectedFields?: string[];
      executionOwner?: TaskAutomationOwner;
      generateWithAi?: boolean;
    },
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const constraint = input.constraintId
      ? task.constraints.find((c) => c.id === input.constraintId)
      : undefined;

    let name = input.name?.trim() || '';
    let objectivePrompt = input.objectivePrompt?.trim() || '';
    let channels: TaskAutomationChannel[] =
      input.channels && input.channels.length > 0 ? input.channels : ['WHATSAPP', 'CALL'];
    let targetType: 'ROLE' | 'CONTACT' = input.targetType || 'ROLE';
    let targetRole = input.targetRole || 'FIELD_CHIEF';
    let expectedFields =
      input.expectedFields && input.expectedFields.length > 0
        ? input.expectedFields
        : ['confirmacion', 'fecha_compromiso'];

    if (input.generateWithAi || (!name && constraint)) {
      const aiDraft = await this.aiService.generateTaskAutomationProposal({
        taskName: task.name,
        executionMode: task.executionMode,
        constraintTitle: constraint?.title || name || task.name,
        constraintCategory: constraint?.category || 'ARQUITECTURA',
        constraintDetail: constraint?.detail || objectivePrompt,
        erpSummary: constraint?.erp?.summary,
      });
      if (aiDraft) {
        name = name || aiDraft.name;
        objectivePrompt = objectivePrompt || aiDraft.objectivePrompt;
        channels = input.channels?.length ? input.channels : aiDraft.channels;
        targetType = input.targetType || aiDraft.targetType;
        if (aiDraft.targetRole) targetRole = aiDraft.targetRole;
        expectedFields = input.expectedFields?.length
          ? input.expectedFields
          : aiDraft.expectedFields;
      }
    }

    if (!name) {
      name = constraint ? `Gestionar: ${constraint.title}` : `Automatización · ${task.name}`;
    }
    if (!objectivePrompt) {
      objectivePrompt = `Consultar y confirmar "${name}" para la partida "${task.name}" (inicio ${task.plannedStart}).`;
    }

    const dir = await this.getDirectory(ctx, plan.projectId);
    let targetName = input.targetName?.trim() || '';
    let targetRoleLabel = input.targetRoleLabel?.trim() || '';
    let targetPhone = input.targetPhone?.trim() || undefined;
    let targetEmail = input.targetEmail?.trim() || undefined;

    if (targetType === 'CONTACT' && input.targetContactId) {
      const c = dir.contacts.find((x) => x.id === input.targetContactId);
      if (c) {
        targetName = targetName || c.name;
        targetRoleLabel = targetRoleLabel || c.roleLabel;
        targetPhone = targetPhone || c.phone || undefined;
        targetEmail = targetEmail || c.email || undefined;
      }
    } else {
      const r = dir.roles.find((x) => x.role === targetRole) || dir.roles[0];
      if (r) {
        targetName = targetName || r.userName;
        targetRoleLabel = targetRoleLabel || r.roleLabel;
        targetPhone = targetPhone || r.phone;
        targetEmail = targetEmail || r.email;
      }
    }

    const now = new Date().toISOString();
    const auto: TaskAutomation = {
      id: makeId('aut'),
      constraintId: constraint?.id,
      origin: input.generateWithAi ? 'AI_GENERATED' : 'MANUAL',
      name,
      description: constraint
        ? `Automatización asociada a "${constraint.title}"`
        : `Automatización personalizada de la tarea "${task.name}"`,
      enabled: true,
      executionOwner: input.executionOwner || 'AGENT',
      channels,
      targetType,
      targetRole: targetType === 'ROLE' ? targetRole : undefined,
      targetContactId: targetType === 'CONTACT' ? input.targetContactId : undefined,
      targetName: targetName || erpCtx.users[0]?.fullName || 'Jefe de Terreno',
      targetRoleLabel: targetRoleLabel || 'Equipo de Obra',
      targetPhone,
      targetEmail,
      objectivePrompt,
      expectedFields,
      schedulePolicy: 'ON_PLAN_ACTIVATE',
      status: 'READY',
      updatedAt: now,
    };

    task.automations.push(auto);
    if (constraint && !constraint.automationId) {
      constraint.automationId = auto.id;
    }

    return this.savePlanRecord(plan, false);
  }

  private async dispatchSingleTaskAutomation(
    ctx: AuthUserContext,
    plan: LookaheadPlanRecord,
    task: LookaheadTask,
    auto: TaskAutomation,
  ): Promise<void> {
    const now = new Date().toISOString();
    const constraint = auto.constraintId
      ? task.constraints.find((c) => c.id === auto.constraintId)
      : undefined;

    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const fieldChief =
      erpCtx.users.find((u) =>
        u.projectRoles.some((r) => r.role === 'FIELD_CHIEF' || r.role === 'SITE_CHIEF'),
      ) || erpCtx.users[0];

    const isSelfReminder = auto.executionOwner === 'FIELD_CHIEF_REMINDER';
    const effectiveTargetName = isSelfReminder
      ? fieldChief?.fullName || 'Jefe de Obra'
      : auto.targetName;
    const effectiveRoleLabel = isSelfReminder
      ? 'Recordatorio a Jefe de Obra'
      : auto.targetRoleLabel;
    const effectivePhone =
      (isSelfReminder ? fieldChief?.phone : auto.targetPhone) ||
      fieldChief?.phone ||
      '+56900000000';
    const effectiveEmail =
      (isSelfReminder ? fieldChief?.email : auto.targetEmail) ||
      fieldChief?.email ||
      'obra@destraba.cl';

    const firstChannel: TaskAutomationChannel = isSelfReminder
      ? 'WHATSAPP'
      : auto.channels[0] || 'WHATSAPP';

    const formattedMessage = isSelfReminder
      ? [
          `🔔 *Recordatorio Destraba · Gestión propia Jefe de Obra*`,
          `• *Obra / Edificio:* ${plan.projectName}${plan.buildingName ? ` (${plan.buildingName})` : ''}`,
          `• *Semana ${task.calendarWeekNumber} (S${task.weekNumber}):* ${task.wbsCode} · ${task.name}`,
          `• *Restricción pendiente:* ${constraint?.title || auto.name}`,
          `• *Acción requerida:* ${auto.objectivePrompt}`,
        ].join('\n')
      : [
          `📋 *Destraba · Planificación ${plan.projectName}${plan.buildingName ? ` · ${plan.buildingName}` : ''}*`,
          `• *Semana ${task.calendarWeekNumber} (inicio ${task.plannedStart}):* ${task.wbsCode} · ${task.name}`,
          `• *Gestión:* ${auto.name}`,
          `• *Consulta:* ${auto.objectivePrompt}`,
          `• *Confirmar:* ${auto.expectedFields.join(', ')}`,
        ].join('\n');

    let deliveryDetail = '';
    let replyText: string | undefined;
    let providerJobId: string | undefined;
    let usedSimulatedTransport = false;

    if (firstChannel === 'CALL') {
      try {
        const call = await this.voiceService.createOutboundCall(ctx, {
          to: effectivePhone,
          projectId: plan.projectId,
          objective: auto.objectivePrompt,
        });
        deliveryDetail = `Llamada agéntica iniciada a ${effectiveTargetName} (${call.status}).`;
        replyText = call.summary || undefined;
        usedSimulatedTransport = String(call.status || '').toUpperCase().includes('SIM');
      } catch (err) {
        usedSimulatedTransport = true;
        deliveryDetail = `Llamada encolada para ${effectiveTargetName} (${err instanceof Error ? err.message : 'modo local'}).`;
      }
    } else if (firstChannel === 'EMAIL' && this.emailChannel) {
      try {
        const mail = await this.emailChannel.sendMissionEmail({
          tenantId: ctx.tenantId,
          projectId: plan.projectId,
          toEmail: effectiveEmail,
          recipientName: effectiveTargetName,
          subject: `[Destraba · Sem. ${task.calendarWeekNumber}] ${auto.name}`,
          body: formattedMessage,
          objective: auto.objectivePrompt,
        });
        providerJobId = mail.messageId;
        deliveryDetail = `Correo enviado a ${effectiveTargetName} <${effectiveEmail}>.`;
        replyText = mail.simulatedReply?.body;
        usedSimulatedTransport = mail.transport === 'sim';
      } catch (err) {
        usedSimulatedTransport = true;
        deliveryDetail = `Correo registrado para ${effectiveTargetName} (${err instanceof Error ? err.message : 'cola local'}).`;
      }
    } else {
      try {
        const wa = await this.whatsappService.sendMessage(ctx, {
          to: effectivePhone,
          message: formattedMessage,
          projectId: plan.projectId,
        });
        providerJobId = (wa as { jobId?: string }).jobId;
        const simReply = (wa as { simulatedReply?: { senderName: string; text: string } })
          .simulatedReply;
        deliveryDetail = `WhatsApp enviado a ${effectiveTargetName} (${effectivePhone}).`;
        replyText = simReply ? `${simReply.senderName}: ${simReply.text}` : undefined;
        usedSimulatedTransport = Boolean(simReply) || process.env.NODE_ENV === 'demo';
      } catch (err) {
        usedSimulatedTransport = true;
        deliveryDetail = `WhatsApp encolado para ${effectiveTargetName} (${err instanceof Error ? err.message : 'cola local'}).`;
      }
    }

    if (this.prisma?.agentMission?.create) {
      const mission = await this.prisma.agentMission.create({
        data: {
          tenantId: ctx.tenantId,
          projectId: plan.projectId,
          lookaheadPlanId: this.hasPrismaLookahead ? plan.id : null,
          ruleId: null,
          contactId: !isSelfReminder && auto.targetType === 'CONTACT' ? auto.targetContactId ?? null : null,
          targetUserId: isSelfReminder ? fieldChief?.id : undefined,
          actorUserId: ctx.userId,
          simulated: usedSimulatedTransport,
          targetName: effectiveTargetName,
          targetRoleOrType: effectiveRoleLabel,
          targetPhone: effectivePhone,
          targetEmail: effectiveEmail,
          entityType: isSelfReminder
            ? 'LOOKAHEAD_CHIEF_REMINDER'
            : 'LOOKAHEAD_TASK_AUTOMATION',
          entityId: auto.id,
          entityTitle: `Sem. ${task.calendarWeekNumber} · ${task.name} — ${auto.name}`,
          objectivePrompt: auto.objectivePrompt,
          expectedFieldsJson: auto.expectedFields as unknown as Prisma.InputJsonValue,
          channelLadderJson: auto.channels as unknown as Prisma.InputJsonValue,
          currentStepIndex: 0,
          currentChannel: firstChannel,
          slaMinutes: 30,
          status: replyText ? 'ACHIEVED' : 'WAITING_REPLY',
          outcomeSummary: replyText || deliveryDetail,
          resolvedAt: replyText ? new Date() : null,
          attempts: {
            create: {
              stepIndex: 0,
              channel: firstChannel,
              recipient: firstChannel === 'EMAIL' ? effectiveEmail : effectivePhone,
              outboundPayload: formattedMessage,
              providerJobId,
              status: 'SENT',
              responseSummary: replyText || null,
            },
          },
        },
      });
      auto.linkedMissionId = mission.id;
    }

    auto.status = replyText ? 'ACHIEVED' : 'WAITING_REPLY';
    auto.lastOutcome = deliveryDetail;
    if (replyText) auto.lastReplyText = replyText;
    auto.updatedAt = now;

    if (constraint) {
      constraint.releaseStatus = 'EN_GESTION';
      constraint.updatedAt = now;
      constraint.automationLogs.unshift({
        id: makeId('log'),
        action: auto.name,
        channel: firstChannel,
        targetName: effectiveTargetName,
        targetPhone: effectivePhone,
        status: 'OK',
        detail: deliveryDetail,
        replyText,
        timestamp: now,
      });
    }
  }

  async activatePlan(
    ctx: AuthUserContext,
    planId: string,
  ): Promise<{ plan: LookaheadPlanRecord; launchedCount: number }> {
    const plan = await this.getPlanById(ctx, planId);
    let launchedCount = 0;

    for (const task of plan.tasks) {
      for (const auto of task.automations) {
        if (!auto.enabled) {
          auto.status = 'SKIPPED';
          continue;
        }
        const linkedConstraint = auto.constraintId
          ? task.constraints.find((c) => c.id === auto.constraintId)
          : undefined;
        if (linkedConstraint?.releaseStatus === 'LIBERADA') {
          continue;
        }
        if (!auto.linkedMissionId) {
          await this.dispatchSingleTaskAutomation(ctx, plan, task, auto);
          launchedCount += 1;
        }
      }
    }

    plan.status = 'ACTIVE';
    const saved = await this.savePlanRecord(plan, false);

    if (this.realtimeEvents && launchedCount > 0) {
      this.realtimeEvents.emit({
        tenantId: ctx.tenantId,
        projectId: plan.projectId,
        projectName: plan.projectName,
        type: 'mission_updated',
        title: `Planificación activada: ${launchedCount} automatización(es) en curso`,
        detail: saved.title,
      });
    }

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: plan.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: 'LOOKAHEAD_PLAN_ACTIVATED',
        folioPrefix: 'PLN',
        payload: {
          planId: saved.id,
          buildingId: saved.buildingId,
          launchedAutomations: launchedCount,
        },
      })
      .catch(() => undefined);

    return { plan: saved, launchedCount };
  }

  async runSingleTaskAutomation(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    autoId: string,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const auto = task.automations.find((a) => a.id === autoId);
    if (!auto) throw new NotFoundException('Automatización no encontrada.');
    auto.enabled = true;
    await this.dispatchSingleTaskAutomation(ctx, plan, task, auto);
    return this.savePlanRecord(plan, false);
  }

  async advanceTaskAutomation(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    autoId: string,
    input: {
      action: 'SIMULATE_CONTACT_REPLY' | 'NO_ANSWER_NEXT_CHANNEL';
      replyText?: string;
    },
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const auto = task.automations.find((a) => a.id === autoId);
    if (!auto) throw new NotFoundException('Automatización no encontrada.');

    const now = new Date().toISOString();
    const constraint = auto.constraintId
      ? task.constraints.find((c) => c.id === auto.constraintId)
      : undefined;

    if (input.action === 'SIMULATE_CONTACT_REPLY') {
      const syntheticReply =
        input.replyText?.trim() ||
        `Confirmado por ${auto.targetName}: "${auto.name}" validado y comprometido para iniciar el ${task.plannedStart}.`;

      auto.status = 'ACHIEVED';
      auto.lastReplyText = syntheticReply;
      auto.lastOutcome = syntheticReply;
      auto.updatedAt = now;

      if (auto.linkedMissionId && this.prisma?.agentMission?.update) {
        await this.prisma.agentMission
          .update({
            where: { id: auto.linkedMissionId },
            data: {
              status: 'ACHIEVED',
              outcomeSummary: syntheticReply,
              resolvedAt: new Date(),
              attempts: {
                create: {
                  stepIndex: 1,
                  channel: auto.channels[0] || 'WHATSAPP',
                  recipient: auto.targetPhone || auto.targetEmail || auto.targetName,
                  outboundPayload: 'Respuesta recibida del destinatario',
                  status: 'REPLIED',
                  responseSummary: syntheticReply,
                },
              },
            },
          })
          .catch(() => undefined);
      }

      if (constraint) {
        constraint.automationLogs.unshift({
          id: makeId('log'),
          action: auto.name,
          channel: auto.channels[0] || 'WHATSAPP',
          targetName: auto.targetName,
          targetPhone: auto.targetPhone,
          status: 'OK',
          detail: 'Respuesta capturada por el agente. Lista para aprobación humana.',
          replyText: syntheticReply,
          timestamp: now,
        });
      }

      return this.savePlanRecord(plan, false);
    }

    // Escalate to next channel in the task automation ladder
    const ladder = auto.channels.length > 0 ? auto.channels : (['WHATSAPP', 'CALL'] as TaskAutomationChannel[]);
    const nextChannel: TaskAutomationChannel =
      ladder.length > 1 ? ladder[1] : ladder[0] === 'WHATSAPP' ? 'CALL' : 'EMAIL';
    const escalationMsg = `Escalado a canal ${nextChannel} tras espera sin respuesta de ${auto.targetName}.`;

    auto.status = 'WAITING_REPLY';
    auto.lastOutcome = escalationMsg;
    auto.updatedAt = now;

    if (auto.linkedMissionId && this.prisma?.agentMission?.update) {
      await this.prisma.agentMission
        .update({
          where: { id: auto.linkedMissionId },
          data: {
            status: 'WAITING_REPLY',
            currentStepIndex: 1,
            currentChannel: nextChannel,
            outcomeSummary: escalationMsg,
            attempts: {
              create: {
                stepIndex: 1,
                channel: nextChannel,
                recipient:
                  nextChannel === 'EMAIL'
                    ? auto.targetEmail || 'obra@destraba.cl'
                    : auto.targetPhone || '+56900000000',
                outboundPayload: `[Escalamiento ${nextChannel}] ${auto.objectivePrompt}`,
                status: 'SENT',
              },
            },
          },
        })
        .catch(() => undefined);
    }

    return this.savePlanRecord(plan, false);
  }

  async resolveConstraint(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    constraintId: string,
    released: boolean,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const item = task.constraints.find((c) => c.id === constraintId);
    if (!item) throw new NotFoundException('Restricción no encontrada.');

    const now = new Date().toISOString();
    item.releaseStatus = released ? 'LIBERADA' : 'BLOQUEADA';
    item.riskDays = estimateConstraintRiskDays(item.category, item.releaseStatus, item.erp);
    item.riskClp = item.riskDays * (erpCtx.project.siteFixedDailyClp || 1_200_000);
    item.updatedAt = now;

    if (released) {
      item.automationLogs.unshift({
        id: makeId('log'),
        action: 'MARK_RELEASED',
        channel: 'MANUAL',
        targetName: ctx.email,
        status: 'OK',
        detail: 'Restricción validada y liberada con aprobación humana.',
        timestamp: now,
      });
      const auto = task.automations.find((a) => a.constraintId === item.id);
      if (auto) {
        auto.status = 'ACHIEVED';
        auto.updatedAt = now;
        if (auto.linkedMissionId && this.prisma?.agentMission?.update) {
          await this.prisma.agentMission
            .update({
              where: { id: auto.linkedMissionId },
              data: {
                status: 'ACHIEVED',
                resolvedAt: new Date(),
                outcomeSummary: `Liberada con aprobación de ${ctx.email}.`,
              },
            })
            .catch(() => undefined);
        }
      }
    }

    this.recomputeTaskRisk(task, erpCtx.project.siteFixedDailyClp || 1_200_000);
    return this.savePlanRecord(plan, false);
  }

  async updateTaskCompletion(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    input: {
      completionStatus: TaskCompletionStatus;
      delayReason?: string;
      moveToNextWeek?: boolean;
    },
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const now = new Date().toISOString();

    task.completionStatus = input.completionStatus;
    if (input.completionStatus === 'COMPLETED') {
      task.completedAt = now;
      task.delayReason = undefined;
    } else if (input.completionStatus === 'DELAYED') {
      task.delayReason = input.delayReason?.trim() || 'Pendiente de cierre en terreno';
      if (input.moveToNextWeek) {
        task.weekNumber += 1;
        task.calendarWeekNumber += 1;
        task.plannedStart = addDaysIso(task.plannedStart, 7);
        task.plannedEnd = addDaysIso(task.plannedEnd, 7);
        if (task.weekNumber > plan.horizonWeeks) {
          plan.horizonWeeks = task.weekNumber;
          plan.endWeekNumber = plan.startWeekNumber + plan.horizonWeeks - 1;
          plan.endDate = addDaysIso(plan.startDate, plan.horizonWeeks * 7 - 1);
        }
      }
    } else {
      task.completedAt = undefined;
    }

    const saved = await this.savePlanRecord(plan, false);

    await this.governance
      .appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: plan.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: input.moveToNextWeek
          ? 'LOOKAHEAD_TASK_REPROGRAMMED_HITL'
          : 'LOOKAHEAD_TASK_STATUS_UPDATED',
        folioPrefix: 'SEG',
        payload: {
          planId,
          taskId,
          taskName: task.name,
          completionStatus: task.completionStatus,
          delayReason: task.delayReason,
          movedToWeek: input.moveToNextWeek ? task.calendarWeekNumber : undefined,
        },
      })
      .catch(() => undefined);

    return saved;
  }

  async triggerWeeklyCheckin(
    ctx: AuthUserContext,
    planId: string,
    weekNumber?: number,
  ): Promise<{ plan: LookaheadPlanRecord; messageSent: string; targetName: string }> {
    const plan = await this.getPlanById(ctx, planId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const targetWeek =
      weekNumber ||
      plan.tasks.find((t) => t.completionStatus !== 'COMPLETED')?.weekNumber ||
      1;
    const weekTasks = plan.tasks.filter((t) => t.weekNumber === targetWeek);
    if (weekTasks.length === 0) {
      throw new BadRequestException('No hay tareas registradas en la semana seleccionada.');
    }

    const calWeek = weekTasks[0].calendarWeekNumber;
    const fieldChief =
      erpCtx.users.find((u) =>
        u.projectRoles.some(
          (r) => r.role === 'SITE_CHIEF' || r.role === 'FIELD_CHIEF' || r.role === 'SITE_ADMIN',
        ),
      ) || erpCtx.users[0];

    const targetName = fieldChief?.fullName || 'Jefe de Obra';
    const targetPhone = fieldChief?.phone || '+56900000000';

    const messageSent = [
      `📊 *Check-in Cierre Semanal Destraba · Semana ${calWeek}*`,
      `Hola ${targetName}, revisemos el cumplimiento en *${plan.projectName}${plan.buildingName ? ` (${plan.buildingName})` : ''}*:`,
      ...weekTasks.map(
        (t, idx) =>
          `${idx + 1}. *${t.wbsCode} · ${t.name}* — Estado actual: ${
            t.completionStatus === 'COMPLETED'
              ? '✅ Cumplida'
              : t.completionStatus === 'DELAYED'
                ? `⚠️ Atrasada (${t.delayReason || 'sin motivo'})`
                : '⏳ Por confirmar'
          }`,
      ),
      `Responde por cada tarea si *se cumplió (Sí/No)* y, si quedó pendiente, el motivo para evaluar reprogramación con tu visto bueno.`,
    ].join('\n');

    let deliveryNote = `Check-in enviado a ${targetName}.`;
    try {
      await this.whatsappService.sendMessage(ctx, {
        to: targetPhone,
        message: messageSent,
        projectId: plan.projectId,
      });
    } catch {
      deliveryNote = `Check-in registrado en bandeja de seguimiento para ${targetName}.`;
    }

    if (this.prisma?.agentMission?.create) {
      await this.prisma.agentMission.create({
        data: {
          tenantId: ctx.tenantId,
          projectId: plan.projectId,
          lookaheadPlanId: this.hasPrismaLookahead ? plan.id : null,
          targetUserId: fieldChief?.id,
          actorUserId: ctx.userId,
          targetName,
          targetRoleOrType: 'Jefe de Obra · Cierre Semanal',
          targetPhone,
          targetEmail: fieldChief?.email ?? null,
          entityType: 'LOOKAHEAD_WEEKLY_CHECKIN',
          entityId: `${plan.id}:W${targetWeek}`,
          entityTitle: `Check-in Jueves/Viernes · Semana ${calWeek} (${weekTasks.length} tareas)`,
          objectivePrompt: `Confirmar cumplimiento semanal de ${weekTasks.length} tarea(s) y levantar motivos de no cumplimiento.`,
          expectedFieldsJson: ['tareas_cumplidas', 'motivo_no_cumplimiento'],
          channelLadderJson: ['WHATSAPP', 'CALL'],
          currentStepIndex: 0,
          currentChannel: 'WHATSAPP',
          slaMinutes: 60,
          status: 'WAITING_REPLY',
          outcomeSummary: deliveryNote,
          attempts: {
            create: {
              stepIndex: 0,
              channel: 'WHATSAPP',
              recipient: targetPhone,
              outboundPayload: messageSent,
              status: 'SENT',
            },
          },
        },
      });
    }

    return { plan, messageSent, targetName };
  }

  async getControlSummary(
    ctx: AuthUserContext,
    params: { projectId: string; buildingId?: string; planId?: string },
  ): Promise<LookaheadControlSummary> {
    const erpCtx = await this.getErpContext(ctx, params.projectId);
    const building = this.resolveBuilding(erpCtx.project, params.buildingId);
    const plans = await this.listPlans(ctx, params.projectId, building.id || undefined);

    const activePlan = params.planId
      ? plans.find((p) => p.id === params.planId) || plans[0] || null
      : plans.find((p) => p.status === 'ACTIVE') || plans[0] || null;

    const dailyClp = erpCtx.project.siteFixedDailyClp || 1_200_000;

    const missions =
      activePlan && this.prisma?.agentMission?.findMany
        ? await this.prisma.agentMission.findMany({
            where: {
              tenantId: ctx.tenantId,
              OR: [
                { lookaheadPlanId: activePlan.id },
                {
                  projectId: params.projectId,
                  entityId: {
                    in: activePlan.tasks.flatMap((t) => t.automations.map((a) => a.id)),
                  },
                },
              ],
            },
            include: { attempts: { orderBy: { createdAt: 'desc' }, take: 5 } },
            orderBy: { createdAt: 'desc' },
          })
        : [];

    const missionById = new Map(missions.map((m) => [m.id, m]));
    const missionByEntityId = new Map(missions.map((m) => [m.entityId, m]));

    const agentManaged: ControlRestrictionRow[] = [];
    const humanManaged: ControlRestrictionRow[] = [];
    const unassigned: ControlRestrictionRow[] = [];
    let releasedCount = 0;
    let totalCount = 0;
    let preventiveRiskDays = 0;
    let protectedDays = 0;
    let actualDelayDays = 0;
    let delayedTasksCount = 0;

    if (activePlan) {
      for (const task of activePlan.tasks) {
        if (task.completionStatus === 'DELAYED') {
          delayedTasksCount += 1;
          actualDelayDays += Math.max(2, task.riskDays || 2);
        }

        for (const cst of task.constraints) {
          if (cst.approvalStatus === 'REJECTED') continue;
          totalCount += 1;
          if (cst.releaseStatus === 'LIBERADA') {
            releasedCount += 1;
            protectedDays += cst.category === 'MATERIALES' ? 2 : 1;
            continue;
          }

          preventiveRiskDays += cst.riskDays || 1;
          const auto = task.automations.find(
            (a) => a.id === cst.automationId || a.constraintId === cst.id,
          );
          const rawMission =
            (auto?.linkedMissionId && missionById.get(auto.linkedMissionId)) ||
            (auto && missionByEntityId.get(auto.id));

          const row: ControlRestrictionRow = {
            planId: activePlan.id,
            planTitle: activePlan.title,
            taskId: task.id,
            taskWbs: task.wbsCode,
            taskName: task.name,
            weekNumber: task.weekNumber,
            calendarWeekNumber: task.calendarWeekNumber,
            executionMode: task.executionMode,
            constraint: cst,
            automation: auto,
            mission: rawMission
              ? {
                  id: rawMission.id,
                  status: rawMission.status,
                  currentChannel: rawMission.currentChannel,
                  targetName: rawMission.targetName,
                  targetRoleOrType: rawMission.targetRoleOrType,
                  outcomeSummary: rawMission.outcomeSummary,
                  updatedAt: rawMission.updatedAt.toISOString(),
                  attempts: rawMission.attempts.map((att) => ({
                    id: att.id,
                    channel: att.channel,
                    recipient: att.recipient,
                    outboundPayload: att.outboundPayload,
                    status: att.status,
                    responseSummary: att.responseSummary,
                    createdAt: att.createdAt.toISOString(),
                  })),
                }
              : undefined,
          };

          if (auto && auto.executionOwner === 'FIELD_CHIEF_REMINDER') {
            humanManaged.push(row);
          } else if (auto && auto.enabled) {
            agentManaged.push(row);
          } else {
            unassigned.push(row);
          }
        }
      }
    }

    const weeklyProgress: LookaheadControlSummary['weeklyProgress'] = [];
    if (activePlan) {
      const maxWeek = Math.max(
        activePlan.horizonWeeks,
        ...activePlan.tasks.map((t) => t.weekNumber),
      );
      for (let w = 1; w <= maxWeek; w++) {
        const wTasks = activePlan.tasks.filter((t) => t.weekNumber === w);
        const calWeek = activePlan.startWeekNumber + (w - 1);
        const wStart = addDaysIso(activePlan.startDate, (w - 1) * 7);
        const wEnd = addDaysIso(wStart, 6);
        const csts = wTasks.flatMap((t) =>
          t.constraints.filter((c) => c.approvalStatus !== 'REJECTED'),
        );
        weeklyProgress.push({
          weekNumber: w,
          calendarWeekNumber: calWeek,
          calendarWeekLabel: `Sem. ${calWeek}`,
          startDate: wStart,
          endDate: wEnd,
          plannedTasks: wTasks.length,
          completedTasks: wTasks.filter((t) => t.completionStatus === 'COMPLETED').length,
          delayedTasks: wTasks.filter((t) => t.completionStatus === 'DELAYED').length,
          pendingTasks: wTasks.filter((t) => t.completionStatus === 'PENDING').length,
          restrictionsTotal: csts.length,
          restrictionsReleased: csts.filter((c) => c.releaseStatus === 'LIBERADA').length,
        });
      }
    }

    const cpmDecisions = this.prisma?.planningDecision?.findMany
      ? await this.prisma.planningDecision.findMany({
          where: { tenantId: ctx.tenantId, projectId: params.projectId },
          orderBy: { createdAt: 'desc' },
          take: 6,
        })
      : [];

    const weeklyCheckins = missions
      .filter((m) => m.entityType === 'LOOKAHEAD_WEEKLY_CHECKIN')
      .map((m) => ({
        missionId: m.id,
        title: m.entityTitle,
        targetName: m.targetName,
        channel: m.currentChannel,
        status: m.status,
        outcomeSummary: m.outcomeSummary,
        createdAt: m.createdAt.toISOString(),
      }));

    return {
      projectId: erpCtx.project.id,
      projectName: erpCtx.project.name,
      buildingId: building.id,
      buildingName: building.name,
      siteFixedDailyClp: dailyClp,
      activePlan,
      plansHistory: plans.map((p) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        startDate: p.startDate,
        endDate: p.endDate,
        startWeekNumber: p.startWeekNumber,
        endWeekNumber: p.endWeekNumber,
        horizonWeeks: p.horizonWeeks,
        uploadedAt: p.uploadedAt,
        tasksCount: p.tasks.length,
      })),
      openRestrictions: {
        agentManaged,
        humanManaged,
        unassigned,
        releasedCount,
        totalCount,
      },
      financialImpact: {
        siteFixedDailyClp: dailyClp,
        preventiveRiskDays,
        preventiveRiskClp: preventiveRiskDays * dailyClp,
        actualDelayDays,
        actualDelayClp: actualDelayDays * dailyClp,
        protectedClp: protectedDays * dailyClp,
        delayedTasksCount,
        blockedRestrictionsCount:
          agentManaged.length + humanManaged.length + unassigned.length,
        cpmDecisions: cpmDecisions.map((d) => ({
          id: d.id,
          folio: d.folio,
          wbsCode: d.wbsCode,
          title: d.title,
          costClp: d.costClp,
          recoverDays: d.recoverDays,
          projectedBenefitClp: d.projectedBenefitClp,
          status: d.status,
          createdAt: d.createdAt.toISOString(),
        })),
      },
      weeklyProgress,
      weeklyCheckins,
    };
  }

  // Legacy endpoints preserved for backwards compatibility
  async reviewConstraint(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    constraintId: string,
    decision: 'APPROVE' | 'REJECT',
    saveToTemplate = true,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const item = task.constraints.find((c) => c.id === constraintId);
    if (!item) throw new NotFoundException('Restricción no encontrada.');

    item.approvalStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    item.updatedAt = new Date().toISOString();

    const linkedAuto = task.automations.find((a) => a.constraintId === item.id);
    if (linkedAuto && decision === 'REJECT') {
      linkedAuto.enabled = false;
      linkedAuto.status = 'SKIPPED';
    }

    if (decision === 'APPROVE' && saveToTemplate) {
      const learned = await this.learnConstraintIntoTemplate(
        ctx.tenantId,
        task,
        item,
        linkedAuto,
      );
      if (learned) item.learnedIntoTemplate = true;
    }

    this.recomputeTaskRisk(task, erpCtx.project.siteFixedDailyClp || 1_200_000);
    return this.savePlanRecord(plan, false);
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
      createAutomation?: boolean;
      generateAutomationWithAi?: boolean;
    },
  ): Promise<LookaheadPlanRecord> {
    if (!input.title?.trim()) {
      throw new BadRequestException('Ingresa un título para la restricción.');
    }
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const dailyClp = erpCtx.project.siteFixedDailyClp || 1_200_000;

    let erp: ErpCheckSnapshot | undefined;
    let releaseStatus: ConstraintReleaseStatus = 'BLOQUEADA';
    if (input.category === 'MATERIALES') {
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

    const riskDays = estimateConstraintRiskDays(input.category, releaseStatus, erp);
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
        input.detail?.trim() || 'Restricción agregada por el equipo de obra.',
      origin: 'MANUAL',
      approvalStatus: 'APPROVED',
      releaseStatus,
      materialQuery: input.materialQuery,
      requiredQty: input.requiredQty,
      unit: input.unit,
      riskDays,
      riskClp: riskDays * dailyClp,
      recommendedAction,
      erp,
      automationLogs: [],
      updatedAt: new Date().toISOString(),
    };

    let auto: TaskAutomation | null = null;
    if (input.createAutomation !== false && releaseStatus !== 'LIBERADA') {
      auto = this.buildDefaultAutomationForConstraint({
        taskName: task.name,
        executionMode: task.executionMode,
        constraint: newItem,
        erpCtx,
      });
      if (auto && input.generateAutomationWithAi) {
        const aiDraft = await this.aiService.generateTaskAutomationProposal({
          taskName: task.name,
          executionMode: task.executionMode,
          constraintTitle: newItem.title,
          constraintCategory: newItem.category,
          constraintDetail: newItem.detail,
          erpSummary: erp?.summary,
        });
        if (aiDraft) {
          auto.origin = 'AI_GENERATED';
          auto.name = aiDraft.name;
          auto.objectivePrompt = aiDraft.objectivePrompt;
          auto.channels = aiDraft.channels;
          auto.expectedFields = aiDraft.expectedFields;
        }
      }
      if (auto) {
        newItem.automationId = auto.id;
        task.automations.push(auto);
      }
    }

    if (input.saveToTemplate !== false) {
      const learned = await this.learnConstraintIntoTemplate(
        ctx.tenantId,
        task,
        newItem,
        auto || undefined,
      );
      if (learned) newItem.learnedIntoTemplate = true;
    }

    task.constraints.push(newItem);
    this.recomputeTaskRisk(task, dailyClp);
    return this.savePlanRecord(plan, false);
  }

  async regenerateAiSuggestions(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
  ): Promise<LookaheadPlanRecord> {
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const erpCtx = await this.getErpContext(ctx, plan.projectId);
    const dailyClp = erpCtx.project.siteFixedDailyClp || 1_200_000;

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
        const riskDays = estimateConstraintRiskDays(sug.category, 'BLOQUEADA');
        const cst: LookaheadConstraintItem = {
          id: makeId('ai'),
          category: sug.category,
          title: sug.title,
          detail: sug.detail,
          origin: 'AI_SUGGESTED',
          approvalStatus: 'APPROVED',
          releaseStatus: 'BLOQUEADA',
          riskDays,
          riskClp: riskDays * dailyClp,
          recommendedAction: sug.recommendedAction,
          automationLogs: [],
          updatedAt: now,
        };
        const auto = this.buildDefaultAutomationForConstraint({
          taskName: task.name,
          executionMode: task.executionMode,
          constraint: cst,
          erpCtx,
        });
        if (auto) {
          cst.automationId = auto.id;
          task.automations.push(auto);
        }
        task.constraints.push(cst);
      }
    }

    this.recomputeTaskRisk(task, dailyClp);
    return this.savePlanRecord(plan, false);
  }

  async triggerUnblockAction(
    ctx: AuthUserContext,
    planId: string,
    taskId: string,
    constraintId: string,
    action: UnblockActionType,
  ): Promise<LookaheadPlanRecord> {
    if (action === 'MARK_RELEASED') {
      return this.resolveConstraint(ctx, planId, taskId, constraintId, true);
    }
    const { plan, task } = await this.findPlanAndTask(ctx, planId, taskId);
    const auto = task.automations.find((a) => a.constraintId === constraintId);
    if (auto) {
      return this.runSingleTaskAutomation(ctx, plan.id, task.id, auto.id);
    }
    return plan;
  }
}
