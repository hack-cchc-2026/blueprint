import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { parseGanttWorkbookNormalized, saveUploadedExcel } from '@/lib/excel';
import { readState, writeState } from '@/lib/store';

export async function POST(req: Request) {
  const contentType = req.headers.get('content-type') || '';
  let buffer: Buffer;
  let fileName = '01-carta-gantt-cordillera.xlsx';

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Adjunta un archivo Excel (.xlsx) o CSV.' }, { status: 400 });
    }
    fileName = file.name || fileName;
    buffer = Buffer.from(await file.arrayBuffer());
  } else {
    const samplePath = path.join(process.cwd(), 'ejemplos', '01-carta-gantt-cordillera.xlsx');
    if (!fs.existsSync(samplePath)) {
      return NextResponse.json({ error: 'Excel de ejemplo no encontrado' }, { status: 404 });
    }
    buffer = fs.readFileSync(samplePath);
  }

  const { tasks, normalizationNote, usedAi } = await parseGanttWorkbookNormalized(buffer);
  if (tasks.length === 0) {
    return NextResponse.json(
      { error: 'No se encontraron partidas válidas en el Excel de Carta Gantt.' },
      { status: 400 },
    );
  }

  const savedPath = saveUploadedExcel(buffer, fileName, 'gantt');
  const state = readState();
  state.gantt = tasks;
  writeState(state);

  return NextResponse.json({
    ok: true,
    fileName,
    savedPath,
    ganttCount: tasks.length,
    normalizationNote,
    usedAi,
    gantt: tasks,
    state,
  });
}
