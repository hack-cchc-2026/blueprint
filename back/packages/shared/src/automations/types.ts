import type { Category4M, ProjectRole } from '../index';

export const ContactTypes = [
  'SUPPLIER',
  'TRANSPORTER',
  'SUBCONTRACTOR',
  'EXTERNAL_FOREMAN',
  'MACHINERY_RENTAL',
  'ITO',
  'SPECIALIST',
  'CLIENT_MANDANTE',
  'UTILITY_PERMITS',
  'HSE_EMERGENCY',
] as const;
export type ContactType = (typeof ContactTypes)[number];

export const CONTACT_TYPE_LABELS: Record<ContactType, string> = {
  SUPPLIER: 'Proveedor de Materiales',
  TRANSPORTER: 'Transportista / Flete',
  SUBCONTRACTOR: 'Subcontratista',
  EXTERNAL_FOREMAN: 'Capataz / Jefe de Cuadrilla',
  MACHINERY_RENTAL: 'Arriendo y Servicio de Maquinaria',
  ITO: 'Inspección Técnica (ITO)',
  SPECIALIST: 'Proyectista / Calculista',
  CLIENT_MANDANTE: 'Mandante / Inmobiliaria',
  UTILITY_PERMITS: 'Organismos y Servicios',
  HSE_EMERGENCY: 'Mutualidad / Emergencias HSE',
};

export const CONTACT_TYPE_4M: Record<ContactType, Category4M> = {
  SUPPLIER: 'MATERIALES',
  TRANSPORTER: 'MATERIALES',
  SUBCONTRACTOR: 'MANO_DE_OBRA',
  EXTERNAL_FOREMAN: 'MANO_DE_OBRA',
  MACHINERY_RENTAL: 'MAQUINARIA',
  ITO: 'METODO',
  SPECIALIST: 'METODO',
  CLIENT_MANDANTE: 'METODO',
  UTILITY_PERMITS: 'METODO',
  HSE_EMERGENCY: 'MANO_DE_OBRA',
};

export const MissionChannels = [
  'CALL',
  'WHATSAPP',
  'EMAIL',
  'ESCALATE_INTERNAL',
] as const;
export type MissionChannel = (typeof MissionChannels)[number];

export const MISSION_CHANNEL_LABELS: Record<MissionChannel, string> = {
  CALL: 'Llamada telefónica',
  WHATSAPP: 'Mensaje WhatsApp',
  EMAIL: 'Correo electrónico',
  ESCALATE_INTERNAL: 'Escalar a Jefe de Obra',
};

export type WorkingEntityType =
  | 'STOCK_SHORTAGE'
  | 'PURCHASE_ORDER'
  | 'CONSTRAINT'
  | 'SITE_EVENT'
  | 'BUDGET_ACCOUNT'
  | 'ACTION_ITEM';

export interface SiteWorkingItem {
  id: string;
  entityType: WorkingEntityType;
  entityId: string;
  projectId: string;
  projectName: string;
  wbsCode?: string;
  constraintId?: string;
  title: string;
  subtitle: string;
  category4m?: Category4M;
  amountClp: string | number | null;
  slipDays: number | null;
  isCriticalPath: boolean | null;
  isHseCritical: boolean;
  shortageQty: number;
  unit?: string;
  materialName?: string;
  poNumber?: string;
  supplierName?: string;
  sku?: string;
  poDispatchRequested?: boolean;
  poDelayDays: number;
  overdueHours: number;
  budgetUsagePct: number;
  matchedContactId?: string;
  matchedContactName?: string;
  matchedContactPhone?: string;
  matchedContactEmail?: string;
  vars: Record<string, string | number>;
}

export type AutomationTriggerType =
  | 'PO_DELAYED_OR_NO_DISPATCH'
  | 'WEEKLY_PLAN_SHORTAGE'
  | 'INBOUND_FIELD_REPORT'
  | 'OPEN_SCHEDULE_CONSTRAINT'
  | 'BUDGET_THRESHOLD_EXCEEDED'
  | 'ACTION_ITEM_OVERDUE';

export type AutomationConditionType =
  | 'MATERIAL_CONTAINS'
  | 'PO_WITHOUT_DISPATCH'
  | 'IS_CRITICAL_PATH'
  | 'MIN_FINANCIAL_IMPACT_CLP'
  | 'MIN_SLIP_DAYS'
  | 'CATEGORY_4M_IS'
  | 'IS_HSE_CRITICAL';

export type AutomationActionType =
  | 'AGENTIC_CONTACT_MISSION'
  | 'NOTIFY_INTERNAL_ROLE'
  | 'CREATE_ACTION_ITEM'
  | 'CREATE_HITL_PROPOSAL'
  | 'EMIT_LIVE_ALERT'
  | 'RECORD_AUDIT_FOLIO';

export interface AutomationTriggerConfig {
  id: string;
  type: AutomationTriggerType;
  params: Record<string, unknown>;
}

export interface AutomationConditionStep {
  id: string;
  type: AutomationConditionType;
  params: Record<string, unknown>;
}

export interface AutomationActionStep {
  id: string;
  type: AutomationActionType;
  params: Record<string, unknown>;
}

export interface AutomationRuleDefinition {
  continuous?: boolean;
  id: string;
  name: string;
  description?: string | null;
  enabled: boolean;
  respectWorkingHours: boolean;
  projectId?: string | null;
  trigger: AutomationTriggerConfig;
  conditions: AutomationConditionStep[];
  actions: AutomationActionStep[];
}

export type SentenceToken =
  | { kind: 'text'; text: string }
  | {
      kind: 'param';
      key: string;
      label: string;
      inputType: 'select' | 'number' | 'text' | 'toggle' | 'textarea' | 'ladder';
      placeholder?: string;
      min?: number;
      max?: number;
      step?: number;
      suffix?: string;
      options?: Array<{ value: string; label: string }>;
    };

export interface CatalogBlockSpec<T extends string> {
  type: T;
  title: string;
  summary: string;
  defaultParams: Record<string, unknown>;
  tokens: SentenceToken[];
  governanceNote?: string;
  compatibleTriggers?: AutomationTriggerType[];
}

export interface TraceSampleItem {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
}

export interface StepExecutionTrace {
  stepId: string;
  stepKind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  stepType: string;
  label: string;
  countBefore: number;
  countAfter: number;
  passed: boolean;
  detail: string;
  sampleItems: TraceSampleItem[];
  simulatedPreviews?: string[];
}

export interface PipelineEvaluationResult {
  deferredByWorkingHours: boolean;
  workingHoursReason?: string;
  bypassedWorkingHoursForHse: boolean;
  initialCount: number;
  matchedItems: SiteWorkingItem[];
  traces: StepExecutionTrace[];
}

export interface StarterAutomationTemplate {
  key: string;
  name: string;
  description: string;
  categoryLabel: string;
  respectWorkingHours: boolean;
  trigger: AutomationTriggerConfig;
  conditions: AutomationConditionStep[];
  actions: AutomationActionStep[];
}

export type TargetResolutionMode =
  | 'PO_SUPPLIER_MATCH'
  | 'CONTACT_BY_TYPE'
  | 'SPECIFIC_CONTACT'
  | 'PROJECT_ROLE';

export interface AgenticMissionActionParams {
  targetMode: TargetResolutionMode;
  contactType?: ContactType;
  contactId?: string;
  projectRole?: ProjectRole;
  specialtyFilter?: string;
  objectiveTemplate: string;
  expectedFields?: string[];
  channelLadder: MissionChannel[];
  slaMinutes: number;
}
