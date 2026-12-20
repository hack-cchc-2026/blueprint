import { z } from 'zod';
import { api, type LookaheadPlanRecord, type LookaheadTask } from '../lib/api';
import { canSignHse } from '../lib/hse';
import { findOne, normalize, tool, type Context, type Tool } from './tools';
import { attachment, channel, currentLookahead, lookaheadTask, project, ref, task, wbs, writable } from './planning-common';

function link(id: string, task?: string) {
  return '/portafolio?projectId=' + encodeURIComponent(id) + (task ? '&task=' + encodeURIComponent(task) + '#checklist' : '');
}

function label(t: LookaheadTask) {
  return t.wbsCode + ' · ' + t.name;
}

function state(t: LookaheadTask) {
  if (t.hseBlocks?.length) return 'bloqueada';
  const items = t.constraints.filter(c => c.approvalStatus === 'APPROVED');
  if (items.some(c => c.releaseStatus === 'BLOQUEADA')) return 'bloqueada';
  return items.length && items.every(c => c.releaseStatus === 'LIBERADA') ? 'lista' : 'pendiente';
}

async function unchanged(id: string, preview?: LookaheadPlanRecord) {
  const now = await currentLookahead(id);
  if (preview?.id !== now?.id || preview?.version !== now?.version) {
    throw new Error('Cambió el plan Lookahead. Revisa la versión actual antes de continuar.');
  }
}

async function importPlan(ctx: Context, name: string | undefined, demo: boolean) {
  const p = writable(ctx, name);
  const file = demo ? undefined : attachment(ctx);
  const current = await currentLookahead(p.id);
  // A linked Gantt alert can also prevent the first lookahead import.
  const blocks = current ? current.hseBlocks : (await api.planningProject(p.id)).hseBlocks;
  if (blocks?.length) throw new Error((current ? 'No puedes reemplazar el plan mientras siga activo el bloqueo '
    : 'Plan bloqueado por seguridad · ') + blocks.join(', '));
  return {
    text: 'Cargar ' + (file ? '«' + file.name + '»' : 'la demostración de terminación de baño') +
      ' como plan Lookahead de ' + p.name + (current?.buildingName ? ' · ' + current.buildingName : '') + '.' +
      (current ? ' Reemplazará el plan actual «' + current.title + '» y sus restricciones.' : ''),
    animation: 'blueprint',
    execute: async () => {
      await unchanged(p.id, current);
      const buildingId = current?.buildingId;
      const saved = file ? await api.uploadLookaheadPlan(p.id, file, buildingId) : await api.createBathroomDemoPlan(p.id, buildingId);
      return { text: p.name + ' · ' + saved.title + ' · ' + saved.tasks.length + ' partidas.', path: link(p.id) };
    },
  };
}

async function edit(ctx: Context, a: { project?: string; task: string }) {
  const p = writable(ctx, a.project);
  const { plan, task } = await lookaheadTask(p.id, a.task);
  return {
    plan, task, title: [p.name, label(task)].join(' · '), path: link(p.id, task.id),
    verify: () => unchanged(p.id, plan),
  };
}

const actionLabels = {
  VERIFY_ERP: 'Volver a consultar el ERP y actualizar la disponibilidad',
  MARK_RELEASED: 'Marcar la restricción como liberada',
  CALL_SUPPLIER: 'Llamar al proveedor para consultar el despacho urgente',
  WHATSAPP_SUBCONTRACTOR: 'Confirmar maestros y herramientas por WhatsApp con el subcontratista',
  CALL_SUBCONTRACTOR: 'Llamar al subcontratista para confirmar maestros y herramientas',
  CALL_FIELD_CHIEF: 'Llamar a jefatura de terreno para confirmar la liberación',
  WHATSAPP_FIELD_CHIEF: 'Consultar a jefatura de terreno por WhatsApp sobre la liberación',
};
const scope = { project, task };
const target = { ...scope, restriction: ref.describe('Título de la restricción de la partida') };
const lookahead = /\b(?:lookahead|(?:3|tres) semanas)\b/;

