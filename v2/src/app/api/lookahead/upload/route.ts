import { NextResponse } from 'next/server';
import { fetchErpSnapshot } from '@/lib/erp';
import {
  ensureAutomationForTask,
  generateChecklistForTask,
  matchTaskToGantt,
} from '@/lib/agent';
import { readState, writeState } from '@/lib/store';
import type { LookaheadTask } from '@/lib/types';

interface UploadTaskInput {
  title: string;
  week: number;
  zone?: string;
  plannedDate: string;
  ganttCode?: string;
  assignedContactId?: string;
  executionMode?: 'casa' | 'subcontrato';
  isCriticalPath?: boolean;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    tasks?: UploadTaskInput[];
    replaceExisting?: boolean;
  };

  const incoming = Array.isArray(body.tasks) ? body.tasks : [];
  if (incoming.length === 0) {
    return NextResponse.json(
      { error: 'Debes incluir al menos una tarea en la planificación semanal.' },
      { status: 400 },
    );
  }

  const state = readState();
  const erp = await fetchErpSnapshot(state.project.businessCenterId);

  if (body.replaceExisting) {
    state.lookahead = [];
    state.automations = [];
  }

  const defaultObrero =
    state.contacts.find((c) => c.category === 'obrero') || state.contacts[0];

  const createdTasks: LookaheadTask[] = [];

  for (let i = 0; i < incoming.length; i++) {
    const raw = incoming[i];
    const title = String(raw.title || '').trim();
    if (!title) continue;

    const week = Number.isFinite(Number(raw.week)) && Number(raw.week) >= 1 ? Math.round(Number(raw.week)) : 1;
    const plannedDate = raw.plannedDate || '2026-12-21';
    const zone = raw.zone?.trim() || 'Edificio Norte · Piso 4';
    const assignedContactId = raw.assignedContactId || defaultObrero.id;

    const executionMode = raw.executionMode === 'subcontrato' ? 'subcontrato' : 'casa';
    const ganttMatch = matchTaskToGantt(title, plannedDate, state.gantt, raw.ganttCode);
    const checklist = await generateChecklistForTask(
      { title, zone, plannedDate, assignedContactId, executionMode },
      erp,
      state.contacts,
      state.safetyRecords,
      state.learnedTemplates,
    );

    const task: LookaheadTask = {
      id: `task-${Date.now()}-${i}`,
      title,
      week,
      zone,
      plannedDate,
      assignedContactId,
      executionMode,
      isCriticalPath: Boolean(raw.isCriticalPath ?? ganttMatch.isCriticalPath),
      ganttTaskId: ganttMatch.ganttTaskId,
      ganttCode: ganttMatch.ganttCode || raw.ganttCode,
      ganttMatchStatus: ganttMatch.ganttMatchStatus,
      ganttMatchNote: ganttMatch.ganttMatchNote,
      checklist,
    };

    state.lookahead.unshift(task);
    ensureAutomationForTask(task, state);
    createdTasks.push(task);
  }

  state.lastMonitorRunAt = new Date().toISOString();
  writeState(state);

  return NextResponse.json({
    ok: true,
    createdCount: createdTasks.length,
    createdTasks,
    state,
    erp,
  });
}
