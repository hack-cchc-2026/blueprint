import { z } from 'zod';
import { schedule } from '@shared/planning/cpm';
import type { NamedTask, Publication } from '@shared/planning/publication';
import { api, type RealPlanningProject } from '../lib/api';
import { findOne, requirePermission, tool, type Context, type Tool } from './tools';
import { active, canPublish, constraint, project, ref, traba, wbs } from './planning-common';
import { lookaheadTools } from './planning-lookahead';
import { alertTools } from './planning-alerts';
import { describeTask, followUpTools } from './planning-follow-up';
import { supplyLabel } from '../lib/weekly';

const money = (amount: string | null) => amount == null ? 'sin datos' : '$' + BigInt(amount).toLocaleString('es-CL') + ' CLP';
const days = (n: number) => n === 1 ? '1 día' : n + ' días';
const summary = (p: RealPlanningProject) => [
  p.code + ' · ' + p.name,
  p.scenario?.forecast ? days(p.scenario.delayDays) + ' de atraso, ' + money(p.scenario.totalClp) +
    (p.scenario.totalUf ? ' (' + p.scenario.totalUf + ' UF)' : '') + ' · CPM v' + p.scenario.current.version
    : p.planError || 'sin proyección',
  active(p).length + ' trabas activas', p.scenario?.unmodeledConstraintIds?.length && 'Hay trabas sin modelar',
  p.hseBlocks?.length && 'Publicación bloqueada por seguridad · ' + p.hseBlocks.join(', '),
].filter(Boolean).join(' · ');
const blocks = (p: RealPlanningProject) => {
  const impacts = new Map(p.scenario?.constraintImpacts?.map(row => [row.constraintId, row]));
  return active(p).map(c => {
    const impact = impacts.get(c.id);
    return [
      c.wbsCode, c.taskName, c.cause, c.erpPoNumber, c.supplyState !== 'RECEIVED' && supplyLabel(c.supplyState),
      c.isHardGate && 'Bloqueo HSE',
      c.supplyState === 'RECEIVED' ? 'Recibido, pendiente de verificación'
        : impact?.amountClp == null || impact.delayDays == null ? 'Impacto CPM pendiente de cálculo'
          : (impact.isCriticalPath ? 'Ruta crítica' : 'Con holgura') +
            ' · Impacto marginal de ' + days(impact.delayDays) + ' · ' + money(impact.amountClp),
    ].filter(Boolean).join(' · ');
  });
};
const path = (p: RealPlanningProject) => '/obras/' + encodeURIComponent(p.id);
const views = z.enum(['resumen', 'gantt', 'ruta_critica', 'trabas', 'decisiones', 'seguimiento', 'presupuesto', 'bitacora']);

function details(p: RealPlanningProject, view: z.infer<typeof views>, item?: string): string[] {
  const plan = p.current;
  switch (view) {
    case 'gantt':
    case 'ruta_critica': {
      if (!plan) return ['No hay plan publicado.'];
      const tasks = view === 'ruta_critica' ? plan.tasks.filter(t => p.scenario?.forecast?.criticalWbs.includes(t.wbs)) : plan.tasks;
      const selected = item ? [findOne(tasks, item, t => [t.wbs, t.name], 'partida')] : tasks;
      const gated = new Set(p.hseBlockedWbs ?? p.constraints.filter(c => c.isHardGate).map(c => c.wbsCode));
      return selected.map(t => {
        const timing = p.scenario?.forecast?.tasks.find(r => r.wbs === t.wbs);
        return [
          t.wbs + ' · ' + t.name, t.durationDays + ' días',
          gated.has(t.wbs) && 'Partida bloqueada por seguridad',
          timing && 'inicio ' + timing.earlyStart, timing && 'holgura ' + timing.floatDays,
          timing?.critical && 'crítica', t.predecessors.length && 'depende de ' + t.predecessors.join(', '),
        ].filter(Boolean).join(' · ');
      });
    }
    case 'trabas': return blocks(p);
    case 'decisiones': return p.decisions.map(d =>
      [d.folio, d.wbsCode, d.title, d.status === 'APPROVED' ? 'Aprobada' : 'Rechazada', money(d.costClp),
      d.recoverDays + ' días', d.decidedByEmail].join(' · '));
    case 'seguimiento': return p.actionItems.map(a => describeTask(p, a));
    case 'presupuesto': return p.accounts.map(a => [a.code, a.name, 'Presupuesto ' + money(a.budgetClp),
    'comprometido ' + money(a.committedClp), 'gastado ' + money(a.spentClp), 'saldo ' + money(a.balance)].join(' · '));
    case 'bitacora': return p.auditLogs.map(a => [a.createdAt, a.folio, a.action, a.actorEmail].filter(Boolean).join(' · '));
    default: return plan ? [
      'Plan v' + plan.version + ' · inicio ' + plan.startDate + ' · corte ' + plan.valuationDate +
      ' · costo diario ' + money(plan.siteFixedDailyClp),
      'Entrega base ' + (p.scenario?.baseline.lastWorkDay ?? 'sin datos') + ' · prevista ' +
      (p.scenario?.forecast?.lastWorkDay ?? 'sin datos'),
      ...blocks(p),
    ] : blocks(p);
  }
}

