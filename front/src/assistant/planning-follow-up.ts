import { z } from 'zod';
import { api, type RealPlanningProject } from '../lib/api';
import { supplyLabel } from '../lib/weekly';
import { findOne, normalize, requirePermission, tool, type Tool } from './tools';
import { canPublish, constraint, project, ref, traba, writable } from './planning-common';

const evidence = ref.min(2).max(1000).describe('Respaldo textual proporcionado por el usuario, sin inventar datos');
const link = (id: string) => '/obras/' + encodeURIComponent(id);
type Task = RealPlanningProject['actionItems'][number];

export function describeTask(p: RealPlanningProject, task: Task) {
  const c = p.constraints.find(c => c.id === task.constraintId);
  const status = task.status === 'VERIFIED' ? 'Verificada' : task.status === 'DONE'
    ? 'Cumplida, pendiente de verificación' : 'Pendiente';
  return [task.title, c?.wbsCode, task.ownerRole, 'Plazo ' + task.dueDate, status,
    supplyLabel(c?.supplyState), c?.isHardGate && 'Verificación bloqueada por seguridad',
    task.commitment && 'Compromiso para ' + task.promisedDate + ' · ' + task.commitment,
    task.completionEvidence && 'Cumplimiento · ' + task.completionEvidence,
    task.verificationEvidence && 'Verificación · ' + task.verificationEvidence,
  ].filter(Boolean).join(' · ');
}

const explanation = {
  commit: 'Registrar el compromiso de entrega. El faltante sigue activo hasta la recepción.',
  complete: 'Registrar el cumplimiento. La tarea quedará pendiente de verificación por jefatura.',
  verify: 'Verificar la tarea. La traba se cerrará cuando todas sus tareas estén verificadas.',
};

