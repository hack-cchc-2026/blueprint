import { describeRecipients, supplyLabel } from '../lib/weekly';
import { z } from 'zod';
import { api, type PreventiveAlert } from '../lib/api';
import { canReportHse, canResolveHse, hseApi, type HseAlert } from '../lib/hse';
import { findOne, normalize, requirePermission, tool, type Context, type Tool } from './tools';
import { attachment, canPublish, channel, constraint, lookaheadTask, project, ref, task, traba, wbs, writable } from './planning-common';

const path = '/trabas';
const weekly = {
  call_warehouse: 'Llamar a bodega para verificar existencias',
  call_manager: 'Llamar a jefatura para consultar la gestión urgente',
  whatsapp_manager: 'Enviar a jefatura el resumen preventivo por WhatsApp',
  approve: 'Aprobar la gestión urgente y generar la tarea de Adquisiciones',
  dismiss: 'Descartar la alerta',
};
const shortageQty = (a: PreventiveAlert) => a.liveShortageQty ?? a.shortageQty;

async function requireWeeklyClear(projectId: string, alert: PreventiveAlert) {
  if (alert.isHardGate) throw new Error('Partida bloqueada por seguridad · ' + (alert.ganttWbs || alert.wbsCode));
  if (alert.isHardGate === undefined && alert.constraintId) {
    const plan = await api.planningProject(projectId);
    const target = plan.constraints.find(c => c.id === alert.constraintId);
    if (target?.isHardGate) throw new Error('Partida bloqueada por seguridad · ' + target.wbsCode);
  }
}

function shortage(a: PreventiveAlert) {
  return [a.wbsCode, a.taskName, a.materialName, 'faltan ' + shortageQty(a) + ' ' + a.unit, a.erpCheck.poNumber,
    a.isHardGate && 'Bloqueada por seguridad',
    a.resolutionStatus === 'DISMISSED' ? 'Descartada' : supplyLabel(a.liveSupplyState) || a.resolutionStatus, a.notificationNote].filter(Boolean).join(' · ');
}

const urgency = z.object({ project, folio: ref.describe('Folio de seguridad, por ejemplo HSE-001') });
const statuses = { OPEN: 'Abierta', ACKNOWLEDGED: 'Recibida', RESOLVED: 'Resuelta' };
function describe(h: HseAlert) {
  const link = h.constraintId ? 'Gantt' : h.lookaheadConstraintId ? 'Checklist' : undefined;
  return [h.folio, statuses[h.status], h.projectName, h.front, h.description, h.assigneeName, h.resolution,
    link || 'Sin vínculo a una partida', link && h.status !== 'RESOLVED' && 'Partida bloqueada por seguridad',
  ].filter(Boolean).join(' · ');
}

async function alerts(ctx: Context, name?: string) {
  const id = name ? ctx.project(name).id : ctx.current?.id;
  return (await hseApi.list()).filter(a => !id || a.projectId === id);
}

async function transition(ctx: Context, a: z.infer<typeof urgency>, reason?: string) {
  // A folio can repeat between worksites. Never pick the first match.
  const alert = findOne(await alerts(ctx, a.project), a.folio, item => [
    [item.folio, item.projectName].join(' · '), item.folio, item.id,
  ], 'urgencia');
  const assigned = alert.assigneeId === ctx.user.id && ctx.user.projectRoles.some(r =>
    r.projectId === alert.projectId && r.role !== 'AUDITOR_ITO');
  requirePermission(reason ? canResolveHse(ctx.user, alert) : canReportHse(ctx.user, alert.projectId) || assigned);
  if (alert.status === 'RESOLVED') throw new Error('Esta urgencia ya está resuelta.');
  if (reason && alert.status !== 'ACKNOWLEDGED') throw new Error('Primero acusa recibo de esta urgencia.');
  if (!reason && alert.status !== 'OPEN') throw new Error('Esta urgencia ya tiene acuse de recibo.');
  return {
    text: [reason ? 'Resolver la urgencia' : 'Acusar recibo', describe(alert), reason && 'Motivo · ' + reason].filter(Boolean).join('\n'),
    animation: 'alert',
    execute: async () => {
      const saved = reason ? await hseApi.resolve(alert.id, reason) : await hseApi.acknowledge(alert.id);
      return { text: describe(saved), path };
    },
  };
}