const intervention = z.object({
  project, constraint,
  costClp: z.string().regex(/^(0|[1-9]\d{0,14})$/).describe('Costo en CLP sin separadores, indicado por el usuario'),
  recoverDays: z.number().int().nonnegative().describe('Días de recuperación indicados por el usuario'),
});
const decision = intervention.extend({ status: z.enum(['APPROVED', 'REJECTED']), title: ref.max(200).min(2).optional() });

async function simulate(ctx: Context, args: z.infer<typeof intervention>, deciding = false) {
  const { id } = ctx.project(args.project);
  if (deciding) requirePermission(canPublish(ctx.user, id));
  const p = await api.planningProject(id);
  if (deciding) requirePermission(p.canDecide === true);
  const c = traba(p, args.constraint);
  if (c.isHardGate) throw new Error('Partida bloqueada por seguridad · ' + c.wbsCode + '. Resuelve la urgencia antes de simular una recuperación.');
  const payload = { constraintId: c.id, costClp: args.costClp, recoverDays: args.recoverDays };
  const { scenario: s, revision } = await api.planningSimulate(id, payload);
  if (p.revision !== revision) throw new Error('La obra cambió. Vuelve a simular antes de decidir.');
  if (!s?.forecast || !s.withoutAction) throw new Error('Faltan datos para calcular la recuperación.');
  const text = [
    p.name + ' · ' + c.wbsCode + ' · ' + c.taskName + ' · ' + c.cause,
    'Medida de ' + money(args.costClp) + ' para recuperar ' + args.recoverDays + ' días de la partida.',
    'Sin medida, ' + s.withoutAction.delayDays + ' días de atraso y ' + money(s.withoutAction.totalClp) + '.',
    'Con medida, ' + s.delayDays + ' días de atraso y ' + money(s.totalClp) + '. Beneficio neto ' +
      money(s.projectedBenefitClp) + (s.projectedBenefitUf ? ' (' + s.projectedBenefitUf + ' UF)' : '') + '.',
  ].join('\n');
  return { p, c, payload, text, revision };
}

function localMeasure(text: string) {
  // Do not turn "por 2 días" into a cost of $2, or silently truncate amounts.
  if (/\b(?:uf|usd|mil|millon|millones)\b|\d,\d/.test(text)) return;
  const cost = /\$\s*([\d.]+)/.exec(text)?.[1] ?? /([\d.]+)\s*(?:clp|pesos)\b/.exec(text)?.[1] ??
    /\b(?:por|costo(?: de)?)\s+([\d.]+)\b(?!\s*dias?\b)/.exec(text)?.[1];
  const days = /\b(\d+)\s*dias?\b/.exec(text)?.[1];
  const constraint = wbs(text);
  if (cost && days && constraint && /^(\d+|\d{1,3}(?:\.\d{3})+)$/.test(cost)) {
    return { costClp: cost.replaceAll('.', ''), recoverDays: Number(days), constraint };
  }
}

// Patch only the WBS rows the user named. Preserve saved progress and same-day handoffs.
const code = ref.max(64).regex(/^[^,\s]+$/);
const publication = z.object({
  project,
  startDate: z.string().date().optional(), valuationDate: z.string().date().optional(),
  siteFixedDailyClp: z.string().regex(/^(0|[1-9]\d{0,17})$/).optional(),
  ufPrice: z.string().regex(/^\d{1,14}([,.]\d{1,10})?$/).optional(), ufSource: ref.max(200).optional(),
  removeUf: z.boolean().optional(), removeWbs: z.array(code).optional(),
  tasks: z.array(z.object({
    wbs: code, name: ref.max(160).optional(), durationDays: z.number().int().min(0).max(2147483647).optional(),
    predecessors: z.array(code).optional(), earliestStart: z.string().date().optional(), removeEarliestStart: z.boolean().optional(),
  }).strict()).optional(),
});

