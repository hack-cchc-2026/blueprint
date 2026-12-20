import OpenAI from 'openai';
import type {
  AutomationChannel,
  ChecklistCategory,
  ContactRoleCategory,
  ErpSnapshot,
  ProjectState,
  RestrictionAutomationBlueprint,
  RestrictionCatalogItem,
} from './types';

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function createDefaultRestrictionCatalog(): RestrictionCatalogItem[] {
  return [
    // === CATÁLOGO FIJO UNIVERSAL (aplica a TODA tarea de obra) ===
    {
      id: 'cat-univ-materiales',
      label: 'Materiales e insumos disponibles en bodega / ERP',
      category: 'material',
      scope: 'universal',
      checkType: 'erp',
      automation: {
        channel: 'CALL',
        targetCategory: 'proveedor',
        targetTeam: 'Proveedores',
        messageTemplate:
          'Hola {{contacto}}, llamamos de obra {{obra}} por la partida "{{tarea}}" ({{fecha}}). Necesitamos confirmar stock o despacho de: {{item}}.',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-univ-herramientas',
      label: 'Herramientas y equipos disponibles en bodega',
      category: 'herramienta',
      scope: 'universal',
      checkType: 'erp',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'bodeguero',
        targetTeam: 'Bodega',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas disponibilidad en bodega de: {{item}}?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-univ-mano-obra',
      label: 'Cuadrilla / mano de obra asignada y confirmada',
      category: 'mano_obra',
      scope: 'universal',
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'obrero',
        targetTeam: 'Cuadrilla Terreno',
        messageTemplate:
          'Hola {{contacto}}, ¿confirmas disponibilidad del equipo para ejecutar "{{tarea}}" en {{zona}} a partir del {{fecha}}?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-univ-terreno',
      label: 'Condiciones de terreno (acceso, despeje, energía / iluminación)',
      category: 'condicion',
      scope: 'universal',
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'bodeguero',
        targetTeam: 'Bodega',
        messageTemplate:
          'Hola {{contacto}}, antes de iniciar "{{tarea}}" en {{zona}} ({{fecha}}), ¿confirmas acceso despejado, energía e iluminación en el frente?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-univ-seguridad',
      label: 'Permisos de trabajo, EPP y charla de seguridad al día',
      category: 'prevencion',
      scope: 'universal',
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'obrero',
        targetTeam: 'Cuadrilla Terreno',
        messageTemplate:
          'Hola {{contacto}}, antes de partir "{{tarea}}" ({{fecha}}) necesitamos confirmar que EPP, charla y permisos de seguridad estén listos. ¿Confirmas?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-univ-planos',
      label: 'Planos, trazado y especificaciones aprobadas',
      category: 'arquitectura',
      scope: 'universal',
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'jefe_proyecto',
        targetTeam: 'Jefatura',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas que los planos, trazado y especificaciones están aprobados para ejecución?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },

    // === CATÁLOGO POR ESPECIALIDAD (se activa automáticamente según la partida) ===
    {
      id: 'cat-spec-desmontaje-acopio',
      label: 'Zona de acopio y retiro de escombros / elementos desmontados',
      category: 'condicion',
      scope: 'specialty',
      taskKeywords: ['desmontaje', 'demolicion', 'retiro', 'puerta', 'ventana', 'dismantling', 'removal'],
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'bodeguero',
        targetTeam: 'Bodega',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿está habilitada la zona de acopio y retiro para los elementos desmontados?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-spec-desmontaje-vanos',
      label: 'Protección de vanos y desconexión de servicios cercanos',
      category: 'prevencion',
      scope: 'specialty',
      taskKeywords: ['desmontaje', 'puerta', 'ventana', 'tabique', 'demolicion'],
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'jefe_proyecto',
        targetTeam: 'Jefatura',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas protección perimetral de vanos y corte de servicios eléctricos cercanos?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-spec-ceramica-frague',
      label: 'Fragüe, separadores y niveladores de cerámica',
      category: 'material',
      scope: 'specialty',
      taskKeywords: ['ceramica', 'porcelanato', 'revestimiento', 'piso'],
      checkType: 'erp',
      automation: {
        channel: 'CALL',
        targetCategory: 'proveedor',
        targetTeam: 'Proveedores',
        messageTemplate:
          'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). Necesitamos confirmar entrega de fragüe, separadores y niveladores.',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-spec-hormigon-moldaje',
      label: 'Moldajes, enfierradura y programación de camión mixer',
      category: 'material',
      scope: 'specialty',
      taskKeywords: ['hormigon', 'concreto', 'losa', 'muro', 'fundacion', 'concrete'],
      checkType: 'erp',
      automation: {
        channel: 'CALL',
        targetCategory: 'proveedor',
        targetTeam: 'Proveedores',
        messageTemplate:
          'Hola {{contacto}}, llamamos de {{obra}} por "{{tarea}}" ({{fecha}}). ¿Confirmas disponibilidad de hormigón/camión mixer y materiales de moldaje?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
    {
      id: 'cat-spec-sanitario-pruebas',
      label: 'Pruebas de estanqueidad y presión en red sanitaria',
      category: 'condicion',
      scope: 'specialty',
      taskKeywords: ['wc', 'sanitario', 'griferia', 'bano', 'agua', 'plumbing'],
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'obrero',
        targetTeam: 'Cuadrilla Terreno',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿están listas las pruebas de presión y puntos de agua para la instalación?',
        waitHours: 2,
      },
      source: 'fixed',
      active: true,
    },
  ];
}

export function ensureRestrictionCatalog(state: ProjectState): RestrictionCatalogItem[] {
  if (!Array.isArray(state.restrictionCatalog) || state.restrictionCatalog.length === 0) {
    state.restrictionCatalog = createDefaultRestrictionCatalog();
  }
  return state.restrictionCatalog;
}

export function matchCatalogItemsForTask(
  taskTitle: string,
  catalog: RestrictionCatalogItem[],
): RestrictionCatalogItem[] {
  const normTitle = normalize(taskTitle);
  return catalog.filter((item) => {
    if (!item.active) return false;
    if (item.scope === 'universal') return true;
    const keywords = item.taskKeywords || [];
    return keywords.some((kw) => kw.trim().length >= 3 && normTitle.includes(normalize(kw)));
  });
}

export function renderAutomationMessage(
  template: string,
  vars: {
    contacto: string;
    tarea: string;
    zona: string;
    fecha: string;
    item: string;
    obra: string;
  },
): string {
  return template
    .replace(/\{\{contacto\}\}/gi, vars.contacto)
    .replace(/\{\{tarea\}\}/gi, vars.tarea)
    .replace(/\{\{zona\}\}/gi, vars.zona)
    .replace(/\{\{fecha\}\}/gi, vars.fecha)
    .replace(/\{\{item\}\}/gi, vars.item)
    .replace(/\{\{obra\}\}/gi, vars.obra);
}

export interface SuggestedRestrictionWithAutomation {
  label: string;
  category: ChecklistCategory;
  checkType: 'erp' | 'automation';
  skuOrRef?: string;
  automation: RestrictionAutomationBlueprint;
}

const VALID_CATEGORIES: ChecklistCategory[] = [
  'material',
  'herramienta',
  'mano_obra',
  'prevencion',
  'arquitectura',
  'condicion',
];

const VALID_CHANNELS: AutomationChannel[] = ['WHATSAPP', 'CALL', 'ESCALATE'];
const VALID_ROLES: ContactRoleCategory[] = ['jefe_proyecto', 'proveedor', 'obrero', 'bodeguero'];

export async function suggestTaskRestrictionsWithAI(params: {
  taskTitle: string;
  zone: string;
  plannedDate: string;
  existingLabels: string[];
  erp?: ErpSnapshot;
}): Promise<{
  items: SuggestedRestrictionWithAutomation[];
  usedAi: boolean;
}> {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  const existingNorm = new Set(params.existingLabels.map(normalize));

  if (apiKey && apiKey.length > 10) {
    try {
      const client = new OpenAI({
        apiKey,
        baseURL: process.env.OPENAI_BASE_URL || undefined,
      });

      const erpHint =
        params.erp?.online && params.erp.products.length > 0
          ? `Productos en ERP: ${params.erp.products
              .slice(0, 12)
              .map((p) => `${p.code}:${p.name}(disp:${p.availableStock})`)
              .join(', ')}`
          : 'ERP sin productos específicos para esta partida.';

      const completion = await client.chat.completions.create({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0.25,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Eres un experto en Last Planner System (construcción en Chile).
Para la partida dada, sugiere 3 a 4 restricciones ESPECÍFICAS y técnicas que NO estén ya cubiertas en la lista existente.
Cada restricción DEBE incluir su automatización recomendada (canal, rol responsable y mensaje plantilla con {{contacto}}, {{tarea}}, {{zona}}, {{fecha}}, {{item}}).
Devuelve SOLO JSON:
{
  "items": [
    {
      "label": "Nombre concreto de la restricción",
      "category": "material|herramienta|mano_obra|prevencion|arquitectura|condicion",
      "checkType": "erp|automation",
      "skuOrRef": "opcional",
      "channel": "WHATSAPP|CALL|ESCALATE",
      "targetCategory": "jefe_proyecto|proveedor|obrero|bodeguero",
      "messageTemplate": "Hola {{contacto}}, para \"{{tarea}}\" ({{zona}}, {{fecha}}), ¿confirmas {{item}}?"
    }
  ]
}`,
          },
          {
            role: 'user',
            content: `Partida: ${params.taskTitle}
Zona: ${params.zone}
Fecha planificada: ${params.plannedDate}
Restricciones ya existentes (NO repetir): ${params.existingLabels.join(' | ') || 'Ninguna'}
${erpHint}`,
          },
        ],
      });

      const raw = completion.choices[0]?.message?.content;
      if (raw) {
        const parsed = JSON.parse(raw) as {
          items?: Array<{
            label?: string;
            category?: string;
            checkType?: string;
            skuOrRef?: string;
            channel?: string;
            targetCategory?: string;
            messageTemplate?: string;
          }>;
        };

        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          const items: SuggestedRestrictionWithAutomation[] = [];
          for (const rawItem of parsed.items.slice(0, 4)) {
            const label = String(rawItem.label || '').trim();
            if (!label || existingNorm.has(normalize(label))) continue;
            const category = VALID_CATEGORIES.includes(rawItem.category as ChecklistCategory)
              ? (rawItem.category as ChecklistCategory)
              : 'condicion';
            const channel = VALID_CHANNELS.includes(rawItem.channel as AutomationChannel)
              ? (rawItem.channel as AutomationChannel)
              : category === 'material'
                ? 'CALL'
                : 'WHATSAPP';
            const targetCategory = VALID_ROLES.includes(
              rawItem.targetCategory as ContactRoleCategory,
            )
              ? (rawItem.targetCategory as ContactRoleCategory)
              : category === 'material'
                ? 'proveedor'
                : category === 'arquitectura'
                  ? 'jefe_proyecto'
                  : category === 'herramienta' || category === 'condicion'
                    ? 'bodeguero'
                    : 'obrero';
            const messageTemplate =
              String(rawItem.messageTemplate || '').trim() ||
              `Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas que está listo: {{item}}?`;

            items.push({
              label,
              category,
              checkType: rawItem.checkType === 'erp' ? 'erp' : 'automation',
              skuOrRef: rawItem.skuOrRef ? String(rawItem.skuOrRef).trim() : undefined,
              automation: {
                channel,
                targetCategory,
                messageTemplate,
                waitHours: 2,
              },
            });
          }

          if (items.length > 0) {
            return { items, usedAi: true };
          }
        }
      }
    } catch {
      // Fallback below
    }
  }

  // Deterministic fallback when OpenAI is unavailable
  const fallbackCandidates: SuggestedRestrictionWithAutomation[] = [
    {
      label: `Verificación técnica previa para ${params.taskTitle}`,
      category: 'condicion',
      checkType: 'automation',
      automation: {
        channel: 'WHATSAPP',
        targetCategory: 'jefe_proyecto',
        messageTemplate:
          'Hola {{contacto}}, ¿confirmas condiciones técnicas previas liberadas para "{{tarea}}" ({{zona}}, {{fecha}})?',
        waitHours: 2,
      },
    },
    {
      label: `Insumos específicos y acopio para ${params.taskTitle}`,
      category: 'material',
      checkType: 'erp',
      automation: {
        channel: 'CALL',
        targetCategory: 'proveedor',
        messageTemplate:
          'Hola {{contacto}}, llamamos de {{obra}} para confirmar despacho de insumos para "{{tarea}}" ({{fecha}}).',
        waitHours: 2,
      },
    },
  ];
  const fallback = fallbackCandidates.filter((f) => !existingNorm.has(normalize(f.label)));

  return { items: fallback, usedAi: false };
}
