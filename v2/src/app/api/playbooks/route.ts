import { NextResponse } from 'next/server';
import { recordAudit } from '@/lib/db';
import { ensurePlaybooks } from '@/lib/playbooks';
import { readState, writeState } from '@/lib/store';
import type { TaskPlaybook } from '@/lib/types';

export async function GET() {
  const state = readState();
  const playbooks = ensurePlaybooks(state);
  return NextResponse.json({ playbooks });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Partial<TaskPlaybook>;
  const name = String(body.name || '').trim();
  if (!name) {
    return NextResponse.json({ error: 'El nombre de la partida es obligatorio.' }, { status: 400 });
  }

  const state = readState();
  const playbooks = ensurePlaybooks(state);
  const now = new Date().toISOString();

  const playbook: TaskPlaybook = {
    id: body.id || `pb-user-${Date.now()}`,
    name,
    description: String(body.description || '').trim() || `Receta de requisitos y automatización para ${name}.`,
    isUniversalBase: Boolean(body.isUniversalBase),
    keywords: Array.isArray(body.keywords) ? body.keywords.filter(Boolean) : [],
    requirements: Array.isArray(body.requirements) ? body.requirements : [],
    automationSteps: Array.isArray(body.automationSteps)
      ? body.automationSteps.map((s, idx) => ({ ...s, order: idx + 1 }))
      : [],
    source: body.source || 'user',
    active: body.active !== false,
    updatedAt: now,
  };

  playbooks.unshift(playbook);
  writeState(state);
  await recordAudit('user', 'playbooks.create', playbook.name);
  return NextResponse.json({ ok: true, playbook, state });
}

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Partial<TaskPlaybook> & { id?: string };
  if (!body.id) {
    return NextResponse.json({ error: 'Falta id de partida.' }, { status: 400 });
  }

  const state = readState();
  const playbooks = ensurePlaybooks(state);
  const pb = playbooks.find((p) => p.id === body.id);
  if (!pb) {
    return NextResponse.json({ error: 'Partida no encontrada en el catálogo.' }, { status: 404 });
  }

  if (body.name !== undefined && body.name.trim()) pb.name = body.name.trim();
  if (body.description !== undefined) pb.description = body.description.trim();
  if (Array.isArray(body.keywords)) pb.keywords = body.keywords.map((k) => k.trim()).filter(Boolean);
  if (Array.isArray(body.requirements)) pb.requirements = body.requirements;
  if (Array.isArray(body.automationSteps)) {
    pb.automationSteps = body.automationSteps.map((s, idx) => ({ ...s, order: idx + 1 }));
  }
  if (typeof body.active === 'boolean') pb.active = body.active;
  pb.updatedAt = new Date().toISOString();

  writeState(state);
  await recordAudit('user', 'playbooks.update', pb.name);
  return NextResponse.json({ ok: true, playbook: pb, state });
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Falta id de partida.' }, { status: 400 });
  }

  const state = readState();
  const playbooks = ensurePlaybooks(state);
  const target = playbooks.find((p) => p.id === id);
  if (target?.isUniversalBase) {
    return NextResponse.json(
      { error: 'La plantilla Base Universal no se puede eliminar (puedes editarla).' },
      { status: 400 },
    );
  }

  state.playbooks = playbooks.filter((p) => p.id !== id);
  writeState(state);
  await recordAudit('user', 'playbooks.delete', id);
  return NextResponse.json({ ok: true, state });
}