function publishDraft(p: RealPlanningProject, a: z.infer<typeof publication>) {
  const old = p.current;
  if (!a.tasks?.length && !a.removeWbs?.length && !a.startDate && !a.valuationDate && !a.siteFixedDailyClp && !a.ufPrice && !a.removeUf) {
    throw new Error('Indica las partidas, los importes o las fechas que quieres publicar.');
  }
  const startDate = a.startDate ?? old?.startDate;
  const valuationDate = a.valuationDate ?? old?.valuationDate;
  if (!startDate || !valuationDate) throw new Error('Indica inicio de obra y fecha de corte en formato AAAA-MM-DD.');
  if (!!a.ufPrice !== !!a.ufSource || (a.ufPrice && a.removeUf)) throw new Error('Indica el valor de la UF junto con su fuente.');
  const ufRate = a.ufPrice && a.ufSource ? { clpPerUf: a.ufPrice.replace(',', '.'), source: a.ufSource }
    : !a.removeUf && valuationDate === old?.valuationDate ? old.ufRate : null;
  const rows = new Map<string, NamedTask>(old?.tasks.map(t => [t.wbs, t]));
  const changed = new Set<string>();
  for (const w of a.removeWbs ?? []) {
    if (!rows.delete(w)) throw new Error('No se encontró la partida ' + w + '.');
    changed.add(w);
  }
  for (const patch of a.tasks ?? []) {
    const { wbs } = patch;
    if (changed.has(wbs)) throw new Error('La partida ' + wbs + ' aparece más de una vez.');
    changed.add(wbs);
    const task = rows.get(wbs);
    const name = patch.name ?? task?.name;
    const durationDays = patch.durationDays ?? task?.durationDays;
    if (!name || durationDays === undefined) throw new Error('Indica nombre y duración para ' + wbs + '.');
    const predecessors = patch.predecessors ?? task?.predecessors ?? [];
    rows.set(wbs, {
      name, wbs, durationDays, predecessors, progress: task?.progress,
      earliestStart: patch.removeEarliestStart ? undefined : patch.earliestStart ?? task?.earliestStart,
      sameDayPredecessors: task?.sameDayPredecessors?.filter(id => predecessors.includes(id)),
    });
  }
  if (!rows.size) throw new Error('Se requiere al menos una partida con WBS, nombre y duración.');
  const draft: Publication = {
    calendar: 'CALENDAR_DAYS', startDate, valuationDate, ufRate, tasks: Array.from(rows.values()),
    siteFixedDailyClp: a.siteFixedDailyClp ?? p.siteFixedDailyClp,
  };
  const expectedVersion = old?.version ?? 0;
  const result = schedule({
    projectId: p.id, version: expectedVersion + 1, startDate, calendar: draft.calendar,
    tasks: draft.tasks.map(({ name, ...task }) => task),
  });
  const text = [
    'Publicar ' + (old ? 'una revisión de v' + old.version : 'la línea base') + ' de ' + p.name + '.',
    'Inicio ' + startDate + ' · corte ' + valuationDate + ' · costo diario ' + money(draft.siteFixedDailyClp),
    ufRate ? 'UF ' + ufRate.clpPerUf + ' CLP · ' + ufRate.source : 'Sin tasa UF para este corte.',
    ...Array.from(changed, w => {
      const t = rows.get(w);
      if (!t) return 'Quitar ' + w;
      return [w, t.name, t.durationDays + ' días', 'predecesoras ' + (t.predecessors.join(', ') || 'ninguna'),
        'inicio mínimo ' + (t.earliestStart || 'sin fijar')].join(' · ');
    }),
    rows.size + ' partidas resultantes · término planificado ' + (result.lastWorkDay || result.endExclusive) + '.',
  ].join('\n');
  return { text, payload: { ...draft, expectedVersion } };
}

