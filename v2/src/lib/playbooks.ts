import OpenAI from 'openai';
import type {
  ChecklistCategory,
  ContactRoleCategory,
  ErpSnapshot,
  PlaybookAutomationStep,
  PlaybookBranchOutcome,
  PlaybookRequirement,
  PlaybookStepType,
  PlaybookTriggerCondition,
  ProjectState,
  TaskPlaybook,
} from './types';

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function createDefaultPlaybooks(): TaskPlaybook[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'pb-ceramica',
      name: 'Instalación de Cerámica',
      description:
        'Requisitos de insumos, herramientas, cuadrilla y condiciones para instalación de cerámica o porcelanato, con flujo condicional en ERP, Bodega, Proveedor y Terreno.',
      keywords: ['ceramica', 'porcelanato', 'revestimiento', 'baldosa', 'piso ceramico'],
      source: 'fixed',
      active: true,
      updatedAt: now,
      requirements: [
        { id: 'req-cer-1', label: 'Cerámica y pegamento adhesivo', category: 'material', skuOrRef: 'BOD-CORD' },
        { id: 'req-cer-2', label: 'Fragüe blanco / color definido', category: 'material', skuOrRef: 'OC-FRAG' },
        { id: 'req-cer-3', label: 'Niveladores y separadores de cerámica', category: 'material', skuOrRef: 'OC-FRAG' },
        { id: 'req-cer-4', label: 'Esmeril angular / cortador de cerámica', category: 'herramienta', skuOrRef: 'HER-TAL-01' },
        { id: 'req-cer-5', label: 'Maestro ceramista / cuadrilla disponible', category: 'mano_obra' },
        { id: 'req-cer-6', label: 'Iluminación y energía eléctrica en recinto', category: 'condicion' },
        { id: 'req-cer-7', label: 'Definición de partida y color de fragüe (Arquitectura)', category: 'arquitectura' },
        { id: 'req-cer-8', label: 'EPP y charla de uso de esmeril al día', category: 'prevencion' },
      ],
      automationSteps: [
        {
          id: 'pbst-cer-1',
          order: 1,
          type: 'ERP_CHECK',
          title: 'Consultar reserva de insumos y herramientas en ERP / Bodega',
          condition: 'Siempre al cargar planificación y cada monitoreo',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 2,
          instruction:
            'Verificar en ERP / sistema de bodega si cerámica, pegamento, fragüe, niveladores y esmeril angular están con stock reservado para la fecha de ejecución ({{fecha}}).',
          waitHours: 0,
        },
        {
          id: 'pbst-cer-2',
          order: 2,
          type: 'CALL',
          title: 'Llamar a Bodeguero para confirmar stock físico / herramientas',
          condition: 'Si en ERP falta stock, reserva o no hay dato en bodega',
          triggerCondition: 'if_erp_missing',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 3,
          targetCategory: 'bodeguero',
          targetTeam: 'Bodega',
          instruction:
            'Hola {{contacto}}, llamamos de Dextraba por "{{tarea}}" ({{zona}}, {{fecha}}). En ERP no aparece reservado: {{insumos}}. ¿Lo tienes físicamente disponible en bodega?',
          waitHours: 2,
        },
        {
          id: 'pbst-cer-3',
          order: 3,
          type: 'CALL',
          title: 'Llamar a Proveedor por despacho / OC urgente',
          condition: 'Si Bodega confirma que no tiene stock o no responde en 2h',
          triggerCondition: 'if_prev_rejected',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'proveedor',
          targetTeam: 'Proveedores',
          instruction:
            'Hola {{contacto}}, llamamos de obra {{obra}} por "{{tarea}}" ({{fecha}}). Necesitamos confirmar fecha de despacho urgente para: {{insumos}}.',
          waitHours: 2,
        },
        {
          id: 'pbst-cer-4',
          order: 4,
          type: 'WHATSAPP',
          title: 'Confirmar disponibilidad del personal que instala cerámica',
          condition: 'Siempre 48h antes del inicio planificado',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" en {{zona}} el {{fecha}}, ¿confirmas que el equipo ceramista está disponible y con EPP/charla de esmeril lista?',
          waitHours: 2,
        },
        {
          id: 'pbst-cer-5',
          order: 5,
          type: 'ESCALATE',
          title: 'Escalar a Jefe de Proyecto si quedan trabas abiertas',
          condition: 'Si algún paso falla o persisten restricciones antes del viernes',
          triggerCondition: 'if_still_blocked',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'jefe_proyecto',
          targetTeam: 'Jefatura',
          instruction:
            'Alerta Dextraba ({{obra}}): "{{tarea}}" ({{fecha}}) mantiene restricciones pendientes ({{insumos}}). Requerimos decisión para no atrasar el inicio.',
          waitHours: 1,
        },
      ],
    },
    {
      id: 'pb-desmontaje',
      name: 'Desmontaje de Puertas y Ventanas',
      description:
        'Chequeo condicional de herramientas, acopio de elementos desmontados, retiro de escombros, protección de vanos y cuadrilla disponible.',
      keywords: ['desmontaje', 'puerta', 'ventana', 'demolicion', 'retiro', 'dismantling'],
      source: 'fixed',
      active: true,
      updatedAt: now,
      requirements: [
        { id: 'req-des-1', label: 'Herramientas de desmontaje (atornillador, barreta, ventosas)', category: 'herramienta' },
        { id: 'req-des-2', label: 'Cuadrilla asignada y disponible para fecha de desmontaje', category: 'mano_obra' },
        { id: 'req-des-3', label: 'Zona de acopio para marcos/hojas y retiro de escombros', category: 'condicion' },
        { id: 'req-des-4', label: 'Protección de vanos y desconexión de servicios cercanos', category: 'prevencion' },
        { id: 'req-des-5', label: 'Plano / inventario de elementos reutilizables vs descarte', category: 'arquitectura' },
      ],
      automationSteps: [
        {
          id: 'pbst-des-1',
          order: 1,
          type: 'ERP_CHECK',
          title: 'Verificar herramientas y contenedores en ERP / Bodega',
          condition: 'Siempre al cargar planificación',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 2,
          instruction:
            'Consultar en ERP / bodega disponibilidad de herramientas de desmontaje y elementos de protección para {{fecha}}.',
          waitHours: 0,
        },
        {
          id: 'pbst-des-2',
          order: 2,
          type: 'WHATSAPP',
          title: 'Confirmar acopio, herramientas y retiro de escombros con Bodega',
          condition: 'Si en ERP falta dato o no hay reserva de acopio/herramientas',
          triggerCondition: 'if_erp_no_source',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'bodeguero',
          targetTeam: 'Bodega',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿están listas las herramientas y habilitada la zona de acopio/retiro?',
          waitHours: 2,
        },
        {
          id: 'pbst-des-3',
          order: 3,
          type: 'WHATSAPP',
          title: 'Confirmar cuadrilla disponible y permisos de seguridad',
          condition: 'Siempre antes del viernes',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" en {{zona}} ({{fecha}}), ¿confirmas cuadrilla disponible, EPP y zona de trabajo segura?',
          waitHours: 2,
        },
        {
          id: 'pbst-des-4',
          order: 4,
          type: 'ESCALATE',
          title: 'Escalar a Jefe de Proyecto por definición de vanos o bloqueos',
          condition: 'Si alguna restricción no se libera o alguien responde NO',
          triggerCondition: 'if_still_blocked',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'jefe_proyecto',
          targetTeam: 'Jefatura',
          instruction:
            'Alerta Dextraba ({{obra}}): "{{tarea}}" ({{fecha}}) tiene restricciones abiertas ({{insumos}}). Favor revisar para liberar inicio.',
          waitHours: 1,
        },
      ],
    },
    {
      id: 'pb-sanitario',
      name: 'Instalación de WC, Vanitorio y Grifería',
      description:
        'Validación condicional de artefactos sanitarios en ERP/OC, bodega, proveedor y gasfíter asignado.',
      keywords: ['wc', 'vanitorio', 'griferia', 'sanitario', 'bano', 'plumbing', 'sifon'],
      source: 'fixed',
      active: true,
      updatedAt: now,
      requirements: [
        { id: 'req-san-1', label: 'Artefactos sanitarios WC / Vanitorio / Grifería', category: 'material', skuOrRef: 'SAN-WC-01' },
        { id: 'req-san-2', label: 'Sellantes, silicona, flexibles y fijaciones', category: 'material' },
        { id: 'req-san-3', label: 'Pruebas de presión y estanqueidad aprobadas', category: 'condicion' },
        { id: 'req-san-4', label: 'Maestro gasfíter / cuadrilla sanitaria disponible', category: 'mano_obra' },
      ],
      automationSteps: [
        {
          id: 'pbst-san-1',
          order: 1,
          type: 'ERP_CHECK',
          title: 'Consultar stock y OC de artefactos sanitarios en ERP',
          condition: 'Siempre al cargar planificación',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 2,
          instruction:
            'Revisar en Cordillera ERP si los artefactos sanitarios y sellantes están recepcionados y reservados para {{fecha}}.',
          waitHours: 0,
        },
        {
          id: 'pbst-san-2',
          order: 2,
          type: 'CALL',
          title: 'Llamar a proveedor por despacho de artefactos sanitarios',
          condition: 'Si en ERP hay OC abierta o falta stock',
          triggerCondition: 'if_erp_missing',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'proveedor',
          targetTeam: 'Proveedores',
          instruction:
            'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). Necesitamos confirmar llegada de: {{insumos}}.',
          waitHours: 2,
        },
        {
          id: 'pbst-san-3',
          order: 3,
          type: 'WHATSAPP',
          title: 'Confirmar gasfíter y pruebas de presión listas',
          condition: 'Siempre 48h antes del inicio',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" en {{zona}} ({{fecha}}), ¿confirmas cuadrilla sanitaria y pruebas de presión listas?',
          waitHours: 2,
        },
        {
          id: 'pbst-san-4',
          order: 4,
          type: 'ESCALATE',
          title: 'Escalar a Jefe de Proyecto si persisten pendientes',
          condition: 'Si falla algún paso o no responde en plazo',
          triggerCondition: 'if_still_blocked',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'jefe_proyecto',
          targetTeam: 'Jefatura',
          instruction:
            'Alerta Dextraba ({{obra}}): "{{tarea}}" ({{fecha}}) mantiene trabas abiertas: {{insumos}}.',
          waitHours: 1,
        },
      ],
    },
    {
      id: 'pb-hormigon',
      name: 'Hormigón, Moldajes y Obra Gruesa',
      description:
        'Control condicional de hormigón/mixer, enfierradura, moldajes, acceso de bomba y liberación estructural.',
      keywords: ['hormigon', 'concreto', 'moldaje', 'losa', 'muro', 'fundacion', 'concrete', 'excavacion'],
      source: 'fixed',
      active: true,
      updatedAt: now,
      requirements: [
        { id: 'req-hor-1', label: 'Hormigón programado / camión mixer confirmado', category: 'material' },
        { id: 'req-hor-2', label: 'Moldajes, puntales y enfierradura en bodega', category: 'material' },
        { id: 'req-hor-3', label: 'Vibrador de inmersión y equipo de bombeo', category: 'herramienta' },
        { id: 'req-hor-4', label: 'Cuadrilla de hormigonado disponible', category: 'mano_obra' },
        { id: 'req-hor-5', label: 'Recepción de enfierradura y planos estructurales', category: 'arquitectura' },
      ],
      automationSteps: [
        {
          id: 'pbst-hor-1',
          order: 1,
          type: 'ERP_CHECK',
          title: 'Verificar reservas de acero, moldajes y OC de hormigón en ERP',
          condition: 'Siempre al cargar planificación',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 2,
          instruction:
            'Consultar en ERP stock de enfierradura, moldajes y programación de proveedor de hormigón para {{fecha}}.',
          waitHours: 0,
        },
        {
          id: 'pbst-hor-2',
          order: 2,
          type: 'CALL',
          title: 'Confirmar despacho de camión mixer con proveedor',
          condition: 'Si falta confirmación en ERP o 48h antes del vaciado',
          triggerCondition: 'if_erp_missing',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'proveedor',
          targetTeam: 'Proveedores',
          instruction:
            'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). ¿Confirmas programación de despacho de {{insumos}}?',
          waitHours: 2,
        },
        {
          id: 'pbst-hor-3',
          order: 3,
          type: 'WHATSAPP',
          title: 'Confirmar cuadrilla y equipos en terreno',
          condition: 'Siempre antes del inicio',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas cuadrilla y equipos de hormigonado listos?',
          waitHours: 2,
        },
        {
          id: 'pbst-hor-4',
          order: 4,
          type: 'ESCALATE',
          title: 'Escalar a Jefe de Proyecto por liberación estructural',
          condition: 'Si faltan aprobaciones o falla un paso anterior',
          triggerCondition: 'if_still_blocked',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'jefe_proyecto',
          targetTeam: 'Jefatura',
          instruction:
            'Alerta Dextraba ({{obra}}): "{{tarea}}" ({{fecha}}) tiene restricciones abiertas: {{insumos}}.',
          waitHours: 1,
        },
      ],
    },
    {
      id: 'pb-universal',
      name: 'Base Universal (Cualquier Partida)',
      description:
        'Plantilla fija condicional que se aplica automáticamente a cualquier partida sin receta específica.',
      isUniversalBase: true,
      keywords: [],
      source: 'fixed',
      active: true,
      updatedAt: now,
      requirements: [
        { id: 'req-uni-1', label: 'Materiales e insumos principales reservados en bodega / ERP', category: 'material' },
        { id: 'req-uni-2', label: 'Herramientas y equipos disponibles', category: 'herramienta' },
        { id: 'req-uni-3', label: 'Personal / cuadrilla disponible para la fecha planificada', category: 'mano_obra' },
        { id: 'req-uni-4', label: 'Condiciones de terreno (acceso, despeje, energía / iluminación)', category: 'condicion' },
        { id: 'req-uni-5', label: 'Permisos de trabajo y seguridad laboral confirmados', category: 'prevencion' },
        { id: 'req-uni-6', label: 'Planos y especificaciones aprobadas', category: 'arquitectura' },
      ],
      automationSteps: [
        {
          id: 'pbst-uni-1',
          order: 1,
          type: 'ERP_CHECK',
          title: 'Consultar en ERP / Bodega si los insumos están reservados para la fecha',
          condition: 'Siempre al cargar planificación',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 2,
          instruction:
            'Revisar en ERP / sistema de bodega si los materiales y herramientas requeridos para "{{tarea}}" están reservados para {{fecha}}.',
          waitHours: 0,
        },
        {
          id: 'pbst-uni-2',
          order: 2,
          type: 'CALL',
          title: 'Llamar a Bodeguero si en ERP falta stock o no existe dato',
          condition: 'Si en ERP falta stock o reserva',
          triggerCondition: 'if_erp_missing',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'goto_step',
          onFailureNextStepOrder: 3,
          targetCategory: 'bodeguero',
          targetTeam: 'Bodega',
          instruction:
            'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). En ERP no aparece reserva de: {{insumos}}. ¿Está disponible físicamente en bodega?',
          waitHours: 2,
        },
        {
          id: 'pbst-uni-3',
          order: 3,
          type: 'CALL',
          title: 'Llamar a Proveedor si Bodega no tiene stock',
          condition: 'Si Bodega responde NO o no contesta en 2h',
          triggerCondition: 'if_prev_rejected',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'proveedor',
          targetTeam: 'Proveedores',
          instruction:
            'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). Necesitamos confirmar stock o entrega de: {{insumos}}.',
          waitHours: 2,
        },
        {
          id: 'pbst-uni-4',
          order: 4,
          type: 'WHATSAPP',
          title: 'Confirmar disponibilidad del personal para el día planificado',
          condition: 'Siempre 48h antes del inicio',
          triggerCondition: 'always',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" en {{zona}} ({{fecha}}), ¿confirmas que el personal asignado está disponible y listo?',
          waitHours: 2,
        },
        {
          id: 'pbst-uni-5',
          order: 5,
          type: 'ESCALATE',
          title: 'Escalar a Jefe de Proyecto si persisten restricciones',
          condition: 'Si algún paso falla o no se libera antes del cierre',
          triggerCondition: 'if_still_blocked',
          onSuccessAction: 'resolve_item',
          onFailureAction: 'escalate',
          targetCategory: 'jefe_proyecto',
          targetTeam: 'Jefatura',
          instruction:
            'Alerta Dextraba ({{obra}}): "{{tarea}}" ({{fecha}}) mantiene pendientes: {{insumos}}.',
          waitHours: 1,
        },
      ],
    },
  ];
}

