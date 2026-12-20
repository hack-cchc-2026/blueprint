import { evaluateWorkingHoursWindow, type WorkingHoursPolicy } from '@destraba/shared';
import { day, LocalDateSchema } from '@destraba/shared/dist/planning/calendar';
import { projectionInclude, siteProjection } from '../planning/site-projection';
import type { PrismaService } from '../prisma/prisma.service';
import { unitLabel, type Scope } from './supply-policy';

type Priority = { priority: number; reason: string };
type Deadlines = { task?: string; promise?: string };

// demandKey() stores the weekly start in position 3. Legacy imports may
// have no key, in which case use the current publication if available.
function weeklyStart(key: string | null) {
  if (!key) return;
  try {
    const row: unknown = JSON.parse(key);
    if (Array.isArray(row)) return LocalDateSchema.safeParse(row[3]).data;
  } catch {
    return;
  }
}

function earliest(...dates: (string | null | undefined)[]) {
  return dates.filter((d): d is string => !!d && LocalDateSchema.safeParse(d).success).sort()[0];
}

function nextAction(stage: string | undefined, promise: string | undefined, late: boolean) {
  if (stage === 'VALIDATE_COMMITMENT' && !promise) return 'Adquisiciones debe validar la propuesta con su respaldo.';
  if (promise && late) return 'Contrastar las guías con bodega y revisar el saldo con jefatura.';
  if (promise || stage === 'TRACK_RECEIPT') return 'Bodega debe cotejar la guía y registrar lo recibido.';
  if (stage === 'CONTACT_SUPPLIER') return 'Revisar la respuesta del proveedor y confirmar cantidad, fecha y horario.';
  return 'Contrastar existencias y guías pendientes con bodega.';
}

export async function supplyPriorities(db: PrismaService, scope: Scope, now: Date): Promise<Map<string, Priority>> {
  const priorities = new Map<string, Priority>();
  const project = await db.project.findFirst({
    where: { id: scope.projectId, tenantId: scope.tenantId, status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
    include: {
      ...projectionInclude,
      actionItems: {
        where: { status: 'PENDING', constraintId: { not: null } },
        select: { constraintId: true, status: true, dueDate: true, promisedDate: true },
      },
      supplyCases: {
        where: { stage: { notIn: ['CLOSED', 'CANCELLED'] } },
        select: { constraintIds: true, stage: true },
      },
    },
  });
  if (!project) return priorities;
  const { open, scenario, impacts } = siteProjection(project);
  const { localDate: today } = evaluateWorkingHoursWindow(now, project.workingHoursJson as WorkingHoursPolicy);
  const starts = new Map(scenario?.current.tasks.map(t => [t.wbs, t.earlyStart]));
  const stages = new Map(project.supplyCases.flatMap(c => c.constraintIds.map(id => [id, c.stage] as const)));
  const deadlines = new Map<string, Deadlines>();
  for (const task of project.actionItems) {
    if (!task.constraintId || task.status !== 'PENDING') continue;
    const previous = deadlines.get(task.constraintId);
    deadlines.set(task.constraintId, {
      task: earliest(previous?.task, task.dueDate),
      promise: earliest(previous?.promise, task.promisedDate),
    });
  }

  for (const c of open) {
    if (c.supplyState === 'VERIFIED' || (!c.supplyState && c.shortageQty == null)) continue;
    if (c.isHardGate) {
      priorities.set(c.id, { priority: 100, reason: 'Bloqueo HSE. Solicitar revisión de Prevención antes de liberar la partida.' });
      continue;
    }
    const stage = stages.get(c.id);
    if (stage === 'REVIEW') {
      priorities.set(c.id, { priority: 95, reason: 'Jefatura debe revisar la evidencia antes de reanudar la gestión.' });
      continue;
    }
    // Use the balance already allocated to this demand. A PO or a promise
    // cannot cover it, and shared stock must never be allocated a second time.
    if (c.supplyState === 'RECEIVED' || c.shortageQty === 0) {
      priorities.set(c.id, { priority: 5, reason: 'Demanda cubierta. Reunir comprobantes y pedir verificación a jefatura.' });
      continue;
    }
    const { task, promise } = deadlines.get(c.id) ?? {};
    const start = weeklyStart(c.supplyKey) ?? starts.get(c.wbsCode);
    const need = earliest(start, task);
    const due = earliest(need, promise);
    const days = due ? day(due) - day(today) : undefined;
    const mismatch = !!(promise && need && promise > need);
    const impact = impacts.get(c.id);
    // Rank by calendar urgency, then use actual CPM impact and stock as
    // tie-breakers. Reserve the top bands for safety and manual review.
    const urgency = days == null ? 40 : days < 0 ? 80 : days === 0 || mismatch ? 65
      : days <= 2 ? 50 : days <= 7 ? 35 : 20;
    const priority = urgency + (impact?.isCriticalPath ? 7 : 0) + Math.min(3, impact?.delayDays ?? 0)
      + (c.availableQty === 0 ? 4 : 0);
    const balance = c.shortageQty == null ? 'Saldo sin verificar'
      : 'Faltan ' + c.shortageQty.toLocaleString('es-CL') + (c.unit ? ' ' + unitLabel(c.shortageQty, c.unit) : '');
    const deadline = promise && promise < today ? 'Compromiso vencido el ' + promise
      : task && task < today ? 'Tarea vencida el ' + task
      : mismatch ? 'Promesa del ' + promise + ' posterior a la necesidad del ' + need
      : promise ? 'Compromiso para el ' + promise
      : due ? 'Se necesita el ' + due : 'Confirmar la fecha de necesidad';
    const reason = [
      balance, deadline, impact?.isCriticalPath && 'Ruta crítica',
      impact?.delayDays && 'Atraso proyectado de ' + impact.delayDays + (impact.delayDays === 1 ? ' día' : ' días'),
      nextAction(stage, promise, mismatch || (days != null && days < 0)),
    ].filter(Boolean).join(' · ');
    priorities.set(c.id, { priority, reason });
  }
  return priorities;
}
