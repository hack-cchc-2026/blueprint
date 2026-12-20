import { NextResponse } from 'next/server';
import { readState, writeState } from '@/lib/store';
import type { AutomationStep } from '@/lib/types';

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as {
    title?: string;
    triggerDescription?: string;
    autoUpdateChecklist?: boolean;
    steps?: AutomationStep[];
  };

  const state = readState();
  const flow = state.automations.find((a) => a.id === id);
  if (!flow) {
    return NextResponse.json({ error: 'Automatización no encontrada' }, { status: 404 });
  }

  if (typeof body.title === 'string') flow.title = body.title;
  if (typeof body.triggerDescription === 'string') {
    flow.triggerDescription = body.triggerDescription;
  }
  if (typeof body.autoUpdateChecklist === 'boolean') {
    flow.autoUpdateChecklist = body.autoUpdateChecklist;
  }
  if (Array.isArray(body.steps)) {
    flow.steps = body.steps.map((s, idx) => {
      const contact = state.contacts.find((c) => c.id === s.contactId);
      return {
        ...s,
        order: idx + 1,
        contactName: contact?.name || s.contactName,
        contactRole: contact?.role || s.contactRole,
        phone: contact?.phone || s.phone,
      };
    });
  }

  flow.updatedAt = new Date().toISOString();
  flow.logs.unshift({
    timestamp: flow.updatedAt,
    text: 'Flujo de automatización editado por el usuario.',
    tone: 'info',
  });

  writeState(state);
  return NextResponse.json({ ok: true, flow, state });
}
