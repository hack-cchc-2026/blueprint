import { z } from 'zod';
import { report } from './report';
import {
  api, type AgentMissionItem, type AutomationCatalogResponse, type AutomationRuleItem,
  type AutomationRunResult, type AutomationStepItem, type CatalogBlockItem, type UpsertAutomationPayload,
} from '../lib/api';
import { findOne, normalize, tool, type Context, type Tool } from './tools';
import { buildRuleDraft, create, edit } from './automation-draft';
import { canWrite, lines, list, project, ref, scope, splitScope } from './communications-common';

const path = '/automatizaciones';
function state(rule: UpsertAutomationPayload) {
  return [rule.enabled ? 'Activa' : 'Inactiva', rule.respectWorkingHours ? 'Horario laboral' : '24/7'].join(' · ');
}

function describeRule(ctx: Context, rule: UpsertAutomationPayload, catalog: AutomationCatalogResponse) {
  function describe(step: AutomationStepItem, blocks: CatalogBlockItem[]) {
    const block = blocks.find(b => b.type === step.type);
    const values = Object.entries(step.params).filter(([,v]) => v !== '').map(([k, v]) => {
      const token = block?.tokens.find(t => t.kind === 'param' && t.key === k);
      const value = Array.isArray(v) ? v.join(' → ') : String(v);
      if (token?.kind !== 'param') return `${k} = ${value}`;
      return token.label + ' · ' + (token.options?.find(o => o.value === value)?.label ?? value);
    });
    return lines(block?.title || step.type, ...values);
  }
  return lines(
    `${rule.name} · ${rule.projectId ? ctx.project(rule.projectId).name : 'Toda la constructora'} · ${state(rule)}`,
    rule.description, 'Cuando · ' + describe(rule.trigger, catalog.triggers),
    ...rule.conditions.map(s => 'Si · ' + describe(s, catalog.conditions)),
    ...rule.actions.map(s => 'Hacer · ' + describe(s, catalog.actions)),
  );
}

async function existingRule(ctx: Context, name: string, project?: string) {
  return findOne(await api.listAutomations(scope(ctx, project)), name, r => [r.name, r.id, r.starterKey], 'regla');
}

async function unchanged(rule: AutomationRuleItem) {
  const live = (await api.listAutomations()).find(r => r.id === rule.id);
  if (!live || live.updatedAt !== rule.updatedAt) throw new Error('La regla cambió. Vuelve a revisarla antes de continuar.');
}

function summary(run: AutomationRunResult) {
  const text = lines(run.summary, run.deferredByWorkingHours && run.workingHoursReason,
    ...(run.projectRuns && run.projectRuns.length > 1 ? run.projectRuns.map(r => r.projectName + ' · ' + r.summary) : []),
    ...run.traces.flatMap(t => t.simulatedPreviews || []));
  return { path, text, animation: run.status === 'FAILED' ? 'error' : run.status === 'PARTIAL' ? 'alert' : 'inspect' };
}

async function draft(ctx: Context, args: z.infer<typeof create> | z.infer<typeof edit>) {
  const current = 'rule' in args ? await existingRule(ctx, args.rule, args.project) : undefined;
  const moveTo = 'rule' in args ? args.moveTo : args.project;
  const projectId = current && moveTo === undefined ? current.projectId : moveTo === null ? null : ctx.project(moveTo).id;
  if (!args.preview) {
    if (current) canWrite(ctx.user, current.projectId);
    canWrite(ctx.user, projectId);
  }
  const catalog = await api.automationsCatalog();
  const { data, recipients } = await buildRuleDraft(args, catalog, projectId,
    () => api.listContacts({ projectId: projectId || undefined }), current);
  if (args.preview) return summary(await api.previewAutomation(data, { projectId: projectId || undefined }));
  return {
    text: lines(current ? 'Reemplazar la configuración de «' + current.name + '»' : 'Crear automatización',
      describeRule(ctx, data, catalog), ...recipients, current && 'Se cancelarán las ejecuciones diferidas de esta regla.',
      data.enabled && 'La regla podrá iniciar acciones y comunicaciones reales.'),
    animation: 'write',
    execute: async () => {
      if (current) await unchanged(current);
      const result = current ? await api.updateAutomation(current.id, data) : await api.createAutomation(data);
      return { path, text: `${current ? 'Actualicé' : 'Creé'} «${result.name}» · ${state(result)}.` };
    },
  };
}