export const lookaheadTools: Tool[] = [
  tool('lookahead_list', 'Plan Lookahead. Filtra por partida, estado, semana y responsable. Especifica task para ver su checklist y sugerencias.', z.object({
    project, task: task.optional(), week: z.number().int().min(1).max(53).optional(),
    owner: ref.optional(), status: z.enum(['lista', 'pendiente', 'bloqueada']).optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    const plan = await currentLookahead(p.id);
    if (!plan) return { text: p.name + ' no tiene un plan Lookahead.', path: link(p.id) };
    const selected = a.task && findOne(plan.tasks, a.task, t => [t.wbsCode, t.name, t.id], 'partida');
    const tasks = plan.tasks.filter(t => (!selected || t.id === selected.id) &&
      (!a.week || t.weekNumber === a.week) && (!a.status || state(t) === a.status) &&
      (!a.owner || normalize(t.owner || t.subcontractorName || '').includes(normalize(a.owner))));
    const lines = tasks.flatMap(t => [
      [label(t), 'semana ' + t.weekNumber, t.zone, t.plannedStart, t.plannedEnd, t.owner || t.executionMode, state(t),
        t.hseBlocks?.length && 'Bloqueo de seguridad · ' + t.hseBlocks.join(', ')].filter(Boolean).join(' · '),
      ...(selected ? t.constraints.map(c => [
        c.title, c.category, c.approvalStatus === 'APPROVED' ? c.releaseStatus : c.approvalStatus === 'REJECTED' ? 'rechazada' : 'por revisar',
        c.detail, c.erp?.summary,
        // A new linked incident invalidates a previous manual sign-off.
        c.releaseStatus !== 'LIBERADA' && c.automationLogs[0]?.action === 'MARK_RELEASED' ? null : c.automationLogs[0]?.detail,
      ].filter(Boolean).join(' · ')) : []),
    ]);
    return {
      text: p.name + ' · ' + plan.title + '\n' + (lines.join('\n') || 'Sin partidas para esos filtros.'),
      path: link(p.id, selected ? selected.id : undefined), animation: 'blueprint'
    };
  }, (_, n) => {
    if ((lookahead.test(n) || /checklist/.test(n)) && !/\b(?:carga|sube|crea|agrega|actualiza|aprueba|rechaza|libera|genera|sugiere|cambia|importa|plantillas?|demo|verifica)\b/.test(n)) {
      return {
        task: wbs(n), week: Number(/semana (\d{1,2})\b/.exec(n)?.[1]) || undefined,
        status: /bloquead[ao]s/.test(n) ? 'bloqueada' : /pendientes/.test(n) ? 'pendiente' : /listas/.test(n) ? 'lista' : undefined
      };
    }
  }),

  tool('lookahead_templates', 'Consultar plantillas de restricciones del checklist.', z.object({ template: ref.optional() }), async (_, a) => {
    const templates = await api.listLookaheadTemplates();
    const selected = a.template ? [findOne(templates, a.template, t => [t.name, t.key], 'plantilla')] : templates;
    return {
      text: selected.map(t => t.name + ' · ' + t.items.map(i => i.title).join(', ')).join('\n') ||
        'No hay plantillas disponibles.', animation: 'inspect', path: '/portafolio'
    };
  }, (_, n) => /plantillas? (?:de |del )?(?:checklist|restricciones|lookahead)/.test(n) ? {} : undefined),

  tool('lookahead_demo', 'Cargar la demostración de baño como plan Lookahead. Sustituye el plan actual.', z.object({ project }),
    (ctx, a) => importPlan(ctx, a.project, true), (_, n) =>
    /^(?:carga|crea|instala)\b/.test(n) && /(?:demo|ejemplo).*bano|bano.*(?:demo|ejemplo)/.test(n) ? {} : undefined),

  tool('lookahead_upload', 'Reemplazar el plan Lookahead con el adjunto CSV o XLSX.', z.object({ project }),
    (ctx, a) => importPlan(ctx, a.project, false), (_, n) =>
    /^(?:sube|carga|importa)\b/.test(n) && lookahead.test(n) ? {} : undefined),

  tool('lookahead_mode', 'Cambiar modalidad de una partida del plan Lookahead.', z.object({
    ...scope, mode: z.enum(['POR_LA_CASA', 'SUBCONTRATISTA']),
  }), async (ctx, a) => {
    const e = await edit(ctx, a);
    const mode = a.mode === 'POR_LA_CASA' ? 'por la casa' : 'subcontratista';
    return {
      text: e.title + '\nCambiar modalidad a ' + mode + '.', animation: 'write', execute: async () => {
        await e.verify();
        await api.updateLookaheadTaskMode(e.plan.id, e.task.id, a.mode);
        return { text: e.title + ' · modalidad ' + mode + '.', path: e.path };
      }
    };
  }, (_, n) => {
    const mode = /por la casa/.test(n) ? 'POR_LA_CASA' : /subcontratista/.test(n) ? 'SUBCONTRATISTA' : undefined;
    if (/^(?:cambia|pasa)\b/.test(n) && mode && wbs(n)) return { task: wbs(n), mode };
  }),

  tool('lookahead_suggest', 'Generar y guardar sugerencias de restricciones para revisión en una partida del plan Lookahead.', z.object(scope), async (ctx, a) => {
    const e = await edit(ctx, a);
    return {
      text: e.title + '\nGenerar sugerencias y guardarlas como pendientes de revisión.', animation: 'idea', execute: async () => {
        await e.verify();
        const saved = await api.suggestLookaheadConstraints(e.plan.id, e.task.id);
        const pending = saved.tasks.find(t => t.id === e.task.id)?.constraints.filter(i => i.approvalStatus === 'PENDING_REVIEW');
        return { text: e.title + '\n' + (pending?.map(i => i.title).join('\n') || 'Sin sugerencias pendientes.'), path: e.path };
      }
    };
  }, (_, n) => /^(?:sugiere|genera).*restricciones/.test(n) && wbs(n) ? { task: wbs(n) } : undefined),

  tool('lookahead_add', 'Agregar restricción al checklist. Guardar en plantilla solo por pedido explícito.', z.object({
    ...scope, title: ref, detail: ref.optional(), saveToTemplate: z.boolean().optional(),
    category: z.enum(['MATERIALES', 'MANO_DE_OBRA', 'SEGURIDAD', 'TERRENO', 'ARQUITECTURA']),
    materialQuery: ref.optional(), requiredQty: z.number().positive().optional(), unit: ref.optional(),
  }), async (ctx, a) => {
    const e = await edit(ctx, a);
    const { project, task, ...input } = a;
    const body = { ...input, saveToTemplate: a.saveToTemplate === true };
    const text = [e.title, 'Agregar «' + a.title + '» · ' + a.category, a.detail, a.materialQuery,
    a.requiredQty && [a.requiredQty, a.unit].join(' '), body.saveToTemplate && 'Guardar también en la plantilla compartida.'].filter(Boolean).join('\n');
    return {
      text, animation: 'write', execute: async () => {
        await e.verify();
        await api.addLookaheadConstraint(e.plan.id, e.task.id, body);
        return { text: 'Restricción agregada · ' + a.title, path: e.path };
      }
    };
  }, raw => {
    const match = /^(?:agrega|crea|a[nñ]ade) (?:una )?restricci[oó]n (?:de )?(materiales|mano de obra|seguridad|terreno|arquitectura) (?:en |a )?(?:la )?(?:partida|tarea|wbs) ([\w.-]+)\s*[:,]\s*(.+)$/iu.exec(raw);
    if (match) return { task: match[2], category: match[1].replaceAll(' ', '_').toUpperCase(), title: match[3] };
  }),

  tool('lookahead_review', 'Aprobar o rechazar una sugerencia del checklist. Guardar en plantilla solo si se pide.', z.object({
    ...target, decision: z.enum(['APPROVE', 'REJECT']), saveToTemplate: z.boolean().optional(),
  }), async (ctx, a) => {
    const e = await edit(ctx, a);
    const c = findOne(e.task.constraints.filter(c => c.approvalStatus === 'PENDING_REVIEW'), a.restriction, i => [i.title, i.id], 'sugerencia pendiente');
    const approve = a.decision === 'APPROVE';
    const save = approve && a.saveToTemplate === true;
    return {
      text: e.title + '\n' + (approve ? 'Aprobar' : 'Rechazar') + ' «' + c.title + '».' +
        (save ? ' Guardar también en la plantilla compartida.' : ''),
      animation: 'inspect',
      execute: async () => {
        await e.verify();
        await api.reviewLookaheadConstraint(e.plan.id, e.task.id, c.id, a.decision, save);
        return { text: 'Sugerencia ' + (approve ? 'aprobada' : 'rechazada') + ' · ' + c.title, path: e.path };
      },
    };
  }, raw => {
    const m = /^(aprueba|rechaza) (?:la )?sugerencia (.+?) (?:de|en) (?:la )?(?:partida|tarea|wbs) ([\w.-]+)$/iu.exec(raw);
    if (m) return { decision: normalize(m[1]) === 'aprueba' ? 'APPROVE' : 'REJECT', task: m[3], restriction: m[2] };
  }),

  tool('lookahead_unblock', 'Liberar una restricción aprobada, verificar ERP o gestionar contacto desde el checklist de tres semanas.', z.object({
    ...target, action: z.enum(['VERIFY_ERP', 'MARK_RELEASED', 'CALL_SUPPLIER', 'CALL_SUBCONTRACTOR', 'CALL_FIELD_CHIEF', 'WHATSAPP_SUBCONTRACTOR', 'WHATSAPP_FIELD_CHIEF']),
  }), async (ctx, a) => {
    const e = await edit(ctx, a);
    const c = findOne(e.task.constraints.filter(c => c.approvalStatus === 'APPROVED'), a.restriction, i => [i.title, i.materialQuery, i.id], 'restricción aprobada');
    if (c.releaseStatus === 'LIBERADA') throw new Error('La restricción ya está liberada.');
    if (a.action === 'MARK_RELEASED') {
      if (e.task.hseBlocks?.length) throw new Error('Partida bloqueada por seguridad · ' + e.task.hseBlocks.join(', '));
      if (c.category === 'SEGURIDAD' && !canSignHse(ctx.user, e.plan.projectId)) {
        throw new Error('Solo Prevención o Administración de la obra pueden liberar una restricción de seguridad.');
      }
    }
    // Match the choices available in the checklist for this restriction and crew.
    const allowed = c.category === 'MATERIALES' ? ['VERIFY_ERP', 'CALL_SUPPLIER']
      : c.category === 'MANO_DE_OBRA' && e.task.executionMode === 'SUBCONTRATISTA'
        ? ['WHATSAPP_SUBCONTRACTOR', 'CALL_SUBCONTRACTOR', 'CALL_FIELD_CHIEF']
        : ['CALL_FIELD_CHIEF', 'WHATSAPP_FIELD_CHIEF'];
    if (a.action !== 'MARK_RELEASED' && !allowed.includes(a.action)) {
      throw new Error('Esta gestión no está disponible para la restricción y la modalidad seleccionadas.');
    }
    const external = /^(CALL|WHATSAPP)_/.test(a.action);
    const transport = external ? await channel(a.action.startsWith('CALL')) : undefined;
    const contact = a.action === 'CALL_SUPPLIER' ? c.erp?.supplierName :
      a.action.endsWith('SUBCONTRACTOR') ? e.task.subcontractorName : undefined;
    const text = [e.title, c.title, actionLabels[a.action], contact, transport?.label,
      external && 'Se usará el contacto vigente de la obra y el mensaje de seguimiento de la partida.'].filter(Boolean).join('\n');
    return {
      text, animation: external ? 'speak' : 'inspect', execute: async () => {
        await e.verify();
        await transport?.verify();
        const result = await api.triggerLookaheadUnblock(e.plan.id, e.task.id, c.id, a.action);
        const saved = result.tasks.find(t => t.id === e.task.id)?.constraints.find(i => i.id === c.id);
        const log = saved?.automationLogs[0];
        return {
          text: [c.title, saved?.releaseStatus, log?.detail, log?.replyText].filter(Boolean).join('\n'),
          animation: log?.status === 'ERROR' ? 'error' : 'success', path: e.path
        };
      }
    };
  }, raw => {
    const m = /^(libera|verifica (?:en )?(?:el )?erp) (?:la )?restricci[oó]n (.+?) (?:de|en) (?:la )?(?:partida|tarea|wbs) ([\w.-]+)$/iu.exec(raw);
    if (m) return { action: normalize(m[1]) === 'libera' ? 'MARK_RELEASED' : 'VERIFY_ERP', task: m[3], restriction: m[2] };
  }),
];
