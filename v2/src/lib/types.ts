export type ContactRoleCategory = 'jefe_proyecto' | 'proveedor' | 'obrero' | 'bodeguero';

export interface Contact {
  id: string;
  name: string;
  role: string;
  phone: string;
  category: ContactRoleCategory;
  team?: string;
  company?: string;
  email?: string;
  notes?: string;
}

export interface RestrictionAutomationBlueprint {
  channel: AutomationChannel;
  targetCategory: ContactRoleCategory;
  targetTeam?: string;
  messageTemplate: string;
  waitHours: number;
}

export type PlaybookStepType = 'ERP_CHECK' | 'WHATSAPP' | 'CALL' | 'ESCALATE';

export type PlaybookTriggerCondition =
  | 'always'
  | 'if_erp_missing'
  | 'if_erp_no_source'
  | 'if_prev_rejected'
  | 'if_no_reply'
  | 'if_still_blocked';

export type PlaybookBranchOutcome =
  | 'resolve_item'
  | 'next_step'
  | 'goto_step'
  | 'escalate';

export interface PlaybookRequirement {
  id: string;
  label: string;
  category: ChecklistCategory;
  skuOrRef?: string;
}

export interface PlaybookAutomationStep {
  id: string;
  order: number;
  type: PlaybookStepType;
  title: string;
  condition: string;
  triggerCondition?: PlaybookTriggerCondition;
  onSuccessAction?: PlaybookBranchOutcome;
  onSuccessNextStepOrder?: number;
  onFailureAction?: PlaybookBranchOutcome;
  onFailureNextStepOrder?: number;
  targetCategory?: ContactRoleCategory;
  targetTeam?: string;
  instruction: string;
  waitHours: number;
}

export interface TaskPlaybook {
  id: string;
  name: string;
  description: string;
  isUniversalBase?: boolean;
  keywords: string[];
  requirements: PlaybookRequirement[];
  automationSteps: PlaybookAutomationStep[];
  source: 'fixed' | 'ai' | 'user';
  active: boolean;
  updatedAt: string;
}

export interface RestrictionCatalogItem {
  id: string;
  label: string;
  category: ChecklistCategory;
  scope: 'universal' | 'specialty';
  taskKeywords?: string[];
  checkType: 'erp' | 'automation';
  automation: RestrictionAutomationBlueprint;
  source: 'fixed' | 'ai' | 'user';
  active: boolean;
}

export interface WorkerSafetyRecord {
  id: string;
  contactId: string;
  name: string;
  role: string;
  contractOk: boolean;
  odiOk: boolean;
  eppOk: boolean;
  esmerilInductionOk: boolean;
  medicalExamExpiry: string; // YYYY-MM-DD
  notes?: string;
}

export interface GanttTask {
  id: string;
  code: string;
  name: string;
  phase: string;
  zone: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  progress: number; // 0-100
  status: 'completed' | 'in_progress' | 'planned';
  isCriticalPath?: boolean;
}

export type ChecklistCategory =
  | 'material'
  | 'herramienta'
  | 'mano_obra'
  | 'prevencion'
  | 'arquitectura'
  | 'condicion';

export type ChecklistStatus = 'ok' | 'blocker' | 'no_source';
export type ChecklistSource =
  | 'erp_stock'
  | 'erp_oc'
  | 'seguridad_laboral'
  | 'sin_fuente'
  | 'confirmacion_humana'
  | 'aprendizaje_ia';

export interface ChecklistItem {
  id: string;
  label: string;
  category: ChecklistCategory;
  status: ChecklistStatus;
  source: ChecklistSource;
  skuOrRef?: string;
  detail: string;
  checkedAt: string;
  responsibleContactId?: string;
  learnedFromUser?: boolean;
  catalogItemId?: string;
  aiRecommended?: boolean;
  automationBlueprint?: RestrictionAutomationBlueprint;
}

export type ExecutionMode = 'casa' | 'subcontrato';