export const planningTools: Tool[] = [
  tool('planning_portfolio', 'Compara plazos, costos y trabas activas del portafolio visible.', z.object({
    blocks: z.boolean().optional(),
  }), async (_ctx, args) => {
    const projects = await api.planningPortfolio();
    return {
      text: projects.flatMap(p => [summary(p), ...(args.blocks ? blocks(p) : [])]).join('\n') || 'Sin obras visibles.',
      path: args.blocks ? '/trabas' : '/portafolio', animation: 'blueprint'
    };
  }, (_, n) => {
    if (/^(?:(?:ver|lista|muestra(?:me)?|dame|consulta) (?:el )?)?portafolio$/.test(n) ||
        /(?:riesgo|atraso|sobrecosto|exposicion).*(?:portafolio|todas las obras)|que obra.*(?:riesgo|atraso|sobrecosto|exposicion|atencion)/.test(n)) return {};
    if (/^(?:(?:ver|lista|muestra(?:me)?|dame) (?:las? |los )?)?(?:trabas|bloqueos)(?: activ[ao]s| pendientes)?[?.!]?$/.test(n)) return { blocks: true };
  }),

  tool('planning_detail', 'Detalle de una obra, Gantt, ruta crítica, decisiones, presupuesto o bitácora. item filtra una partida.', z.object({
    project, view: views.optional(), item: ref.optional(),
  }), async (ctx, a) => {
    const p = await api.planningProject(ctx.project(a.project).id);
    const lines = details(p, a.view ?? 'resumen', a.item);
    return { text: [summary(p), ...lines].join('\n'), path: path(p), animation: 'blueprint' };
  }, (_, n) => {
    if (/\b(?:crea|edita|modifica|publica|cambia|sube|aprueba|rechaza|simula|registra|agrega|elimina)\b/.test(n)) return;
    if (/ruta critica/.test(n)) return { view: 'ruta_critica' };
    if (/\b(?:gantt|plan vigente)\b/.test(n)) return { view: 'gantt', item: wbs(n) };
    if (/bitacora/.test(n)) return { view: 'bitacora' };
    if (/tareas de seguimiento/.test(n)) return { view: 'seguimiento' };
    if (/decisiones (?:de|en|tomadas|registradas)/.test(n)) return { view: 'decisiones' };
    if (/(?:trabas|bloqueos) (?:de|en|para)\b/.test(n) && !/todas/.test(n)) return { view: 'trabas' };
  }),

  tool('planning_simulate', 'Simular recuperación en CLP sin registrar una decisión.', intervention, async (ctx, a) => {
    const { text, p, c } = await simulate(ctx, a);
    return { text, animation: 'inspect', path: path(p) + '/decisiones/' + encodeURIComponent(c.id) };
  }, (_, n) => /\b(?:simula|simular|evalua|evaluar)\b/.test(n) ? localMeasure(n) : undefined),

  tool('planning_decide', 'Aprobar o rechazar una medida de recuperación sobre una traba de la Gantt. Requiere costo y días explícitos.', decision, async (ctx, a) => {
    const { text, p, c, payload, revision } = await simulate(ctx, a, true);
    const approve = a.status === 'APPROVED';
    const title = a.title ?? (approve ? 'Medida de recuperación para ' : 'Rechazar medida sobre ') + c.taskName;
    const idempotencyKey = crypto.randomUUID();
    return {
      text: (approve ? 'Aprobar' : 'Rechazar') + ' «' + title + '».\n' + text + (approve ?
        '\nSe registrará una tarea para Adquisiciones y se podrán enviar los avisos configurados.' :
        '\nSe registrará el rechazo sin aplicar la medida.'),
      animation: 'inspect',
      execute: async () => {
        const reply = await api.planningDecide(p.id, { ...payload, status: a.status, title, idempotencyKey, expectedRevision: revision });
        return { text: 'Decisión ' + (approve ? 'aprobada' : 'rechazada') + ' · ' + reply.receipt.folio, path: path(p) };
      },
    };
  }, (_, n) => {
    const command = /^(aprueba|rechaza)\b/.exec(n);
    const args = command && localMeasure(n);
    if (command && args) return { ...args, status: command[1] === 'aprueba' ? 'APPROVED' : 'REJECTED' };
  }),

  tool('planning_publish', 'Publicar línea base o revisión Gantt. tasks agrega o cambia solo las WBS indicadas. removeWbs elimina. Fechas AAAA-MM-DD y costos como texto sin separadores.', publication, async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(canPublish(ctx.user, p.id));
    const current = await api.planningProject(p.id);
    requirePermission(current.canPublish);
    if (current.hseBlocks?.length) {
      throw new Error('La publicación está bloqueada por seguridad. Resuelve primero ' + current.hseBlocks.join(', ') + '.');
    }
    const { text, payload } = publishDraft(current, a);
    return {
      text, animation: 'blueprint', execute: async () => {
        const { version } = await api.publish(p.id, payload);
        return { text: 'Plan publicado en ' + p.name + ' · v' + version, path: path(current) };
      }
    };
  }, raw => {
    const m = /^publica (?:una? )?(?:revisi[oó]n|versi[oó]n) (?:de |en )?(?:la )?gantt(?: (?:de|en) (?:la obra )?(.+?))?[, :] *(?:partida|wbs) ([\w.-]+) (?:a|de|con) (\d+) d[ií]as?$/iu.exec(raw);
    if (m) return { project: m[1], tasks: [{ wbs: m[2], durationDays: Number(m[3]) }] };
  }),
  ...lookaheadTools, ...alertTools, ...followUpTools,
];
