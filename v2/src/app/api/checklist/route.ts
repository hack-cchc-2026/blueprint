import { NextResponse } from 'next/server';
import { readState, writeState } from '@/lib/store';
import type { ChecklistStatus } from '@/lib/types';

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    taskId: string;
    itemId: string;
    status: ChecklistStatus;
    detail?: string;
  };

  const state = readState();
  const task = state.lookahead.find((t) => t.id === body.taskId);
  if (!task) {
    return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 });
  }
  const item = task.checklist.find((c) => c.id === body.itemId);
  if (!item) {
    return NextResponse.json({ error: 'Ítem de checklist no encontrado' }, { status: 404 });
  }

  item.status = body.status;
  item.source = body.status === 'ok' ? 'confirmacion_humana' : item.source;
  if (body.detail) item.detail = body.detail;
  item.checkedAt = new Date().toISOString();

  writeState(state);
  return NextResponse.json({ ok: true, state });
}