export const alertTools: Tool[] = [
  tool('weekly_alerts', 'Ver plan semanal, alertas preventivas por faltantes, gestiones y validaciones. Por defecto última carga.', z.object({
    project, version: z.number().int().positive().optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    const plan = (await api.listWeeklyAlerts(p.id)).find(r => !a.version || r.planVersionNumber === a.version);
    if (!plan) return { text: 'No encontré esa carga semanal en ' + p.name + '.', path };
    const lines = [
      p.name + ' · v' + plan.planVersionNumber + ' · ' + plan.filename + ' · ' + plan.rowCount + ' filas · ' + plan.alertCount + ' alertas',
      ...(plan.unverifiedWbs?.length ? ['Sin verificar · ' + plan.unverifiedWbs.join(', ')] : []),
      ...plan.alerts.map(i => [shortage(i), i.erpCheck.summary, i.actions[0]?.detail].filter(Boolean).join(' · ')),
      ...(plan.validationChecks ?? []).map(v => [v.wbsCode, v.status, v.title, v.detail].filter(Boolean).join(' · ')),
    ];
    return { text: lines.join('\n'), animation: 'inspect', path };
  }, (_, n) => /\b(?:alertas (?:preventivas|semanales)|plan semanal)\b/.test(n) &&
    !/^(?:sube|carga|importa|revisa|previsualiza|aprueba|descarta|llama|envia)\b/.test(n) ? {} : undefined),

  tool('weekly_upload', 'Revisar o importar archivo CSV o XLSX de plan semanal. previewOnly para solo revisar. autoDispatch solo si el usuario pide avisos o automatizaciones.', z.object({
    project, autoDispatch: z.boolean().optional(), previewOnly: z.boolean().optional(),
  }), async (ctx, a) => {
    const p = writable(ctx, a.project);
    const file = attachment(ctx, true);
    const auto = !a.previewOnly && a.autoDispatch === true;
    if (auto) requirePermission(canPublish(ctx.user, p.id));
    const review = await api.weeklyReview(p.id, file);
    const missing = review.filter(row => row.shortage == null || row.shortage > 0);
    const summary = [
      p.name + ' · ' + file.name + ' · ' + review.length + ' filas revisadas',
      ...missing.slice(0, 12).map(row => [row.wbs, row.material, row.shortage == null
        ? 'Sin verificar' : 'Faltan ' + row.shortage + ' ' + row.unit].filter(Boolean).join(' · ')),
      missing.length > 12 && 'Otras ' + (missing.length - 12) + ' filas con faltantes o sin verificar.',
      !missing.length && 'Sin faltantes detectados.',
    ].filter(Boolean).join('\n');
    if (a.previewOnly) return { text: summary + '\nRevisión sin publicar ni enviar avisos.', animation: 'inspect' };
    const recipients = auto ? describeRecipients(await api.weeklyRecipients(p.id)) : '';
    return {
      text: summary + '\nPublicar el plan semanal. Se actualizarán las trabas y alertas por faltantes.\n' +
        (auto ? 'Activar los avisos y automatizaciones configurados. Pueden incluir llamadas y WhatsApp reales. ' + recipients : 'Sin activar avisos ni automatizaciones.'),
      animation: 'blueprint', execute: async () => {
        if (auto && describeRecipients(await api.weeklyRecipients(p.id)) !== recipients) {
          throw new Error('Los destinatarios cambiaron. Vuelve a revisar la carga.');
        }
        const saved = await api.uploadWeeklyPlan(p.id, file, auto);
        return {
          text: p.name + ' · plan semanal v' + saved.planVersionNumber + ' · ' + saved.rowCount + ' filas · ' +
            saved.alertCount + ' alertas preventivas.' + (saved.unverifiedWbs?.length ? ' Sin verificar · ' + saved.unverifiedWbs.join(', ') : ''), path
        };
      },
    };
  }, (_, n) => /^(?:sube|carga|importa|revisa|previsualiza).*plan(?:ificacion)? semanal/.test(n) ?
    { previewOnly: /^(?:revisa|previsualiza)|sin publicar/.test(n),
      autoDispatch: /\bcon (?:avisos|notificaciones|automatizaciones)\b/.test(n) } : undefined),

  tool('weekly_action', 'Aprobar, descartar o contactar por una alerta preventiva del último plan semanal.', z.object({
    project, alert: ref.describe('WBS, OC, material o partida'), action: z.enum(['approve', 'dismiss', 'call_warehouse', 'call_manager', 'whatsapp_manager']),
  }), async (ctx, a) => {
    const p = writable(ctx, a.project);
    const resolve = a.action === 'approve' || a.action === 'dismiss';
    requirePermission(canPublish(ctx.user, p.id));
    const [latest] = await api.listWeeklyAlerts(p.id);
    const alert = findOne(latest?.alerts ?? [], a.alert, item => [
      item.wbsCode, item.id, item.materialName, item.taskName, item.erpCheck.poNumber,
    ], 'alerta semanal');
    if (resolve) await requireWeeklyClear(p.id, alert);
    if (alert.resolutionStatus && alert.resolutionStatus !== 'PENDING_APPROVAL') throw new Error('Esta alerta ya fue gestionada.');
    const transport = !resolve ? await channel(a.action.startsWith('call')) : undefined;
    const text = [p.name + ' · plan semanal v' + latest.planVersionNumber, shortage(alert), weekly[a.action],
    transport && transport.label + ' al contacto vigente de la obra.'].filter(Boolean).join('\n');
    return {
      text, animation: 'inspect', execute: async () => {
        const [current] = await api.listWeeklyAlerts(p.id);
        const fresh = current?.alerts.find(i => i.id === alert.id);
        if (latest.id !== current?.id || !fresh || fresh.resolutionStatus !== alert.resolutionStatus ||
            shortageQty(fresh) !== shortageQty(alert)) {
          throw new Error('La alerta cambió. Consulta el plan semanal más reciente.');
        }
        if (resolve) await requireWeeklyClear(p.id, fresh);
        await transport?.verify();
        const log = await api.executeWeeklyAlertAction(alert.id, a.action, shortageQty(alert));
        return {
          text: [log.detail, log.replyText].filter(Boolean).join('\n'), path,
          animation: log.status === 'error' ? 'error' : log.status === 'pending' ? 'wait' : 'success'
        };
      }
    };
  }, (_, n) => {
    const command = /^(aprueba|descarta) (?:la )?alerta (?:semanal|preventiva)\b/.exec(n);
    if (command && wbs(n)) return { alert: wbs(n), action: command[1] === 'aprueba' ? 'approve' : 'dismiss' };
  }),

  tool('hse_alerts', 'Consultar urgencias de seguridad HSE visibles, incluidas las últimas resueltas.', z.object({
    project, status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']).optional(), folio: ref.optional(),
  }), async (ctx, a) => {
    const list = (await alerts(ctx, a.project)).filter(item => (!a.status || a.status === item.status) &&
      (!a.folio || a.folio.toUpperCase() === item.folio.toUpperCase()));
    return {
      text: list.map(describe).join('\n') || 'Sin urgencias para esta consulta.', path,
      animation: list.some(i => i.status !== 'RESOLVED') ? 'alert' : 'inspect'
    };
  }, (_, n) => {
    if (/\b(?:urgencias|alertas (?:hse|de seguridad)|hse-\d+)\b/.test(n) && !/^(?:reporta|publica|crea|resuelve|cierra|acusa|confirma|registra)\b/.test(n)) {
      const site = /(?:de|en|para) (?:la )?(?:obra|proyecto) (.+)$/.exec(n)?.[1];
      return { project: site, folio: /hse-\d+/.exec(n)?.[0], status: /resueltas/.test(n) ? 'RESOLVED' : /abiertas/.test(n) ? 'OPEN' : undefined };
    }
  }),

  tool('hse_report', 'Reportar una urgencia HSE real en una obra, frente y responsable concretos. Puede vincular una traba Gantt o una restricción de seguridad del checklist.', z.object({
    project, front: ref.max(160), description: ref.max(2000), assignee: ref.describe('Nombre o correo del responsable'),
    constraint: constraint.describe('Solo Gantt, referencia de la traba').optional(),
    task: task.describe('Solo checklist, WBS o nombre de la partida').optional(),
    restriction: ref.describe('Solo checklist, título de la restricción de seguridad').optional(),
  }), async (ctx, a) => {
    const p = ctx.project(a.project);
    requirePermission(canReportHse(ctx.user, p.id));
    const eligible = ctx.users.filter(u => u.isActive && u.projectRoles.some(r => r.projectId === p.id && r.role !== 'AUDITOR_ITO'));
    const lead = findOne(eligible, a.assignee, u => [u.email, u.fullName, u.id], 'responsable activo de la obra');
    const body = { projectId: p.id, front: a.front, description: a.description, assigneeId: lead.id, requestId: crypto.randomUUID() };
    // A provider or the offline matcher can leave a requested link in the
    // description. An unlinked report would silently leave the task open.
    const message = normalize(ctx.message ?? '');
    const unlinked = /\b(?:sin (?:vincul|asoci|enlaz)|no (?:la |lo )?(?:vincul|asoci|enlaz))/.test(message);
    const wantsChecklist = /\b(?:checklist|lookahead|plan(?:ificacion)? (?:de )?(?:tres|3) semanas)\b/.test(message);
    const wantsGantt = /\bgantt\b/.test(message);
    const wantsLink = wantsChecklist || wantsGantt ||
      /\b(?:vincula|asocia|enlaza)(?:r|la|lo|rla|rlo)?\b/.test(message) ||
      /\b(?:vinculad|asociad|enlazad)[ao] (?:a|con) (?:la |una )?(?:traba|restriccion|partida)\b/.test(message);
    if ((a.constraint && (a.task || a.restriction)) || !!a.task !== !!a.restriction ||
      (unlinked && (a.task || a.constraint)) ||
      (!unlinked && wantsLink && ((!a.task && !a.constraint) || (wantsChecklist && !a.task) || (wantsGantt && !a.constraint)))) {
      throw new Error('Indica una traba de la Gantt, o una partida y su restricción de seguridad del checklist.');
    }
    const gantt = a.constraint ? traba(await api.planningProject(p.id), a.constraint) : undefined;
    const checklist = a.task ? await lookaheadTask(p.id, a.task) : undefined;
    const safety = checklist && findOne(checklist.task.constraints.filter(c =>
      c.category === 'SEGURIDAD' && c.approvalStatus === 'APPROVED'), a.restriction, c => [c.title, c.id], 'restricción de seguridad aprobada');
    const text = ['Publicar urgencia de seguridad en ' + p.name, 'Frente · ' + a.front, a.description,
    'Responsable · ' + lead.fullName + ' (' + lead.email + ')', gantt && 'Gantt · ' + gantt.wbsCode + ' · ' + gantt.cause,
    safety && checklist && 'Checklist · ' + checklist.task.wbsCode + ' · ' + safety.title,
    gantt || safety ? 'La partida quedará bloqueada hasta el cierre por Prevención o Administración de la obra.'
      : 'Sin vínculo a una partida. Esta urgencia no bloqueará la planificación.'].filter(Boolean).join('\n');
    return {
      text, animation: 'alert', execute: async () => {
        const saved = await hseApi.publish({ ...body, constraintId: gantt?.id, lookaheadConstraintId: safety?.id });
        return { text: 'Urgencia publicada · ' + describe(saved), path };
      }
    };
  }, raw => {
    const m = /^(?:reporta|publica|crea|registra) (?:una )?urgencia(?: (?:de seguridad|HSE))?(?: en (?:la obra )?([^,]+))?,?\s+frente\s+(.+?),\s*(?:responsable|asignada a)\s+([^,:]+)[,:]\s*(.+)$/iu.exec(raw);
    if (m) return { project: m[1], front: m[2], assignee: m[3], description: m[4] };
  }),

  tool('hse_acknowledge', 'Acusar recibo de una urgencia HSE abierta por folio.', urgency, (ctx, a) => transition(ctx, a),
    (_, n) => {
      const m = /^(?:acusa|confirma) recibo.*\b(hse-\d+)\b(?: (?:de|en) (?:la obra )?(.+))?$/.exec(n);
      if (m) return { folio: m[1], project: m[2] };
    }),

  tool('hse_resolve', 'Resolver una urgencia HSE recibida. Requiere motivo de cierre.', urgency.extend({
    reason: ref.max(1000),
  }), (ctx, a) => transition(ctx, a, a.reason), raw => {
    const m = /^(?:resuelve|cierra) (?:la )?(?:urgencia )?(hse-\d+)(?: (?:de|en) (?:la obra )?(.+?))?(?:\s*[:,]| por| con motivo)\s*(.+)$/iu.exec(raw);
    if (m && !/^favor\b/i.test(m[3])) return { folio: m[1], project: m[2], reason: m[3] };
  }),
];
