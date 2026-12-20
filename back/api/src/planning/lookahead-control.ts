import { BadRequestException } from '@nestjs/common';
import type { AgentMission, LookaheadPlan } from '@destraba/database';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LookaheadPlanRecord, LookaheadTask, ErpProjectSummary } from './lookahead.service';

const day = 86_400_000;
export function addDaysIso(date: string, days: number) {
  const time = Date.parse(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== date) throw new BadRequestException('Fecha de inicio inválida.');
  return new Date(time + days * day).toISOString().slice(0, 10);
}

export function computeIsoWeekNumber(date: string) {
  const thursday = new Date(addDaysIso(date, 0));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  return Math.ceil(((+thursday - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / day + 1) / 7);
}

export type PlanOptions = { buildingId?: string; startDate?: string };

export function calendar(weeks: number[], dates: string[], start?: string) {
  const first = Math.min(...weeks);
  const last = Math.max(...weeks);
  const dated = dates.findIndex(Boolean);
  const today = new Date();
  const startDate = start ? addDaysIso(start, 0) : dated >= 0
    ? addDaysIso(dates[dated], -(weeks[dated] - first) * 7)
    : addDaysIso(today.toISOString().slice(0, 10), 8 - (today.getUTCDay() || 7));
  const horizonWeeks = last - first + 1;
  return { startDate, endDate: addDaysIso(startDate, 7 * horizonWeeks - 1),
    startWeekNumber: first, endWeekNumber: last, horizonWeeks };
}

const channels = z.array(z.enum(['WHATSAPP', 'CALL', 'EMAIL'])).min(1).max(3)
  .refine(values => new Set(values).size === values.length);
const name = z.string().trim().min(1).max(160);
export const editAutomation = z.object({
  name, objectivePrompt: z.string().trim().min(1).max(850), channels, enabled: z.boolean(),
  executionOwner: z.enum(['AGENT', 'FIELD_CHIEF_REMINDER']),
}).partial().strict();
export const createAutomation = editAutomation.extend({ name, generateWithAi: z.boolean().optional() });
export const completion = z.object({
  completionStatus: z.enum(['COMPLETED','DELAYED','PENDING']),
  delayReason: z.string().trim().max(600).optional(), moveToNextWeek: z.boolean().optional(),
}).strict();
export function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException('Revisa los datos de la gestión de Lookahead.');
  return parsed.data;
}

export interface TaskAutomation {
  id: string;
  constraintId?: string;
  name: string;
  enabled: boolean;
  channels: z.infer<typeof channels>;
  executionOwner: 'AGENT' | 'FIELD_CHIEF_REMINDER';
  objectivePrompt: string;
  linkedMissionId?: string;
}

export function prepareAutomations(tasks: LookaheadTask[]) {
  for (const task of tasks) {
    const previous = task.automations ?? [];
    const pending = task.constraints.filter(c => c.approvalStatus === 'APPROVED' && c.releaseStatus !== 'LIBERADA');
    task.automations = [
      ...pending.map(c => previous.find(a => a.constraintId === c.id) ?? {
        id: randomUUID(), constraintId: c.id, enabled: true, name: c.title,
        executionOwner: 'AGENT' as const,
        channels: ['WHATSAPP'] as TaskAutomation['channels'],
        objectivePrompt: '¿Puedes confirmar el estado y el plazo de resolución? ' + c.detail,
      }),
      ...previous.filter(a => !a.constraintId || (a.linkedMissionId && !pending.some(c => c.id === a.constraintId))),
    ];
  }
}

export function fromHistory(row: LookaheadPlan & { project: { name: string; code: string } }): LookaheadPlanRecord {
  return {
    id: row.id, tenantId: row.tenantId, projectId: row.projectId,
    projectName: row.project.name, projectCode: row.project.code,
    buildingId: row.buildingId ?? undefined, buildingName: row.buildingName ?? undefined,
    startDate: row.startDate, endDate: row.endDate, startWeekNumber: row.startWeekNumber,
    endWeekNumber: row.endWeekNumber, horizonWeeks: row.horizonWeeks, title: row.title,
    sourceFilename: row.sourceFilename, status: row.status, uploadedBy: row.uploadedBy,
    uploadedAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    erpSummary: row.erpSummaryJson as unknown as ErpProjectSummary,
    tasks: row.tasksJson as unknown as LookaheadTask[],
  };
}

export function controlSummary(plan: LookaheadPlanRecord, missions: AgentMission[], dailyClp: number) {
  const linked = new Map(missions.map(m => [m.id, m]));
  const rows = plan.tasks.flatMap(task => task.constraints
    .filter(c => c.approvalStatus === 'APPROVED' && c.releaseStatus !== 'LIBERADA')
    .map(constraint => {
      const automation = task.automations?.find(a => a.constraintId === constraint.id && a.enabled);
      const mission = automation?.linkedMissionId ? linked.get(automation.linkedMissionId) : undefined;
      return { taskId: task.id, wbs: task.wbsCode, constraint, automation,
        mission: mission && { id: mission.id, status: mission.status, summary: mission.outcomeSummary } };
    }));
  const weeklyProgress = Array.from({ length: plan.horizonWeeks }, (_, i) => {
    const weekNumber = plan.startWeekNumber! + i;
    const tasks = plan.tasks.filter(t => t.weekNumber === weekNumber);
    return { weekNumber, totalTasks: tasks.length, completedTasks: tasks.filter(t => t.completionStatus === 'COMPLETED').length };
  });
  // Count overlapping days once. Moving work seven days shifts the original
  // scheduled interval, without multiplying a fixed site cost per constraint.
  const delayed = plan.tasks.filter(t => t.completionStatus === 'DELAYED');
  const delayedDays = new Set<string>();
  for (const t of delayed) {
    for (let i = 0; i < (t.shiftDays ?? 0); ++i) delayedDays.add(addDaysIso(t.plannedStart, -i - 1));
  }
  const atRisk = new Set(plan.tasks.filter(t => t.completionStatus !== 'COMPLETED' &&
    rows.some(r => r.taskId === t.id)).map(t => t.plannedStart));
  return {
    planId: plan.id, weeklyProgress,
    openRestrictions: {
      humanManaged: rows.filter(r => r.automation?.executionOwner === 'FIELD_CHIEF_REMINDER'),
      agentManaged: rows.filter(r => r.automation?.executionOwner === 'AGENT'),
      unassigned: rows.filter(r => !r.automation),
    },
    financialImpact: { dailyClp, preventiveRiskClp: atRisk.size * dailyClp,
      delayedTasksCount: delayed.length, actualDelayClp: delayedDays.size * dailyClp },
    weeklyCheckins: missions.filter(m => m.entityType === 'LOOKAHEAD_CHECKIN')
      .map(m => ({ id: m.id, weekNumber: Number(m.entityId), status: m.status })),
  };
}