export interface LookaheadTask {
  id: string;
  title: string;
  week: number;
  zone: string;
  plannedDate: string; // YYYY-MM-DD
  assignedContactId: string;
  executionMode: ExecutionMode;
  isCriticalPath: boolean;
  quantityNote?: string;
  ganttCode?: string;
  ganttTaskId?: string;
  ganttMatchStatus: 'matched' | 'date_mismatch' | 'unmatched';
  ganttMatchNote: string;
  checklist: ChecklistItem[];
  automationId?: string;
}

export interface LearnedRestrictionTemplate {
  id: string;
  taskKeyword: string;
  label: string;
  category: ChecklistCategory;
  createdAt: string;
}

export type AutomationChannel = 'WHATSAPP' | 'CALL' | 'ESCALATE';
export type StepExecutionStatus = 'pending' | 'sent' | 'waiting_reply' | 'answered' | 'failed';

export interface AutomationStep {
  id: string;
  order: number;
  channel: AutomationChannel;
  contactId: string;
  contactName: string;
  contactRole: string;
  phone: string;
  message: string;
  waitHours: number;
  conditionLabel: string;
  triggerCondition?: PlaybookTriggerCondition;
  onSuccessAction?: PlaybookBranchOutcome;
  onSuccessNextStepOrder?: number;
  onFailureAction?: PlaybookBranchOutcome;
  onFailureNextStepOrder?: number;
  targetChecklistItemIds: string[];
  status: StepExecutionStatus;
  lastSentAt?: string;
  externalRef?: string;
  waDeepLink?: string;
  replyText?: string;
  replyAt?: string;
}

export interface AutomationLog {
  timestamp: string;
  text: string;
  tone: 'info' | 'success' | 'warn' | 'error';
}

export interface AutomationFlow {
  id: string;
  taskId: string;
  taskTitle: string;
  ganttCode?: string;
  week: number;
  title: string;
  triggerDescription: string;
  status: 'draft' | 'active' | 'waiting_reply' | 'resolved';
  autoUpdateChecklist: boolean;
  steps: AutomationStep[];
  createdAt: string;
  updatedAt: string;
  logs: AutomationLog[];
  recoveryRound?: number;
  maxRecoveryRounds?: number;
  parentAutomationId?: string;
}

export interface BusinessHoursConfig {
  enabled: boolean;
  startHour: number; // 0-23
  endHour: number; // 0-23
  timezone: string; // e.g. 'America/Santiago'
}

export interface ErpConnectionConfig {
  url: string;
  client: string;
  company: string;
  user: string;
  encryptedPassword?: string;
}

export interface ProjectState {
  project: {
    name: string;
    code: string;
    location: string;
    businessCenterId: string;
    warehouseCode: string;
    description: string;
  };
  businessHours?: BusinessHoursConfig;
  erpConfig?: ErpConnectionConfig;
  contacts: Contact[];
  safetyRecords: WorkerSafetyRecord[];
  gantt: GanttTask[];
  lookahead: LookaheadTask[];
  automations: AutomationFlow[];
  learnedTemplates: LearnedRestrictionTemplate[];
  restrictionCatalog?: RestrictionCatalogItem[];
  playbooks?: TaskPlaybook[];
  lastErpSyncAt?: string;
  lastMonitorRunAt?: string;
}

export interface ErpProduct {
  code: string;
  name: string;
  unit?: string;
  stock: number;
  totalReservedStock: number;
  availableStock: number;
}

export interface ErpPurchaseOrder {
  number: string;
  series: string;
  status: string;
  supplierName: string;
  businessCenterId?: string;
  expectedDate?: string;
  lines: Array<{
    sku: string;
    description: string;
    orderedQty: number;
    receivedQty: number;
  }>;
}

export interface ErpUnit {
  code: string;
  building: string;
  floor: number;
  sku: string;
  status?: string;
}

export interface ErpSnapshot {
  online: boolean;
  erpUrl: string;
  fetchedAt: string;
  error?: string;
  products: ErpProduct[];
  purchaseOrders: ErpPurchaseOrder[];
  units: ErpUnit[];
}
