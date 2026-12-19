import { z } from 'zod';
import { api, type AuthUser, type RealPlanningProject } from '../lib/api';
import { findOne, requirePermission, type Context } from './tools';

export const ref = z.string().trim().min(1);
export const project = ref.optional();
export const task = ref.describe('WBS o nombre de la partida');
export const constraint = ref.describe('WBS, OC, material, título o referencia de la traba');

export function canPublish(user: AuthUser, projectId: string) {
  return user.projectRoles.some(r => r.projectId === projectId && r.role === 'SITE_ADMIN');
}

export function writable(ctx: Context, name?: string) {
  const p = ctx.project(name);
  requirePermission(ctx.user.tenantRole !== 'MEMBER' ||
    ctx.user.projectRoles.some(r => r.projectId === p.id && r.role !== 'AUDITOR_ITO'));
  return p;
}

export function attachment(ctx: Context, weekly = false) {
  const accepted = weekly ? /\.(csv|xlsx?)$/i : /\.(csv|xlsx)$/i;
  if (!ctx.file || !accepted.test(ctx.file.name) || !ctx.file.size || ctx.file.size > 5 * 1024 * 1024) {
    throw new Error('Adjunta un archivo ' + (weekly ? 'CSV, XLS o XLSX' : 'CSV o XLSX') + ' de hasta 5 MB.');
  }
  return ctx.file;
}

export function active(p: RealPlanningProject) {
  return p.constraints.filter(c => c.status === 'OPEN' || c.status === 'CONFIRMED');
}

export function traba(p: RealPlanningProject, name: string) {
  return findOne(active(p), name, c => [c.wbsCode, c.taskName, c.cause, c.sourceRef, c.erpPoNumber, c.materialName, c.id], 'traba');
}

export async function currentLookahead(projectId: string) {
  const plans = await api.listLookaheadPlans(projectId);
  return plans.find(p => p.projectId === projectId);
}

export async function lookaheadTask(projectId: string, name: string) {
  const plan = await currentLookahead(projectId);
  if (!plan) throw new Error('La obra no tiene un plan de tres semanas. Puedes subir uno en CSV o XLSX.');
  const task = findOne(plan.tasks, name, t => [t.wbsCode, t.name, t.id], 'partida');
  return { plan, task };
}

export function wbs(text: string) {
  return /\b(?:wbs|partida|tarea|traba)\s+([\w-]+(?:\.[\w-]+)*)\b/i.exec(text)?.[1];
}

// The planning endpoints select the site contact and channel at dispatch time.
export async function channel(voice: boolean) {
  const read = async () => {
    if (voice) {
      const s = await api.voiceStatus();
      if (!s.canCall) throw new Error(s.blockedReason || 'Las llamadas no están disponibles.');
      return s.transportMode;
    }
    const s = await api.waStatus();
    if (!s.canSend || !s.readyToSend) throw new Error(s.blockedReason || 'WhatsApp no está disponible.');
    return s.transportMode;
  };
  const mode = await read();
  return {
    label: mode === 'sim' ? 'Simulación' : 'Contacto real',
    verify: async () => {
      if (await read() !== mode) throw new Error('Cambió el modo de comunicación. Vuelve a solicitar la gestión.');
    },
  };
}