export const followUpTools: Tool[] = [
  tool('planning_estimate', 'Vincular o corregir la partida y atraso de una traba, con fundamento explícito.', z.object({
    project, constraint, wbsCode: ref.max(64).describe('Código WBS de destino de la Gantt vigente'),
    slipDays: z.number().int().min(0).max(365).describe('Días de atraso declarados'), evidence,
  }), async (ctx, a) => {
    const { id } = ctx.project(a.project);
    requirePermission(canPublish(ctx.user, id));
    const p = await api.planningProject(id);
    requirePermission(p.canPublish);
    const c = traba(p, a.constraint);
    const destination = normalize(a.wbsCode);
    if (c.isHardGate || p.hseBlockedWbs?.some(wbs => normalize(wbs) === destination) ||
        p.constraints.some(row => row.isHardGate && normalize(row.wbsCode) === destination)) {
      throw new Error('La partida está bloqueada por seguridad.');
    }
    if (c.supplyState === 'RECEIVED' || p.decisions.some(d => d.constraintId === c.id && d.status === 'APPROVED')) {
      throw new Error('Ya se recibió el material o la traba ya tiene una decisión aprobada.');
    }
    const target = p.current?.tasks.find(t => normalize(t.wbs) === destination);
    if (!p.current || !target) throw new Error('No encontré esa partida en la Gantt vigente.');
    const body = { wbsCode: target.wbs, slipDays: a.slipDays, evidence: a.evidence, expectedUpdatedAt: c.updatedAt };
    return {
      text: [p.name + ' · Plan v' + p.current.version, 'Traba ' + c.wbsCode + ' · ' + c.cause,
        'Vincular a ' + target.wbs + ' · ' + target.name + ' · ' + a.slipDays + (a.slipDays === 1 ? ' día' : ' días') +
          ' de atraso declarado', 'Fundamento · ' + a.evidence,
        'El impacto en la entrega se recalculará con las holguras y las demás trabas.'].join('\n'),
      execute: async () => {
        const fresh = await api.planningProject(id);
        if (fresh.revision !== p.revision) throw new Error('La obra cambió. Revisa la estimación antes de guardar.');
        await api.estimateImpact(id, c.id, body);
        return { text: 'Estimación guardada para ' + target.wbs + ' · ' + target.name, path: link(id) };
      },
    };
  }, raw => {
    const m = /^vincula (?:la )?traba (.+?) a (?:la )?partida (\S+) con (\d+) d[ií]as? de atraso\s*:\s*(.+)$/iu.exec(raw);
    if (m) return { constraint: m[1], wbsCode: m[2], slipDays: Number(m[3]), evidence: m[4] };
  }),

  tool('planning_follow_up', 'Registrar compromiso de entrega con fecha, completar o verificar una tarea de seguimiento con evidencia.', z.object({
    project, task: ref.describe('Título, WBS o identificador de la tarea'),
    action: z.enum(['commit', 'complete', 'verify']), evidence,
    promisedDate: z.string().date().optional().describe('Fecha AAAA-MM-DD solo para commit'),
  }), async (ctx, a) => {
    const { id } = writable(ctx, a.project);
    const p = await api.planningProject(id);
    const task = findOne(p.actionItems, a.task, row => [
      row.title, row.id, p.constraints.find(c => c.id === row.constraintId)?.wbsCode,
    ], 'tarea de seguimiento');
    const c = p.constraints.find(c => c.id === task.constraintId);
    const verify = a.action === 'verify';
    const owner = task.ownerRole === 'Adquisiciones' ? 'PROCUREMENT' : task.ownerRole === 'Jefe de Obra' ? 'SITE_CHIEF' : task.ownerRole;
    requirePermission(canPublish(ctx.user, id) || ctx.user.projectRoles.some(r =>
      r.projectId === id && r.role === (verify ? 'SITE_CHIEF' : owner)));
    if (task.status !== (verify ? 'DONE' : 'PENDING')) {
      throw new Error('La tarea no está en el estado requerido. Solo se verifica después del cumplimiento.');
    }
    if (verify && c?.isHardGate) throw new Error('La verificación está bloqueada por seguridad.');
    if (a.action === 'commit') {
      if (!a.promisedDate) throw new Error('Indica la fecha comprometida en formato AAAA-MM-DD.');
      if (task.commitment || c?.supplyState === 'RECEIVED') throw new Error('Ya hay un compromiso o recepción.');
    } else if (c?.supplyState && c.supplyState !== 'RECEIVED') {
      throw new Error('Registra la recepción en bodega antes de completar o verificar la tarea.');
    }
    const body = { action: a.action, evidence: a.evidence, ...(a.action === 'commit' && { promisedDate: a.promisedDate }) };
    return {
      text: [p.name, describeTask(p, task), explanation[a.action], body.promisedDate, a.evidence].filter(Boolean).join('\n'),
      execute: async () => {
        const fresh = await api.planningProject(id);
        const latest = fresh.actionItems.find(t => t.id === task.id);
        if (!latest || describeTask(fresh, latest) !== describeTask(p, task) || latest.constraintId !== task.constraintId) {
          throw new Error('La tarea cambió. Revisa el seguimiento antes de confirmar.');
        }
        const saved = await api.followUp(id, task.id, body);
        return { text: saved.folio + ' · ' + task.title + ' · ' +
          (verify ? 'Verificada' : a.action === 'commit' ? 'Compromiso registrado' : 'Cumplida, pendiente de verificación'),
          path: link(id) };
      },
    };
  }, raw => {
    const m = /^(completa|verifica) (?:la )?tarea (.+?)\s*:\s*(.+)$/iu.exec(raw);
    if (m) return { task: m[2], action: normalize(m[1]) === 'verifica' ? 'verify' : 'complete', evidence: m[3] };
    const date = /^registra (?:el )?compromiso (?:de la )?tarea (.+?) para (\d{4}-\d{2}-\d{2})\s*:\s*(.+)$/iu.exec(raw);
    if (date) return { task: date[1], action: 'commit', promisedDate: date[2], evidence: date[3] };
  }),
];
