import { NextResponse } from 'next/server';
import { readState, writeState } from '@/lib/store';

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const state = readState();
  const flow = state.automations.find((a) => a.id === id);
  if (!flow) {
    return NextResponse.json({ error: 'Automatización no encontrada' }, { status: 404 });
  }

  const now = new Date().toISOString();
  flow.status = 'draft';
  for (const step of flow.steps) {
    if (step.status === 'waiting_reply' || step.status === 'sent') {
      step.status = 'pending';
    }
  }
  flow.logs.unshift({
    timestamp: now,
    text: 'Agente detenido manualmente por el usuario. Puedes editar el flujo o volver a lanzarlo.',
    tone: 'warn',
  });
  flow.updatedAt = now;
  writeState(state);

  return NextResponse.json({ ok: true, flow, state });
}
