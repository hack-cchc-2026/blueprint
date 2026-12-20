import { NextResponse } from 'next/server';
import { readState, writeState } from '@/lib/store';
import type { ChecklistCategory } from '@/lib/types';

function extractTaskKeyword(taskTitle: string): string {
  const lower = taskTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const known = ['ceramica', 'wc', 'vanitorio', 'griferia', 'pintura', 'tabiqueria', 'puertas'];
  const hit = known.find((k) => lower.includes(k));
  if (hit) return hit;
  const words = lower.split(/\s+/).filter((w) => w.length >= 4 && w !== 'instalacion' && w !== 'piso');
  return words[0] || lower.slice(0, 15);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    taskId: string;
    label: string;
    category: ChecklistCategory;
    learnForFuture?: boolean;
  };

  const label = String(body.label || '').trim();
  if (!body.taskId || !label) {
    return NextResponse.json({ error: 'Falta taskId o descripción de restricción' }, { status: 400 });
  }

  const state = readState();
  const task = state.lookahead.find((t) => t.id === body.taskId);
  if (!task) {
    return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 });
  }

  const now = new Date().toISOString();
  const category: ChecklistCategory = body.category || 'arquitectura';

  task.checklist.push({
    id: `chk-custom-${Date.now()}`,
    label,
    category,
    status: 'no_source',
    source: body.learnForFuture ? 'aprendizaje_ia' : 'sin_fuente',
    learnedFromUser: Boolean(body.learnForFuture),
    detail: body.learnForFuture
      ? 'Agregada por el equipo y aprendida por la IA para futuras planificaciones similares.'
      : 'Agregada manualmente como restricción a liberar antes del viernes.',
    checkedAt: now,
  });

  let learnedKeyword: string | null = null;
  if (body.learnForFuture !== false) {
    learnedKeyword = extractTaskKeyword(task.title);
    const exists = state.learnedTemplates.some(
      (t) =>
        t.taskKeyword === learnedKeyword &&
        t.label.toLowerCase() === label.toLowerCase(),
    );
    if (!exists) {
      state.learnedTemplates.unshift({
        id: `tpl-${Date.now()}`,
        taskKeyword: learnedKeyword,
        label,
        category,
        createdAt: now,
      });
    }
  }

  writeState(state);
  return NextResponse.json({
    ok: true,
    learnedKeyword,
    state,
  });
}
