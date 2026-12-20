import { z } from 'zod';
import { report } from './report';
import {
  api, type AgentMissionItem, type AutomationCatalogResponse, type AutomationRuleItem,
  type AutomationRunResult, type AutomationStepItem, type CatalogBlockItem, type UpsertAutomationPayload,
} from '../lib/api';
import { findOne, normalize, requirePermission, tool, type Context, type Tool } from './tools';
import { buildRuleDraft, create, edit } from './automation-draft';
import { attemptText, canManageSupply, canSchedule, maskPhone, pendingMessage, supplyStages } from '../lib/supply';
import { canWrite, lines, list, ownedBy, project, recordProject, ref, scope, splitScope } from './communications-common';

const path = '/automatizaciones';
function state(rule: UpsertAutomationPayload) {
  return [rule.enabled ? 'Activa' : 'Inactiva', rule.respectWorkingHours ? 'Horario laboral' : '24/7',
    rule.continuous && 'Seguimiento continuo'].filter(Boolean).join(' · ');
}

function describeRule(ctx: Context, rule: UpsertAutomationPayload, catalog: AutomationCatalogResponse) {
  function describe(step: AutomationStepItem, blocks: CatalogBlockItem[]) {
    const block = blocks.find(b => b.type === step.type);
    const values = Object.entries(step.params).filter(([key,v]) => key !== 'assignees' && v !== '').map(([k, v]) => {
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

async function scopedRules(ctx: Context, project?: string | null, editing = false) {
  const projectId = scope(ctx, project);
  const items = await api.listAutomations(projectId);
  // Global rules can run for one project. Editing a rule changes the owner’s
  // configuration, so never edit a company rule via a project-scoped request.
  return ownedBy(items, project === null ? null : editing ? projectId : undefined);
}

async function existingRule(ctx: Context, name: string, project?: string | null, editing = false) {
  return findOne(await scopedRules(ctx, project, editing), name, r => [r.name, r.id, r.starterKey], 'regla');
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
  const current = 'rule' in args ? await existingRule(ctx, args.rule, args.project, true) : undefined;
  if (current?.continuous && !args.preview &&
      (!('enabled' in args) || args.enabled !== false ||
       Object.keys(args).some(key => !['rule', 'project', 'enabled', 'preview'].includes(key)))) {
    throw new Error('Revisa los destinatarios en Automatizaciones para cambiar o activar el seguimiento continuo.');
  }
  if (current?.continuous && !args.preview) {
    requirePermission(canManageSupply(ctx.user, current));
    return {
      text: 'Pausar todas las gestiones de «' + current.name + '» en ' + ctx.project(current.projectId!).name,
      animation: 'alert',
      execute: async () => {
        await unchanged(current);
        const result = await api.updateAutomation(current.id, { enabled:false });
        return { path, text:'Pausé «' + result.name + '».' };
      },
    };
  }
  const moveTo = 'rule' in args ? args.moveTo : args.project;
  const projectId = current && moveTo === undefined ? current.projectId : moveTo === null ? null : ctx.project(moveTo).id;
  if (!args.preview) {
    if (current) canWrite(ctx.user, current.projectId);
    canWrite(ctx.user, projectId);
  }
  const catalog = await api.automationsCatalog();
  const { data, recipients } = await buildRuleDraft(args, catalog, projectId,
    () => api.listContacts({ projectId: projectId || undefined }), current);
  if (current?.continuous) data.continuous = true;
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
    `${m.simulated ? 'Simulación · ' : ''}${pendingMessage(m) ?? m.status} · ${m.currentChannel} · ${m.id}`);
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
    z.object({ project: recordProject, rule: ref.optional(), enabled: z.boolean().optional() }),
    async (ctx, args) => {
      if (args.rule) {
        const rule = await existingRule(ctx, args.rule, args.project);
        const detail = describeRule(ctx, rule, await api.automationsCatalog());
        if (!rule.continuous || !rule.projectId || !canManageSupply(ctx.user,rule)) return {path,text:detail};
        const team = await api.supplyTeam(rule.projectId);
        const params = rule.actions[0].params;
        const assigned = (params.assignees ?? {}) as Record<string,string>;
        const labels = { FIELD_WORKER:'Terreno', WAREHOUSE_KEEPER:'Bodega', SITE_CHIEF:'Jefatura' };
        const recipients = Object.entries(labels).filter(([role]) => role !== 'SITE_CHIEF' || params.notifyChief)
          .map(([role,label]) => {
            const matches = team.filter(p => p.role === role && (!assigned[role] || assigned[role] === p.id));
            const person = matches.length === 1 ? matches[0] : null;
            return label + ' · ' + (person ? [person.name,maskPhone(person.phone),person.reason].filter(Boolean).join(' · ')
              : 'Revisar titular en Automatizaciones');
          });
        return { path, text:lines(detail,...recipients) };
      }
      const items = await scopedRules(ctx, args.project);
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
  tool('delete_automation', 'Eliminar una automatización identificada por nombre o ID.', z.object({ project: recordProject, rule: ref }),
    async (ctx, args) => {
      const rule = await existingRule(ctx, args.rule, args.project, true);
      canWrite(ctx.user, rule.projectId);
      if (rule.continuous) requirePermission(canManageSupply(ctx.user,rule));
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
    z.object({ project: recordProject, rule: ref, mode: z.enum(['dryRun', 'live', 'simulateReply']), ignoreWorkingHours: z.boolean().optional() }),
    async (ctx, args) => {
      const rule = await existingRule(ctx, args.rule, args.project);
      const projectId = rule.projectId || scope(ctx, args.project);
      const dryRun = args.mode === 'dryRun';
      if (!dryRun) {
        canWrite(ctx.user, projectId);
        if (rule.continuous) throw new Error('El seguimiento continuo se ejecuta automáticamente. Puedes simular la regla.');
        if (!rule.enabled) throw new Error('Activa la regla antes de ejecutarla.');
        if (args.ignoreWorkingHours) throw new Error('Solo puedes ignorar el horario durante una prueba.');
      }
      const options = { projectId, ignoreWorkingHours: !rule.continuous && args.ignoreWorkingHours };
      // The preview endpoint does not persist a run, unlike a stored rule's test button.
      const preview = await api.previewAutomation(rule, options);
      const effects = dryRun ? undefined : describeRule(ctx, rule, await api.automationsCatalog());
      const mode = dryRun ? 'Guardar prueba en el historial, sin envíos' : args.mode === 'simulateReply'
        ? 'Crear gestiones simuladas, sin envíos reales' : 'Ejecutar con efectos reales. Puede contactar a terceros.';
      return {
        text: lines(mode, effects || rule.name, projectId ? 'Ejecutar en ' + ctx.project(projectId).name : 'Todas las obras visibles',
          options.ignoreWorkingHours && 'Prueba sin horario laboral', summary(preview).text,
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

  tool('list_supply', 'Consultar seguimiento de abastecimiento, responsables y saldo pendiente en una obra.',
    z.object({ project }), async (ctx,args) => {
      const site = ctx.project(args.project);
      const cases = ownedBy(await api.supplyCases(site.id),site.id);
      return {path:'/obras/' + site.id + '#seguimiento',text:lines(site.name,list(cases.map(c => lines(
        [(c.simulated ? 'Simulación · ' : '') + c.title, c.remaining + ' ' + c.unit + ' pendientes', supplyStages[c.stage], c.owner, c.id].join(' · '),
        c.detail, c.priorityReason, c.folio, c.nextCheckAt && 'Próxima revisión · ' + new Date(c.nextCheckAt).toLocaleString('es-CL')
      )), 'Sin casos de abastecimiento en esta obra.'))};
    }, raw => {
      const { value, project } = splitScope(raw);
      if (/^(?:(?:lista|muestra|muestrame|ver|dame) (?:el )?)?(?:seguimiento de )?abastecimiento$/.test(normalize(value))) return {project};
    }),
  tool('review_supply', 'Cancelar un seguimiento de abastecimiento o reanudar uno en revisión. Requiere ID o título y motivo explícito.',
    z.object({project, supply:ref, action:z.enum(['CANCEL','RESUME']), reason:z.string().trim().min(3).max(500)}),
    async (ctx,args) => {
      const site = ctx.project(args.project);
      requirePermission(canSchedule(ctx.user,site.id));
      const currentCases = async () => ownedBy(await api.supplyCases(site.id),site.id);
      const item = findOne(await currentCases(), args.supply, c => [c.title,c.id], 'gestión de abastecimiento');
      if (['CLOSED','CANCELLED'].includes(item.stage)) throw new Error('Esta gestión ya está cerrada o cancelada.');
      const resume = args.action === 'RESUME';
      if (resume && item.stage !== 'REVIEW') throw new Error('Solo se puede reanudar una gestión en revisión.');
      return { animation:'alert', text:lines([resume ? 'Reanudar' : 'Cancelar',item.title,site.name,item.id].join(' · '),
        item.detail,'Motivo · ' + args.reason,resume && 'La regla activa podrá volver a contactar al equipo o proveedor.'),
        execute:async () => {
          const latest = (await currentCases()).find(other => other.id === item.id);
          if (!latest || latest.updatedAt !== item.updatedAt || latest.stage !== item.stage) {
            throw new Error('La gestión cambió. Revisa su estado antes de continuar.');
          }
          await api.supplyAction(item.id,args.action,args.reason);
          return {path:'/obras/' + site.id + '#seguimiento',text:(resume ? 'Reanudé' : 'Cancelé') + ' la gestión de ' + item.title + '.'};
        } };
    }),
  tool('list_missions', 'Consultar gestiones de contacto. Con mission (ID, destinatario o asunto) muestra intentos y transcripción.',
    z.object({ project, mission: ref.optional(), status: z.enum(['PROCESSING','FAILED','ACHIEVED','WAITING_REPLY','IN_PROGRESS','ESCALATED','CANCELLED','COORDINATING','TRIAL_READY']).optional() }),
    async (ctx, args) => {
      const items = await api.listMissions({ projectId: scope(ctx, args.project), status: args.status });
      const rows = args.mission ? [findOne(items, args.mission, m => [m.id, m.targetName, m.entityTitle], 'gestión')] : items;
      return { path, text: list(rows.map(m => lines(missionHeader(m), m.outcomeSummary, args.mission && m.objectivePrompt,
        ...(args.mission ? m.attempts.map(a => a.status.startsWith('REPORT_') ? attemptText(a)
          : lines(`${attemptText(a)} · ${m.entityType === 'SUPPLY' ? maskPhone(a.recipient) : a.recipient}`,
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
      if (m.entityType === 'SUPPLY') throw new Error('Revisa el caso de abastecimiento con un motivo en Seguimiento de obra.');
      const pending = pendingMessage(m);
      if (pending && args.action !== 'CANCEL') throw new Error(pending);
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
