import { NextResponse } from 'next/server';
import { readState, writeState } from '@/lib/store';
import type { ExecutionMode } from '@/lib/types';

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    taskId: string;
    executionMode?: ExecutionMode;
    isCriticalPath?: boolean;
  };

  const state = readState();
  const task = state.lookahead.find((t) => t.id === body.taskId);
  if (!task) {
    return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 });
  }

  if (body.executionMode === 'casa' || body.executionMode === 'subcontrato') {
    task.executionMode = body.executionMode;
  }
  if (typeof body.isCriticalPath === 'boolean') {
    task.isCriticalPath = body.isCriticalPath;
  }

  writeState(state);
  return NextResponse.json({ ok: true, state });
}
