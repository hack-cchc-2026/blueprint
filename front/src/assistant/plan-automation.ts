import { assistantCredential } from '@shared/assistant';
import { z } from 'zod';
import {
  ApiError,
  request,
  type AutomationCatalogResponse,
  type ExternalContactItem,
  type ProjectItem,
} from '../lib/api';
import { buildRuleDraft, create } from './automation-draft';
import { findOne, normalize } from './tools';

const selection = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('clarify'), question: z.string().trim().min(1) }),
  z.object({ tool: z.literal('create_automation'), args: create.strict() }),
]);

// A small set of unambiguous sentences also works without a model. Match the
// whole instruction so an extra condition or negation never gets dropped.
function localRule(message: string) {
  const text = normalize(message).replace(/\s+/g, ' ').replace(/[.!]$/, '');
  const match = text.match(
    /^(?:si|cuando) (.+?),? (?:entonces )?(muestra|genera|emite|registra|avisa) (.+)$/,
  );
  if (!match) return;
  const [, when, verb, what] = match;
  const budget = when.match(
    /^(?:una cuenta del? |el )?presupuesto (?:super[ae]|alcanza|alcance|lleg(?:a|ue) a) (?:el )?(\d+)\s*%$/,
  );
  const task = when.match(/^una tarea (?:llev[ae]|cumpl[ae]) (\d+) horas? (?:abierta|sin cerrar|pendiente)$/);
  const po = when.match(
    /^una (?:oc|orden de compra) (?:llev[ae] (\d+) dias? de (?:atraso|retraso)|est[ae] sin despacho)$/,
  );
  const shortage = when.match(
    /^falt[ae]n? (?:(?:al menos )?(\d+) unidades? de )?(material(?:es)?|acero|fierro|cemento|hormigon)(?: en (?:bodega|el plan semanal))?$/,
  );
  const conditions = [];
  let trigger, name;
  if (budget) {
    trigger = { type: 'BUDGET_THRESHOLD_EXCEEDED', params: { minUsagePct: Number(budget[1]) } };
    name = 'Presupuesto al ' + budget[1] + '%';
  } else if (task) {
    trigger = { type: 'ACTION_ITEM_OVERDUE', params: { minOverdueHours: Number(task[1]) } };
    name = 'Tarea abierta por ' + task[1] + ' h';
  } else if (po) {
    trigger = { type: 'PO_DELAYED_OR_NO_DISPATCH', params: { minDelayDays: Number(po[1] || 0) } };
    conditions.push({
      type: 'PO_WITHOUT_DISPATCH',
      params: { mode: po[1] ? 'PAST_PROMISED_DATE' : 'NO_DISPATCH_REQUESTED' },
    });
    name = po[1] ? 'OC con atraso de ' + po[1] + ' días' : 'OC sin despacho';
  } else if (shortage) {
    trigger = { type: 'WEEKLY_PLAN_SHORTAGE', params: { minShortageQty: Number(shortage[1] || 1) } };
    const keyword = shortage[2] === 'hormigon' ? 'hormigón' : shortage[2];
    if (!keyword.startsWith('material')) conditions.push({ type: 'MATERIAL_CONTAINS', params: { keyword } });
    name = 'Faltante de ' + keyword;
  } else if (/^una traba afect[ae] la ruta critica$/.test(when)) {
    trigger = { type: 'OPEN_SCHEDULE_CONSTRAINT' };
    conditions.push({ type: 'IS_CRITICAL_PATH' });
    name = 'Traba en la ruta crítica';
  } else return;

  let action;
  if (verb === 'avisa') {
    const role = what.match(
      /^(?:por whatsapp )?al? (jefe de obra|jefe de terreno|obrero|adquisiciones|bodega|prevencionista)(?: por whatsapp)?$/,
    )?.[1];
    const roles: Record<string, string> = {
      'jefe de obra': 'SITE_CHIEF',
      'jefe de terreno': 'FIELD_CHIEF',
      obrero: 'FIELD_WORKER',
      adquisiciones: 'PROCUREMENT',
      bodega: 'WAREHOUSE_KEEPER',
      prevencionista: 'HSE_OFFICER',
    };
    if (!role) return;
    action = {
      type: 'NOTIFY_INTERNAL_ROLE',
      params: {
        channel: 'WHATSAPP',
        projectRole: roles[role],
        messageTemplate: '{{obra}} · ' + name + '. Revisa {{partida}}.',
      },
    };
  } else if (verb === 'registra' && /^(?:un folio|el caso|el evento) en (?:la )?bitacora$/.test(what)) {
    action = { type: 'RECORD_AUDIT_FOLIO' };
  } else if (verb !== 'registra' && /^una alerta(?: en pantalla)?$/.test(what)) {
    action = { type: 'EMIT_LIVE_ALERT' };
  } else return;
  return { tool: 'create_automation', args: { name, trigger, conditions, actions: [action] } };
}

async function propose(message: string, signal: AbortSignal) {
  const local = localRule(message);
  if (local) return local;
  try {
    return await request<unknown>('/ai/automation-draft', {
      method: 'POST',
      signal,
      body: JSON.stringify({ message }),
    });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ApiError && [404, 502, 503, 504].includes(error.status)) {
      throw new Error(
        'No pude interpretar la instrucción. Prueba con uno de los ejemplos o usa «Nueva regla».',
      );
    }
    throw error;
  }
}

export async function planAutomation(
  instruction: string,
  selectedId: string | null,
  projects: ProjectItem[],
  canWriteGlobal: boolean,
  catalog: AutomationCatalogResponse,
  contacts: ExternalContactItem[],
  signal: AbortSignal,
) {
  const message = instruction.trim();
  if (!message || message.length > 2000 || assistantCredential.test(message)) {
    throw new Error('Escribe una instrucción de hasta 2000 caracteres sin claves ni contraseñas.');
  }
  signal.throwIfAborted();
  const result = selection.safeParse(await propose(message, signal));
  signal.throwIfAborted();
  if (!result.success) throw new Error('Indica cuándo debe activarse la regla y qué acción debe realizar.');
  if (result.data.tool === 'clarify') throw new Error(result.data.question);
  const { args } = result.data;
  const projectId =
    args.project === undefined
      ? selectedId
      : args.project === null
        ? null
        : findOne(projects, args.project, (p) => [p.name, p.code], 'la obra').id;
  if (
    (selectedId && selectedId !== projectId) ||
    (projectId ? !projects.some((p) => p.id === projectId) : !canWriteGlobal)
  ) {
    throw new Error(
      'Revisa que la obra de la instrucción coincida con la selección y tengas permiso para editarla.',
    );
  }
  for (const { type, params } of args.actions ?? []) {
    if (
      (type === 'NOTIFY_INTERNAL_ROLE' && !params?.projectRole) ||
      (type === 'AGENTIC_CONTACT_MISSION' &&
        (!params?.targetMode ||
          (params.targetMode === 'PROJECT_ROLE' && !params.projectRole) ||
          (params.targetMode === 'CONTACT_BY_TYPE' && !params.contactType)))
    ) {
      throw new Error('Indica a quién hay que contactar o avisar.');
    }
  }
  if (!args.name && !args.template)
    args.name = catalog.triggers.find((t) => t.type === args.trigger?.type)?.title;
  const { data } = await buildRuleDraft(
    { ...args, enabled: false },
    catalog,
    projectId,
    async () => contacts,
  );
  return data;
}