function missionHeader(m: AgentMissionItem) {
  return lines(`${m.targetName} · ${m.entityTitle} · ${m.projectName}`,
    `${m.simulated ? 'Simulación · ' : ''}${m.status} · ${m.currentChannel} · ${m.id}`);
}

const transitions = {
  NO_ANSWER_NEXT_CHANNEL: 'Pasar al canal siguiente',
  RETRY_CURRENT_CHANNEL: 'Reintentar por el canal actual',
  SIMULATE_CONTACT_REPLY: 'Simular una respuesta del contacto',
  CANCEL: 'Cancelar la gestión',
};
const missionAction = z.enum(['NO_ANSWER_NEXT_CHANNEL', 'RETRY_CURRENT_CHANNEL', 'SIMULATE_CONTACT_REPLY', 'CANCEL']);

export const automationTools: Tool[] = [
  tool('automation_catalog', 'Consultar plantillas, disparadores, condiciones, acciones y variables disponibles para automatizar.',
    z.object({}), async () => {
      const catalog = await api.automationsCatalog();
      return { path, animation: 'blueprint', text: lines('Plantillas', ...catalog.templates.map(t => `${t.name} · ${t.key}`),
        'Disparadores', ...catalog.triggers.map(t => t.title), 'Condiciones', ...catalog.conditions.map(t => t.title),
        'Acciones', ...catalog.actions.map(t => t.title), 'Variables', ...catalog.variables.map(t => t.token + ' · ' + t.label)) };
    }, (_, n) => /^(?:(?:lista|muestra|muestrame|dame) (?:las )?)?(?:plantillas|catalogo) de automatizaciones$/.test(n) ? {} : undefined),

  tool('list_automations', 'Consultar reglas de automatización. rule muestra sus condiciones y acciones.',
    z.object({ project, rule: ref.optional(), enabled: z.boolean().optional() }),
    async (ctx, args) => {
      if (args.rule) {
        const rule = await existingRule(ctx, args.rule, args.project);
        return { path, text: describeRule(ctx, rule, await api.automationsCatalog()) };
      }
      const items = await api.listAutomations(scope(ctx, args.project));
      const rows = items.filter(r => args.enabled === undefined || r.enabled === args.enabled)
        .map(r => ({ name: r.name, detail: [r.projectName || 'Global', state(r)].join(' · ') }));
      if (!rows.length) return { path, text: 'No encontré reglas para esa consulta.' };
      return report('Automatizaciones', rows, path, 15);
    }, raw => {
      const { value, project } = splitScope(raw);
      const m = normalize(value).match(/^(?:(?:lista|muestra|muestrame|ver|dame) (?:las )?)?(?:automatizaciones|reglas|flujos)(?: (activas|inactivas))?$/);
      return m ? { project, enabled: m[1] ? m[1] === 'activas' : undefined } : undefined;
    }),
  tool('create_automation', 'Crear o previsualizar una automatización desde plantilla o con nombre, disparador y acciones. Inactiva por defecto.',
    create, draft, raw => {
      const { value, project } = splitScope(raw);
      const m = value.match(/^crea (?:una )?(?:regla|automatizaci[oó]n) (?:con |desde )?(?:la )?plantilla (.+)$/iu);
      if (m) return { project, template: m[1] };
    }),
  tool('update_automation', 'Editar, activar o desactivar una regla. Solo incluir cambios. actions o conditions reemplazan toda su lista. moveTo cambia la obra.',
    edit, draft, raw => {
      const { value, project } = splitScope(raw);
      const m = value.match(/^(activa|desactiva|pausa) (?:la )?(?:regla|automatizaci[oó]n) (.+)$/iu);
      if (m) return { project, rule: m[2], enabled: normalize(m[1]) === 'activa' };
    }),
  tool('delete_automation', 'Eliminar una automatización identificada por nombre o ID.', z.object({ project, rule: ref }),
    async (ctx, args) => {
      const rule = await existingRule(ctx, args.rule, args.project);
      canWrite(ctx.user, rule.projectId);
      return {
        text: `Eliminar «${rule.name}» de ${rule.projectName || 'toda la constructora'} · ${rule.id}`, animation: 'alert',
        execute: async () => {
          await unchanged(rule);
          await api.deleteAutomation(rule.id);
          return { path, text: `Eliminé «${rule.name}».` };
        },
      };
    }, raw => {
      const { value, project } = splitScope(raw);
      const m = value.match(/^(?:elimina|borra) (?:la )?(?:regla|automatizaci[oó]n) (.+)$/iu);
      if (m) return { project, rule: m[1] };
    }),

  tool('run_automation', 'Probar regla guardada sin enviar (dryRun), ejecutar con efectos reales (live) o generar gestiones simuladas (simulateReply).',
    z.object({ project, rule: ref, mode: z.enum(['dryRun', 'live', 'simulateReply']), ignoreWorkingHours: z.boolean().optional() }),
    async (ctx, args) => {
      const rule = await existingRule(ctx, args.rule, args.project);
      const projectId = rule.projectId || scope(ctx, args.project);
      const dryRun = args.mode === 'dryRun';
      if (!dryRun) {
        canWrite(ctx.user, projectId);
        if (!rule.enabled) throw new Error('Activa la regla antes de ejecutarla.');
        if (args.ignoreWorkingHours) throw new Error('Solo puedes ignorar el horario durante una prueba.');
      }
      const options = { projectId, ignoreWorkingHours: args.ignoreWorkingHours };
      // The preview endpoint does not persist a run, unlike a stored rule's test button.
      const preview = await api.previewAutomation(rule, options);
      const effects = dryRun ? undefined : describeRule(ctx, rule, await api.automationsCatalog());
      const mode = dryRun ? 'Guardar prueba en el historial, sin envíos' : args.mode === 'simulateReply'
        ? 'Crear gestiones simuladas, sin envíos reales' : 'Ejecutar con efectos reales. Puede contactar a terceros.';
      return {
        text: lines(mode, effects || rule.name, projectId ? 'Ejecutar en ' + ctx.project(projectId).name : 'Todas las obras visibles',
          args.ignoreWorkingHours && 'Prueba sin horario laboral', summary(preview).text,
          !dryRun && 'Se evaluarán los datos vigentes al ejecutar.'),
        animation: dryRun ? 'inspect' : 'alert',
        execute: async () => {
          await unchanged(rule);
          if (!dryRun) {
            const fresh = await api.previewAutomation(rule, options);
            if (summary(preview).text !== summary(fresh).text || preview.deferredByWorkingHours !== fresh.deferredByWorkingHours) {
              throw new Error('La vista previa cambió. Revisa las coincidencias y destinatarios antes de ejecutar.');
            }
          }
          return summary(await api.runAutomation(rule.id, { ...options, dryRun, autoSimulateReply: args.mode === 'simulateReply' }));
        },
      };
    }, raw => {
      const { value, project } = splitScope(raw);
      const m = value.match(/^(prueba|simula|ejecuta) (?:la )?(?:regla|automatizaci[oó]n) (.+)$/iu);
      if (m) return { project, rule: m[2], mode: normalize(m[1]) === 'ejecuta' ? 'live' : 'dryRun' };
    }),

  tool('list_runs', 'Historial de pruebas y ejecuciones de automatizaciones. run indica el ID para ver los pasos.',
    z.object({ project, rule: ref.optional(), run: ref.optional() }),
    async (ctx, args) => {
      const ruleId = args.rule ? (await existingRule(ctx, args.rule, args.project)).id : undefined;
      const items = await api.listAutomationRuns({ projectId: scope(ctx, args.project), ruleId });
      const rows = args.run ? [findOne(items, args.run, r => [r.id], 'ejecución')] : items;
      return { path, text: list(rows.map(r => lines(`${r.ruleName} · ${r.projectName} · ${r.mode} · ${r.status} · ${r.id}`,
        r.summary, ...(args.run ? r.traces.map(t => lines(t.label + ' · ' + t.detail, ...t.simulatedPreviews || [])) : []))), 'No encontré ejecuciones recientes.') };
    }, (_, n) => /^(?:historial de |lista |muestra )?(?:ejecuciones|pruebas)(?: de automatizaciones)?$/.test(n) ? {} : undefined),

  tool('list_missions', 'Consultar gestiones de contacto. Con mission (ID, destinatario o asunto) muestra intentos y transcripción.',
    z.object({ project, mission: ref.optional(), status: z.enum(['PROCESSING','FAILED','ACHIEVED','WAITING_REPLY','IN_PROGRESS','ESCALATED','CANCELLED']).optional() }),
    async (ctx, args) => {
      const items = await api.listMissions({ projectId: scope(ctx, args.project), status: args.status });
      const rows = args.mission ? [findOne(items, args.mission, m => [m.id, m.targetName, m.entityTitle], 'gestión')] : items;
      return { path, text: list(rows.map(m => lines(missionHeader(m), m.outcomeSummary, args.mission && m.objectivePrompt,
        ...(args.mission ? m.attempts.map(a => lines(`${a.channelLabel} · ${a.status} · ${a.recipient}`,
          a.outboundPayload, a.responseSummary, ...a.transcript?.map(t => t.text) || [])) : []))), 'No encontré gestiones.') };
    }, (_, n) => {
      const m = n.match(/^(?:(?:lista|muestra|muestrame|ver|dame) (?:las )?)?(?:gestiones|misiones)( pendientes| en espera)?$/);
      return m ? { status: m[1] ? 'WAITING_REPLY' : undefined } : undefined;
    }),

  tool('advance_mission', 'Cancelar gestión, pasar al siguiente canal, reintentar o simular respuesta en una gestión simulada.',
    z.object({ project, mission: ref, action: missionAction, replyText: z.string().trim().min(1).max(1200).optional() }),
    async (ctx, args) => {
      const filters = { projectId: scope(ctx, args.project), status: 'WAITING_REPLY' };
      const m = findOne(await api.listMissions(filters), args.mission, m => [m.id, m.targetName, m.entityTitle], 'gestión pendiente');
      canWrite(ctx.user, m.projectId);
      if (args.action === 'SIMULATE_CONTACT_REPLY' && !m.simulated) throw new Error('No puedes simular respuestas en una gestión real.');
      if (args.action !== 'SIMULATE_CONTACT_REPLY' && args.replyText) throw new Error('Solo puedes dar una respuesta en una simulación.');
      const contacts = args.action === 'RETRY_CURRENT_CHANNEL' || args.action === 'NO_ANSWER_NEXT_CHANNEL';
      return {
        text: lines(transitions[args.action], missionHeader(m), args.replyText, contacts && m.objectivePrompt,
          contacts && [m.targetPhone, m.targetEmail, m.channelLadder.slice(m.currentStepIndex +
            (args.action === 'NO_ANSWER_NEXT_CHANNEL' ? 1 : 0)).join(' → ')].filter(Boolean).join(' · '),
          contacts && !m.simulated && 'Puede iniciar comunicaciones reales.'),
        animation: 'alert',
        execute: async () => {
          const latest = (await api.listMissions(filters)).find(r => r.id === m.id);
          if (!latest || latest.currentStepIndex !== m.currentStepIndex || latest.attempts.length !== m.attempts.length) {
            throw new Error('La gestión cambió. Vuelve a consultarla.');
          }
          const result = await api.advanceMission(m.id, { action: args.action, replyText: args.replyText });
          return { path, text: lines(missionHeader(result), result.outcomeSummary) };
        },
      };
    }, raw => {
      const m = raw.match(/^(cancela|reintenta|avanza) (?:la )?gesti[oó]n (.+)$/iu);
      if (m) return { mission: m[2], action: normalize(m[1]) === 'cancela' ? 'CANCEL' : normalize(m[1]) === 'avanza' ? 'NO_ANSWER_NEXT_CHANNEL' : 'RETRY_CURRENT_CHANNEL' };
    }),
];
