import { PROJECT_ROLE_LABELS } from '../index';
import {
  CONTACT_TYPE_LABELS,
  ContactTypes,
  type AutomationActionType,
  type AutomationConditionType,
  type AutomationTriggerType,
  type CatalogBlockSpec,
  type StarterAutomationTemplate,
} from './types';

const CONTACT_TYPE_OPTIONS = ContactTypes.map((value) => ({
  value,
  label: CONTACT_TYPE_LABELS[value],
}));

const PROJECT_ROLE_OPTIONS = Object.entries(PROJECT_ROLE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const CATEGORY_4M_OPTIONS = [
  { value: 'MATERIALES', label: 'Materiales y Abastecimiento' },
  { value: 'MANO_DE_OBRA', label: 'Mano de Obra y Cuadrillas' },
  { value: 'MAQUINARIA', label: 'Maquinaria y Equipos' },
  { value: 'METODO', label: 'Método, Planos e Ingeniería' },
];

export const TEMPLATE_VARIABLES_HELP: Array<{ token: string; label: string; example: string }> = [
  { token: '{{obra}}', label: 'Nombre de la obra', example: 'Edificio Oficinas Cordillera' },
  { token: '{{material}}', label: 'Material o recurso', example: 'Acero A630-420H' },
  { token: '{{faltante}}', label: 'Cantidad faltante o saldo de la OC', example: '2.700 kg' },
  { token: '{{oc}}', label: 'Número de orden de compra', example: 'OC-2026-412' },
  { token: '{{proveedor}}', label: 'Proveedor o empresa', example: 'AceroSur SpA' },
  { token: '{{dias_atraso}}', label: 'Días de atraso atribuibles a la traba según CPM', example: '3' },
  { token: '{{partida}}', label: 'Partida afectada', example: 'G-04 · Enfierradura losa piso 7' },
  { token: '{{monto_riesgo}}', label: 'Costo marginal según CPM o uso de la cuenta en CLP', example: '$3.700.000' },
];

export const AUTOMATION_TRIGGERS: Record<
  AutomationTriggerType,
  CatalogBlockSpec<AutomationTriggerType>
> = {
  PO_DELAYED_OR_NO_DISPATCH: {
    type: 'PO_DELAYED_OR_NO_DISPATCH',
    title: 'Orden de compra retrasada o sin despacho',
    summary: 'Detecta órdenes abiertas sin despacho pedido o con fecha vencida.',
    defaultParams: { minDelayDays: 0 },
    tokens: [
      { kind: 'text', text: 'Una orden de compra esté sin despacho pedido o lleve al menos' },
      {
        kind: 'param',
        key: 'minDelayDays',
        label: 'Días de retraso mínimo',
        inputType: 'number',
        min: 0,
        max: 60,
        suffix: 'días',
      },
      { kind: 'text', text: 'de retraso' },
    ],
  },
  WEEKLY_PLAN_SHORTAGE: {
    type: 'WEEKLY_PLAN_SHORTAGE',
    title: 'Faltante de material en planificación semanal',
    summary: 'Cruza las partidas DEBE de la semana contra el stock real en bodega.',
    defaultParams: { minShortageQty: 1 },
    tokens: [
      { kind: 'text', text: 'Falte material en bodega para una partida del Plan Semanal con al menos' },
      {
        kind: 'param',
        key: 'minShortageQty',
        label: 'Cantidad mínima faltante',
        inputType: 'number',
        min: 1,
        max: 100000,
        suffix: 'unid.',
      },
      { kind: 'text', text: 'faltantes' },
    ],
  },
  INBOUND_FIELD_REPORT: {
    type: 'INBOUND_FIELD_REPORT',
    title: 'Aviso recibido desde terreno',
    summary: 'Se activa cuando entra un mensaje de WhatsApp, llamada o reporte QR en obra.',
    defaultParams: { channelFilter: 'ANY' },
    tokens: [
      { kind: 'text', text: 'Llegue un aviso desde terreno por' },
      {
        kind: 'param',
        key: 'channelFilter',
        label: 'Canal de origen',
        inputType: 'select',
        options: [
          { value: 'ANY', label: 'cualquier canal (WhatsApp, QR o web)' },
          { value: 'WHATSAPP', label: 'WhatsApp de obra (directo o grupo)' },
          { value: 'PWA_QR', label: 'cartel QR en terreno' },
        ],
      },
    ],
  },
  OPEN_SCHEDULE_CONSTRAINT: {
    type: 'OPEN_SCHEDULE_CONSTRAINT',
    title: 'Traba abierta en cronograma de obra',
    summary: 'Evalúa las trabas activas y su efecto sobre fechas de entrega y sobrecosto.',
    defaultParams: { onlyOpen: true },
    tokens: [
      { kind: 'text', text: 'Exista una traba abierta que afecte partidas del cronograma vigente' },
    ],
  },
  BUDGET_THRESHOLD_EXCEEDED: {
    type: 'BUDGET_THRESHOLD_EXCEEDED',
    title: 'Cuenta de presupuesto sobre umbral',
    summary: 'Revisa las 7 cuentas de obra cuando lo comprometido más gastado supera un %.',
    defaultParams: { minUsagePct: 85 },
    tokens: [
      { kind: 'text', text: 'Una cuenta del presupuesto de obra supere el' },
      {
        kind: 'param',
        key: 'minUsagePct',
        label: 'Porcentaje utilizado',
        inputType: 'number',
        min: 50,
        max: 150,
        suffix: '%',
      },
      { kind: 'text', text: 'entre comprometido y gastado' },
    ],
  },
  ACTION_ITEM_OVERDUE: {
    type: 'ACTION_ITEM_OVERDUE',
    title: 'Tarea interna pendiente o vencida',
    summary: 'Revisa acuerdos o tareas de obra que siguen pendientes pasado su plazo.',
    defaultParams: { minOverdueHours: 4 },
    tokens: [
      { kind: 'text', text: 'Una tarea pendiente de obra lleve más de' },
      {
        kind: 'param',
        key: 'minOverdueHours',
        label: 'Horas sin cerrarse',
        inputType: 'number',
        min: 0,
        max: 240,
        suffix: 'horas',
      },
      { kind: 'text', text: 'abierta sin cerrarse' },
    ],
  },
};

export const AUTOMATION_CONDITIONS: Record<
  AutomationConditionType,
  CatalogBlockSpec<AutomationConditionType>
> = {
  MATERIAL_CONTAINS: {
    type: 'MATERIAL_CONTAINS',
    title: 'Material, partida o texto contiene',
    summary: 'Filtra por un insumo, proveedor o palabra clave específica (ej. fierro, hormigón).',
    defaultParams: { keyword: 'fierro' },
    tokens: [
      { kind: 'text', text: 'El material, partida o detalle menciona' },
      {
        kind: 'param',
        key: 'keyword',
        label: 'Palabra clave',
        inputType: 'text',
        placeholder: 'ej. fierro, hormigón, grúa',
      },
    ],
  },
  PO_WITHOUT_DISPATCH: {
    type: 'PO_WITHOUT_DISPATCH',
    title: 'Estado de despacho de la orden de compra',
    summary: 'Filtra órdenes abiertas cuyo despacho aún no se ha confirmado o solicitado.',
    defaultParams: { mode: 'NO_DISPATCH_OR_LATE' },
    tokens: [
      { kind: 'text', text: 'La orden de compra está' },
      {
        kind: 'param',
        key: 'mode',
        label: 'Condición de OC',
        inputType: 'select',
        options: [
          { value: 'NO_DISPATCH_REQUESTED', label: 'sin despacho solicitado al proveedor' },
          { value: 'PAST_PROMISED_DATE', label: 'atrasada respecto a la fecha comprometida' },
          { value: 'NO_DISPATCH_OR_LATE', label: 'sin despacho pedido o con entrega vencida' },
        ],
      },
    ],
  },
  IS_CRITICAL_PATH: {
    type: 'IS_CRITICAL_PATH',
    title: 'Afecta la ruta crítica',
    summary: 'Usa la holgura del pronóstico vigente. Excluye registros sin cálculo y órdenes sin una única traba vinculada.',
    defaultParams: { mustBeCritical: 'true' },
    tokens: [
      { kind: 'text', text: 'La partida afectada está en' },
      {
        kind: 'param',
        key: 'mustBeCritical',
        label: 'Ruta crítica',
        inputType: 'select',
        options: [
          { value: 'true', label: 'ruta crítica (cero días de holgura)' },
          { value: 'false', label: 'partida con holgura disponible' },
        ],
      },
    ],
  },
  MIN_FINANCIAL_IMPACT_CLP: {
    type: 'MIN_FINANCIAL_IMPACT_CLP',
    title: 'Costo en riesgo mínimo (CLP)',
    summary: 'Compara el sobrecosto que se evitaría al quitar solo esa traba del pronóstico. En cuentas usa el monto comprometido y gastado.',
    defaultParams: { minAmountClp: 1500000 },
    tokens: [
      { kind: 'text', text: 'El impacto económico en riesgo es igual o mayor a' },
      {
        kind: 'param',
        key: 'minAmountClp',
        label: 'Monto mínimo CLP',
        inputType: 'number',
        min: 0,
        step: 250000,
        suffix: 'CLP',
      },
    ],
  },
  MIN_SLIP_DAYS: {
    type: 'MIN_SLIP_DAYS',
    title: 'Días de atraso proyectado',
    summary: 'Compara los días que se adelantaría la entrega al quitar solo esta traba, descontando holguras y atrasos superpuestos.',
    defaultParams: { minDays: 2 },
    tokens: [
      { kind: 'text', text: 'El atraso estimado es de al menos' },
      {
        kind: 'param',
        key: 'minDays',
        label: 'Días de atraso',
        inputType: 'number',
        min: 1,
        max: 60,
        suffix: 'días',
      },
    ],
  },
  CATEGORY_4M_IS: {
    type: 'CATEGORY_4M_IS',
    title: 'Categoría 4M de la causa',
    summary: 'Filtra por Materiales, Mano de Obra, Maquinaria o Método.',
    defaultParams: { category4m: 'MATERIALES' },
    tokens: [
      { kind: 'text', text: 'Corresponde al área' },
      {
        kind: 'param',
        key: 'category4m',
        label: 'Categoría 4M',
        inputType: 'select',
        options: CATEGORY_4M_OPTIONS,
      },
    ],
  },
  IS_HSE_CRITICAL: {
    type: 'IS_HSE_CRITICAL',
    title: 'Riesgo de seguridad en faena (HSE)',
    summary: 'Filtra avisos de accidente, caída, grúa, derrumbe o riesgo vital.',
    defaultParams: { mustBeHse: 'true' },
    tokens: [
      { kind: 'text', text: 'El reporte indica' },
      {
        kind: 'param',
        key: 'mustBeHse',
        label: 'Seguridad HSE',
        inputType: 'select',
        options: [
          { value: 'true', label: 'riesgo grave de seguridad en faena (24/7)' },
          { value: 'false', label: 'incidencia operativa sin riesgo vital' },
        ],
      },
    ],
  },
};

export const AUTOMATION_ACTIONS: Record<
  AutomationActionType,
  CatalogBlockSpec<AutomationActionType>
> = {
  AGENTIC_CONTACT_MISSION: {
    type: 'AGENTIC_CONTACT_MISSION',
    title: 'Gestión autónoma con contacto y escalera de canales',
    summary:
      'Persigue un objetivo concreto con el contacto (llamada, luego WhatsApp, luego correo) hasta conseguir respuesta o escalar.',
    governanceNote:
      'Puede consultar, coordinar fechas y recopilar propuestas; nunca compromete pagos ni aprueba sobrecostos sin visto bueno humano.',
    defaultParams: {
      targetMode: 'PO_SUPPLIER_MATCH',
      contactType: 'SUPPLIER',
      projectRole: 'WAREHOUSE_KEEPER',
      contactId: '',
      objectiveTemplate:
        'Contactar a {{proveedor}} por {{oc}} ({{material}}, faltan {{faltante}}) para la obra {{obra}}. Conseguir fecha y hora exacta de despacho en terreno o confirmar si pueden enviar una entrega parcial urgente antes del inicio de {{partida}}.',
      expectedFieldsText: 'fecha_despacho, cantidad_confirmada, compromiso',
      channelLadder: ['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'],
      slaMinutes: 30,
    },
    tokens: [
      { kind: 'text', text: 'Contactar a' },
      {
        kind: 'param',
        key: 'targetMode',
        label: 'A quién contactar',
        inputType: 'select',
        options: [
          { value: 'PO_SUPPLIER_MATCH', label: 'el proveedor de la OC o material' },
          { value: 'CONTACT_BY_TYPE', label: 'un contacto externo por tipo' },
          { value: 'SPECIFIC_CONTACT', label: 'una persona específica del directorio' },
          { value: 'PROJECT_ROLE', label: 'un responsable interno de la obra' },
        ],
      },
      {
        kind: 'param',
        key: 'contactType',
        label: 'Tipo de contacto externo',
        inputType: 'select',
        options: CONTACT_TYPE_OPTIONS,
      },
      {
        kind: 'param',
        key: 'projectRole',
        label: 'Cargo interno de obra',
        inputType: 'select',
        options: PROJECT_ROLE_OPTIONS,
      },
      { kind: 'text', text: 'esperando' },
      {
        kind: 'param',
        key: 'slaMinutes',
        label: 'Espera entre canales',
        inputType: 'number',
        min: 5,
        max: 480,
        suffix: 'min',
      },
      { kind: 'text', text: 'antes de pasar al siguiente canal.' },
      {
        kind: 'param',
        key: 'channelLadder',
        label: 'Escalera de contacto',
        inputType: 'ladder',
      },
      {
        kind: 'param',
        key: 'objectiveTemplate',
        label: 'Objetivo a conseguir con el contacto',
        inputType: 'textarea',
        placeholder:
          'Ej: Conseguir fecha y hora confirmada de despacho de {{material}} ({{oc}}) o entrega parcial hoy...',
      },
    ],
  },
  NOTIFY_INTERNAL_ROLE: {
    type: 'NOTIFY_INTERNAL_ROLE',
    title: 'Avisar a responsable interno de la obra',
    summary: 'Envía aviso directo por WhatsApp o llamada de voz al cargo seleccionado.',
    defaultParams: {
      channel: 'WHATSAPP',
      projectRole: 'SITE_CHIEF',
      messageTemplate:
        'Aviso Destraba ({{obra}}): {{material}} en {{partida}} presenta {{dias_atraso}} días de riesgo ({{monto_riesgo}}). Revisa opciones en Trabas y Decisiones.',
    },
    tokens: [
      { kind: 'text', text: 'Avisar por' },
      {
        kind: 'param',
        key: 'channel',
        label: 'Canal',
        inputType: 'select',
        options: [
          { value: 'WHATSAPP', label: 'WhatsApp' },
          { value: 'CALL', label: 'Llamada telefónica' },
        ],
      },
      { kind: 'text', text: 'al cargo' },
      {
        kind: 'param',
        key: 'projectRole',
        label: 'Cargo de obra',
        inputType: 'select',
        options: PROJECT_ROLE_OPTIONS,
      },
      { kind: 'text', text: 'con el mensaje:' },
      {
        kind: 'param',
        key: 'messageTemplate',
        label: 'Mensaje a enviar',
        inputType: 'textarea',
      },
    ],
  },
  CREATE_ACTION_ITEM: {
    type: 'CREATE_ACTION_ITEM',
    title: 'Crear tarea pendiente con responsable',
    summary: 'Registra una tarea trazable en el tablero de la obra con fecha límite.',
    defaultParams: {
      ownerRole: 'Adquisiciones',
      dueInDays: 1,
      titleTemplate: 'Cerrar despacho de {{material}} ({{oc}}) para {{partida}}',
    },
    tokens: [
      { kind: 'text', text: 'Asignar tarea a' },
      {
        kind: 'param',
        key: 'ownerRole',
        label: 'Responsable',
        inputType: 'select',
        options: [
          { value: 'Adquisiciones', label: 'Adquisiciones' },
          { value: 'Bodega', label: 'Bodega' },
          { value: 'Jefe de Obra', label: 'Jefe de Obra' },
          { value: 'Jefe de Terreno', label: 'Jefe de Terreno' },
          { value: 'Prevencionista', label: 'Prevencionista de Riesgos' },
        ],
      },
      { kind: 'text', text: 'con plazo de' },
      {
        kind: 'param',
        key: 'dueInDays',
        label: 'Plazo en días',
        inputType: 'number',
        min: 0,
        max: 30,
        suffix: 'días',
      },
      {
        kind: 'param',
        key: 'titleTemplate',
        label: 'Descripción de la tarea',
        inputType: 'text',
      },
    ],
  },
  CREATE_HITL_PROPOSAL: {
    type: 'CREATE_HITL_PROPOSAL',
    title: 'Dejar propuesta en Trabas y Decisiones (requiere visto bueno)',
    summary: 'Prepara el caso con cálculo en pesos/días para aprobación humana en 1 clic.',
    governanceNote: 'Respeta límite de autonomía: ningún gasto ni cambio de plan se aprueba solo.',
    defaultParams: {
      proposalTitleTemplate: 'Evaluar destrabe urgente para {{partida}} ({{material}})',
    },
    tokens: [
      { kind: 'text', text: 'Enviar propuesta a Trabas y Decisiones para aprobación humana:' },
      {
        kind: 'param',
        key: 'proposalTitleTemplate',
        label: 'Título de propuesta',
        inputType: 'text',
      },
    ],
  },
  EMIT_LIVE_ALERT: {
    type: 'EMIT_LIVE_ALERT',
    title: 'Mostrar alerta inmediata en consola',
    summary: 'Despliega aviso en vivo en la barra superior de todos los usuarios conectados.',
    defaultParams: {
      severity: 'NORMAL',
    },
    tokens: [
      { kind: 'text', text: 'Mostrar alerta en pantalla con nivel' },
      {
        kind: 'param',
        key: 'severity',
        label: 'Nivel de alerta',
        inputType: 'select',
        options: [
          { value: 'NORMAL', label: 'operativo (franja azul)' },
          { value: 'HSE_URGENT', label: 'urgente de seguridad (franja roja)' },
        ],
      },
    ],
  },
  RECORD_AUDIT_FOLIO: {
    type: 'RECORD_AUDIT_FOLIO',
    title: 'Registrar folio firmado en bitácora',
    summary: 'Guarda constancia inmutable encadenada con SHA-256 para respaldo de Libro de Obra.',
    defaultParams: {
      folioPrefix: 'AUT',
    },
    tokens: [
      { kind: 'text', text: 'Dejar constancia inmutable en bitácora con prefijo' },
      {
        kind: 'param',
        key: 'folioPrefix',
        label: 'Prefijo de folio',
        inputType: 'select',
        options: [
          { value: 'AUT', label: 'AUT (Automatización operativa)' },
          { value: 'ABA', label: 'ABA (Abastecimiento y OC)' },
          { value: 'HSE', label: 'HSE (Seguridad y prevención)' },
          { value: 'PRE', label: 'PRE (Control presupuestario)' },
        ],
      },
    ],
  },
};

export const STARTER_AUTOMATION_TEMPLATES: StarterAutomationTemplate[] = [
  {
    key: 'po-supplier-chase',
    name: 'Perseguir proveedor por OC sin despacho o atrasada',
    description:
      'Llama automáticamente al proveedor de la orden de compra para conseguir fecha y hora de entrega; si no contesta pasa a WhatsApp, luego correo y escala al Jefe de Obra.',
    categoryLabel: 'Abastecimiento · Escalera omnicanal',
    respectWorkingHours: true,
    trigger: {
      id: 'trg_po_delay',
      type: 'PO_DELAYED_OR_NO_DISPATCH',
      params: { minDelayDays: 0 },
    },
    conditions: [
      {
        id: 'cnd_po_nodispatch',
        type: 'PO_WITHOUT_DISPATCH',
        params: { mode: 'NO_DISPATCH_OR_LATE' },
      },
    ],
    actions: [
      {
        id: 'act_mission_supplier',
        type: 'AGENTIC_CONTACT_MISSION',
        params: {
          targetMode: 'PO_SUPPLIER_MATCH',
          contactType: 'SUPPLIER',
          projectRole: 'PROCUREMENT',
          contactId: '',
          objectiveTemplate:
            'Contactar a {{proveedor}} por la orden {{oc}} de {{material}} ({{faltante}} pendientes) para {{obra}}. Conseguir: 1) fecha y bloque horario confirmado de despacho a obra, 2) posibilidad de despacho parcial hoy para no frenar {{partida}}, y 3) nombre de quien confirma.',
          expectedFieldsText: 'fecha_despacho, cantidad_confirmada, despacho_parcial',
          channelLadder: ['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'],
          slaMinutes: 30,
        },
      },
      {
        id: 'act_audit_po',
        type: 'RECORD_AUDIT_FOLIO',
        params: { folioPrefix: 'ABA' },
      },
    ],
  },
  {
    key: 'weekly-shortage-followup',
    name: 'Destrabar faltante de material en Plan Semanal',
    description:
      'Al detectar stock insuficiente para una partida DEBE, coordina validación con proveedor o bodega y crea tarea formal para Adquisiciones.',
    categoryLabel: 'Plan Semanal · Materiales',
    respectWorkingHours: true,
    trigger: {
      id: 'trg_weekly_shortage',
      type: 'WEEKLY_PLAN_SHORTAGE',
      params: { minShortageQty: 1 },
    },
    conditions: [],
    actions: [
      {
        id: 'act_mission_shortage',
        type: 'AGENTIC_CONTACT_MISSION',
        params: {
          targetMode: 'PO_SUPPLIER_MATCH',
          contactType: 'SUPPLIER',
          projectRole: 'WAREHOUSE_KEEPER',
          contactId: '',
          objectiveTemplate:
            'En {{obra}} faltan {{faltante}} de {{material}} para iniciar {{partida}}. Validar stock físico no ingresado o confirmar con {{proveedor}} ({{oc}}) llegada antes del inicio de faena.',
          expectedFieldsText: 'stock_confirmado, fecha_llegada',
          channelLadder: ['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'],
          slaMinutes: 25,
        },
      },
      {
        id: 'act_task_procurement',
        type: 'CREATE_ACTION_ITEM',
        params: {
          ownerRole: 'Adquisiciones',
          dueInDays: 1,
          titleTemplate: 'Asegurar llegada de {{faltante}} de {{material}} para {{partida}}',
        },
      },
    ],
  },
  {
    key: 'hse-fast-track-247',
    name: 'Protocolo urgente de seguridad en faena (24/7)',
    description:
      'Actúa las 24 horas ante cualquier reporte de accidente o riesgo grave desde terreno: alerta roja en pantalla, llamada a Prevencionista y respaldo en bitácora.',
    categoryLabel: 'Seguridad · Activa 24/7',
    respectWorkingHours: false,
    trigger: {
      id: 'trg_inbound_hse',
      type: 'INBOUND_FIELD_REPORT',
      params: { channelFilter: 'ANY' },
    },
    conditions: [
      {
        id: 'cnd_is_hse',
        type: 'IS_HSE_CRITICAL',
        params: { mustBeHse: 'true' },
      },
    ],
    actions: [
      {
        id: 'act_live_hse',
        type: 'EMIT_LIVE_ALERT',
        params: { severity: 'HSE_URGENT' },
      },
      {
        id: 'act_call_hse',
        type: 'NOTIFY_INTERNAL_ROLE',
        params: {
          channel: 'CALL',
          projectRole: 'HSE_OFFICER',
          messageTemplate:
            'Urgencia de seguridad reportada en {{obra}}: {{partida}}. Confirmar bloqueo preventivo del frente.',
        },
      },
      {
        id: 'act_audit_hse',
        type: 'RECORD_AUDIT_FOLIO',
        params: { folioPrefix: 'HSE' },
      },
    ],
  },
  {
    key: 'critical-path-cost-guard',
    name: 'Escalar traba en Ruta Crítica con alto impacto en pesos',
    description:
      'Cuando una traba en ruta crítica supera $2.000.000 de sobrecosto proyectado, levanta propuesta para visto bueno humano y avisa al Administrador de Obra.',
    categoryLabel: 'Plazo y Costos · Ruta Crítica',
    respectWorkingHours: true,
    trigger: {
      id: 'trg_open_constraint',
      type: 'OPEN_SCHEDULE_CONSTRAINT',
      params: { onlyOpen: true },
    },
    conditions: [
      {
        id: 'cnd_crit_path',
        type: 'IS_CRITICAL_PATH',
        params: { mustBeCritical: 'true' },
      },
      {
        id: 'cnd_min_cost',
        type: 'MIN_FINANCIAL_IMPACT_CLP',
        params: { minAmountClp: 2000000 },
      },
    ],
    actions: [
      {
        id: 'act_hitl_crit',
        type: 'CREATE_HITL_PROPOSAL',
        params: {
          proposalTitleTemplate:
            'Mitigar atraso de {{dias_atraso}} días en {{partida}} (riesgo {{monto_riesgo}})',
        },
      },
      {
        id: 'act_wa_admin',
        type: 'NOTIFY_INTERNAL_ROLE',
        params: {
          channel: 'WHATSAPP',
          projectRole: 'SITE_ADMIN',
          messageTemplate:
            'Atención {{obra}}: traba en ruta crítica ({{partida}}) proyecta {{dias_atraso}} días y {{monto_riesgo}} de sobrecosto. Propuesta lista por aprobar.',
        },
      },
    ],
  },
  {
    key: 'budget-overrun-watch',
    name: 'Alerta temprana de presupuesto sobre 85%',
    description:
      'Detecta cuentas presupuestarias cuyo monto comprometido más gastado supera el 85% y deja constancia para control de costos.',
    categoryLabel: 'Presupuesto · 7 Cuentas',
    respectWorkingHours: true,
    trigger: {
      id: 'trg_budget_pct',
      type: 'BUDGET_THRESHOLD_EXCEEDED',
      params: { minUsagePct: 85 },
    },
    conditions: [],
    actions: [
      {
        id: 'act_wa_chief_budget',
        type: 'NOTIFY_INTERNAL_ROLE',
        params: {
          channel: 'WHATSAPP',
          projectRole: 'SITE_ADMIN',
          messageTemplate:
            'Control presupuestario {{obra}}: la cuenta {{material}} alcanzó alto consumo ({{monto_riesgo}} comprometido/gastado).',
        },
      },
      {
        id: 'act_audit_budget',
        type: 'RECORD_AUDIT_FOLIO',
        params: { folioPrefix: 'PRE' },
      },
    ],
  },
];