export function ensurePlaybooks(state: ProjectState): TaskPlaybook[] {
  if (!Array.isArray(state.playbooks) || state.playbooks.length === 0) {
    state.playbooks = createDefaultPlaybooks();
    return state.playbooks;
  }

  // Upgrade any legacy steps that don't yet have structured conditionals
  for (const pb of state.playbooks) {
    pb.automationSteps = pb.automationSteps.map((s, idx) => {
      if (s.triggerCondition && s.onSuccessAction && s.onFailureAction) return s;
      const defaultTrigger: PlaybookTriggerCondition =
        s.type === 'ERP_CHECK'
          ? 'always'
          : s.type === 'ESCALATE'
            ? 'if_still_blocked'
            : idx === 1
              ? 'if_erp_missing'
              : 'always';
      const defaultFailure: PlaybookBranchOutcome =
        idx < pb.automationSteps.length - 1 ? 'next_step' : 'escalate';
      return {
        ...s,
        triggerCondition: s.triggerCondition || defaultTrigger,
        onSuccessAction: s.onSuccessAction || 'resolve_item',
        onFailureAction: s.onFailureAction || defaultFailure,
      };
    });
  }
  return state.playbooks;
}

export function matchPlaybookForTask(
  taskTitle: string,
  playbooks: TaskPlaybook[],
): TaskPlaybook {
  const norm = normalize(taskTitle);
  const active = playbooks.filter((p) => p.active);

  let best: TaskPlaybook | undefined;
  let bestScore = 0;

  for (const pb of active) {
    if (pb.isUniversalBase) continue;
    let score = 0;
    if (norm.includes(normalize(pb.name)) || normalize(pb.name).includes(norm)) {
      score += 5;
    }
    for (const kw of pb.keywords) {
      const k = normalize(kw);
      if (k.length >= 3 && norm.includes(k)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = pb;
    }
  }

  return (
    best ||
    active.find((p) => p.isUniversalBase) ||
    playbooks[0] ||
    createDefaultPlaybooks()[0]
  );
}

const VALID_CATS: ChecklistCategory[] = [
  'material',
  'herramienta',
  'mano_obra',
  'prevencion',
  'arquitectura',
  'condicion',
];
const VALID_STEP_TYPES: PlaybookStepType[] = ['ERP_CHECK', 'WHATSAPP', 'CALL', 'ESCALATE'];
const VALID_ROLES: ContactRoleCategory[] = ['jefe_proyecto', 'proveedor', 'obrero', 'bodeguero'];
const VALID_TRIGGERS: PlaybookTriggerCondition[] = [
  'always',
  'if_erp_missing',
  'if_erp_no_source',
  'if_prev_rejected',
  'if_no_reply',
  'if_still_blocked',
];
const VALID_OUTCOMES: PlaybookBranchOutcome[] = [
  'resolve_item',
  'next_step',
  'goto_step',
  'escalate',
];

export async function generatePlaybookWithAI(
  taskName: string,
  erp?: ErpSnapshot,
): Promise<{ playbook: TaskPlaybook; usedAi: boolean }> {
  const now = new Date().toISOString();
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();

  if (apiKey && apiKey.length > 10) {
    try {
      const client = new OpenAI({
        apiKey,
        baseURL: process.env.OPENAI_BASE_URL || undefined,
      });

      const erpHint =
        erp?.online && erp.products.length > 0
          ? `Productos en ERP disponibles: ${erp.products
              .slice(0, 10)
              .map((p) => `${p.code} (${p.name})`)
              .join(', ')}.`
          : '';

      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.25,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Eres un experto en Last Planner System (construcción en Chile).
Genera una receta completa (Playbook) CON CONDICIONALES para la partida solicitada:
1. "description": breve descripción de 1 línea.
2. "keywords": 3-5 palabras clave en minúscula sin tildes.
3. "requirements": 5 a 7 requisitos concretos (materiales, herramientas, mano de obra, terreno, seguridad, planos).
4. "automationSteps": 5 pasos condicionales (ej: Paso 1 ERP_CHECK -> si falta en ERP ir a Paso 2 CALL Bodega -> si Bodega no tiene ir a Paso 3 CALL Proveedores -> Paso 4 WHATSAPP Cuadrilla Terreno -> Paso 5 ESCALATE Jefatura).
Cada paso debe incluir:
- "triggerCondition": "always|if_erp_missing|if_erp_no_source|if_prev_rejected|if_no_reply|if_still_blocked"
- "onSuccessAction": "resolve_item|next_step"
- "onFailureAction": "next_step|goto_step|escalate"

Responde SOLO JSON:
{
  "description": "...",
  "keywords": ["..."],
  "requirements": [
    {"label": "...", "category": "material|herramienta|mano_obra|prevencion|arquitectura|condicion", "skuOrRef": "opcional"}
  ],
  "automationSteps": [
    {
      "type": "ERP_CHECK|WHATSAPP|CALL|ESCALATE",
      "title": "...",
      "condition": "...",
      "triggerCondition": "always|if_erp_missing|if_erp_no_source|if_prev_rejected|if_no_reply|if_still_blocked",
      "onSuccessAction": "resolve_item|next_step",
      "onFailureAction": "next_step|goto_step|escalate",
      "targetCategory": "proveedor|obrero|bodeguero|jefe_proyecto",
      "targetTeam": "Proveedores|Cuadrilla Terreno|Bodega|Jefatura",
      "instruction": "Plantilla con {{contacto}}, {{tarea}}, {{zona}}, {{fecha}}, {{insumos}}, {{obra}}",
      "waitHours": 2
    }
  ]
}`,
          },
          {
            role: 'user',
            content: `Partida: ${taskName}\n${erpHint}`,
          },
        ],
      });

      const raw = completion.choices[0]?.message?.content;
      if (raw) {
        const parsed = JSON.parse(raw) as {
          description?: string;
          keywords?: string[];
          requirements?: Array<{ label?: string; category?: string; skuOrRef?: string }>;
          automationSteps?: Array<{
            type?: string;
            title?: string;
            condition?: string;
            triggerCondition?: string;
            onSuccessAction?: string;
            onFailureAction?: string;
            targetCategory?: string;
            targetTeam?: string;
            instruction?: string;
            waitHours?: number;
          }>;
        };

        const requirements: PlaybookRequirement[] = (parsed.requirements || [])
          .filter((r) => r.label && r.label.trim())
          .slice(0, 8)
          .map((r, i) => ({
            id: `req-ai-${Date.now()}-${i}`,
            label: r.label!.trim(),
            category: VALID_CATS.includes(r.category as ChecklistCategory)
              ? (r.category as ChecklistCategory)
              : 'condicion',
            skuOrRef: r.skuOrRef?.trim() || undefined,
          }));

        const automationSteps: PlaybookAutomationStep[] = (parsed.automationSteps || [])
          .filter((s) => s.title && s.title.trim())
          .slice(0, 6)
          .map((s, i) => {
            const type = VALID_STEP_TYPES.includes(s.type as PlaybookStepType)
              ? (s.type as PlaybookStepType)
              : 'WHATSAPP';
            const targetCategory =
              type === 'ERP_CHECK'
                ? undefined
                : VALID_ROLES.includes(s.targetCategory as ContactRoleCategory)
                  ? (s.targetCategory as ContactRoleCategory)
                  : type === 'CALL'
                    ? 'proveedor'
                    : type === 'ESCALATE'
                      ? 'jefe_proyecto'
                      : 'obrero';
            const triggerCondition = VALID_TRIGGERS.includes(
              s.triggerCondition as PlaybookTriggerCondition,
            )
              ? (s.triggerCondition as PlaybookTriggerCondition)
              : type === 'ERP_CHECK'
                ? 'always'
                : type === 'ESCALATE'
                  ? 'if_still_blocked'
                  : 'if_erp_missing';
            const onSuccessAction = VALID_OUTCOMES.includes(
              s.onSuccessAction as PlaybookBranchOutcome,
            )
              ? (s.onSuccessAction as PlaybookBranchOutcome)
              : 'resolve_item';
            const onFailureAction = VALID_OUTCOMES.includes(
              s.onFailureAction as PlaybookBranchOutcome,
            )
              ? (s.onFailureAction as PlaybookBranchOutcome)
              : type === 'ESCALATE'
                ? 'escalate'
                : 'next_step';

            return {
              id: `pbst-ai-${Date.now()}-${i}`,
              order: i + 1,
              type,
              title: s.title!.trim(),
              condition: String(s.condition || 'Antes del inicio planificado').trim(),
              triggerCondition,
              onSuccessAction,
              onFailureAction,
              targetCategory,
              targetTeam: s.targetTeam?.trim() || undefined,
              instruction:
                String(s.instruction || '').trim() ||
                'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas disponibilidad de {{insumos}}?',
              waitHours: type === 'ERP_CHECK' ? 0 : Number(s.waitHours) || 2,
            };
          });

        if (requirements.length > 0 && automationSteps.length > 0) {
          const keywords =
            Array.isArray(parsed.keywords) && parsed.keywords.length > 0
              ? parsed.keywords.map((k) => normalize(String(k))).filter(Boolean)
              : normalize(taskName)
                  .split(/\s+/)
                  .filter((w) => w.length >= 4);

          return {
            usedAi: true,
            playbook: {
              id: `pb-ai-${Date.now()}`,
              name: taskName.trim(),
              description:
                String(parsed.description || '').trim() ||
                `Receta condicional generada con IA para ${taskName.trim()}.`,
              keywords,
              requirements,
              automationSteps,
              source: 'ai',
              active: true,
              updatedAt: now,
            },
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // Deterministic fallback based on universal base
  const base = createDefaultPlaybooks().find((p) => p.isUniversalBase)!;
  return {
    usedAi: false,
    playbook: {
      id: `pb-user-${Date.now()}`,
      name: taskName.trim(),
      description: `Receta base condicional para ${taskName.trim()}.`,
      keywords: normalize(taskName)
        .split(/\s+/)
        .filter((w) => w.length >= 4),
      requirements: base.requirements.map((r, i) => ({
        ...r,
        id: `req-${Date.now()}-${i}`,
      })),
      automationSteps: base.automationSteps.map((s, i) => ({
        ...s,
        id: `pbst-${Date.now()}-${i}`,
      })),
      source: 'user',
      active: true,
      updatedAt: now,
    },
  };
}
