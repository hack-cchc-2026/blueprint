import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import {
  ensureAutomationForTask,
  generateChecklistForTask,
  matchTaskToGantt,
} from '@/lib/agent';
import { fetchErpSnapshot } from '@/lib/erp';
import { parseLookaheadWorkbookNormalized, saveUploadedExcel } from '@/lib/excel';
import { readState, writeState } from '@/lib/store';
import type { LookaheadTask } from '@/lib/types';

export async function POST(req: Request) {
  const contentType = req.headers.get('content-type') || '';
  let buffer: Buffer;
  let fileName = '02-planificacion-3-semanas-bano.xlsx';

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'Adjunta un archivo Excel (.xlsx) o CSV.' },
        { status: 400 },
      );
    }
    fileName = file.name || fileName;
    buffer = Buffer.from(await file.arrayBuffer());
  } else {
    const samplePath = path.join(
      process.cwd(),
      'ejemplos',
      '02-planificacion-3-semanas-bano.xlsx',
    );
    if (!fs.existsSync(samplePath)) {
      return NextResponse.json({ error: 'Excel de ejemplo no encontrado' }, { status: 404 });
    }
    buffer = fs.readFileSync(samplePath);
  }

  const { rows, normalizationNote, usedAi } = await parseLookaheadWorkbookNormalized(buffer);
  if (rows.length === 0) {
    return NextResponse.json(
      { error: 'No se encontraron tareas válidas en el Excel de planificación semanal.' },
      { status: 400 },
    );
  }

  const savedPath = saveUploadedExcel(buffer, fileName, 'lookahead');
  const state = readState();
  const erp = await fetchErpSnapshot(state.project.businessCenterId);
  const defaultAssignee =
    state.contacts.find((c) => c.category === 'obrero') || state.contacts[0];

  state.lookahead = [];
  state.automations = [];

  // For very large real schedules (e.g. 150+ activities), cap Lookahead window to first 30 active activities
  // and run OpenAI enrichment on the first 6 tasks + fast deterministic ERP evaluation on the rest so upload finishes in <5s
  const windowRows = rows.slice(0, 30);

  const generatedTasks = await Promise.all(
    windowRows.map(async (r, i) => {
      const matchedContact = r.responsibleName
        ? state.contacts.find((c) =>
            c.name.toLowerCase().includes(r.responsibleName!.toLowerCase()),
          )
        : undefined;
      const assignedContactId = matchedContact?.id || defaultAssignee?.id || '';

      const ganttMatch = matchTaskToGantt(r.title, r.plannedDate, state.gantt, r.ganttCode);
      const checklist = await generateChecklistForTask(
        {
          title: r.title,
          zone: r.zone,
          plannedDate: r.plannedDate,
          assignedContactId,
          executionMode: r.executionMode,
        },
        erp,
        state.contacts,
        state.safetyRecords,
        state.learnedTemplates,
        i < 6,
        state.restrictionCatalog,
      );

      const task: LookaheadTask = {
        id: `task-xlsx-${Date.now()}-${i}`,
        title: r.title,
        week: r.week,
        zone: r.zone,
        plannedDate: r.plannedDate,
        assignedContactId,
        executionMode: r.executionMode,
        isCriticalPath: Boolean(r.isCriticalPath || ganttMatch.isCriticalPath),
        quantityNote: r.quantityNote,
        ganttTaskId: ganttMatch.ganttTaskId,
        ganttCode: ganttMatch.ganttCode || r.ganttCode,
        ganttMatchStatus: ganttMatch.ganttMatchStatus,
        ganttMatchNote: ganttMatch.ganttMatchNote,
        checklist,
      };
      return task;
    }),
  );

  for (const task of generatedTasks) {
    state.lookahead.push(task);
    ensureAutomationForTask(task, state);
  }

  state.lastMonitorRunAt = new Date().toISOString();
  if (erp.online) state.lastErpSyncAt = erp.fetchedAt;
  writeState(state);

  return NextResponse.json({
    ok: true,
    fileName,
    savedPath,
    tasksCount: state.lookahead.length,
    normalizationNote,
    usedAi,
    state,
    erp,
  });
}
