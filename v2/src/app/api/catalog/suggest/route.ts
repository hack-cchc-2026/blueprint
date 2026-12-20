import { NextResponse } from 'next/server';
import { ensureAutomationForTask } from '@/lib/agent';
import { ensureRestrictionCatalog, suggestTaskRestrictionsWithAI } from '@/lib/catalog';
import { recordAudit } from '@/lib/db';
import { fetchErpSnapshot } from '@/lib/erp';
import { readState, writeState } from '@/lib/store';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    taskId?: string;
    saveToCatalog?: boolean;
  };

  if (!body.taskId) {
    return NextResponse.json({ error: 'Falta taskId.' }, { status: 400 });
  }

  const state = readState();
  const task = state.lookahead.find((t) => t.id === body.taskId);
  if (!task) {
    return NextResponse.json({ error: 'Tarea no encontrada.' }, { status: 404 });
  }

  const erp = await fetchErpSnapshot();
  const res = await suggestTaskRestrictionsWithAI({
    taskTitle: task.title,
    zone: task.zone,
    plannedDate: task.plannedDate,
    existingLabels: task.checklist.map((c) => c.label),
    erp,
  });

  const now = new Date().toISOString();
  const catalog = ensureRestrictionCatalog(state);
  const addedLabels: string[] = [];

  for (const [idx, sugg] of res.items.entries()) {
    const targetContact =
      state.contacts.find((c) => c.category === sugg.automation.targetCategory) ||
      state.contacts[0];

    task.checklist.push({
      id: `chk-ai-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      label: sugg.label,
      category: sugg.category,
      status: 'no_source',
      source: 'aprendizaje_ia',
      skuOrRef: sugg.skuOrRef,
      detail: `Recomendación IA · Automatización (${sugg.automation.channel} → ${targetContact?.name || 'Responsable'}).`,
      checkedAt: now,
      responsibleContactId: targetContact?.id,
      aiRecommended: true,
      automationBlueprint: sugg.automation,
    });
    addedLabels.push(sugg.label);

    if (body.saveToCatalog) {
      const kw = task.title
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4)
        .slice(0, 3);
      catalog.push({
        id: `cat-ai-${Date.now()}-${idx}`,
        label: sugg.label,
        category: sugg.category,
        scope: 'specialty',
        taskKeywords: kw.length > 0 ? kw : [task.title.toLowerCase()],
        checkType: sugg.checkType,
        automation: sugg.automation,
        source: 'ai',
        active: true,
      });
    }
  }

  // Refresh draft automation if it hasn't been launched yet so it includes the new AI items!
  const existingAutoIdx = state.automations.findIndex(
    (a) => a.taskId === task.id && a.status === 'draft',
  );
  if (existingAutoIdx >= 0) {
    state.automations.splice(existingAutoIdx, 1);
  }
  ensureAutomationForTask(task, state);

  writeState(state);
  await recordAudit(
    'ai',
    'catalog.suggest',
    `${task.title}: +${addedLabels.length} restricciones IA (${res.usedAi ? 'OpenAI' : 'fallback'})`,
  );

  return NextResponse.json({
    ok: true,
    usedAi: res.usedAi,
    addedCount: addedLabels.length,
    addedLabels,
    state,
  });
}
