import { NextResponse } from 'next/server';
import { analyzeContactReplyWithAI } from '@/lib/ai-reply';
import { triggerAgnosticRecovery } from '@/lib/recovery';
import { readState, writeState } from '@/lib/store';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as {
    stepId: string;
    replyText: string;
    resolvesBlocker?: boolean;
  };

  const state = readState();
  const flow = state.automations.find((a) => a.id === id);
  if (!flow) {
    return NextResponse.json({ error: 'Automatización no encontrada' }, { status: 404 });
  }

  const step = flow.steps.find((s) => s.id === body.stepId);
  if (!step) {
    return NextResponse.json({ error: 'Paso no encontrado' }, { status: 404 });
  }

  const now = new Date().toISOString();
  const replyText = String(body.replyText || '').trim() || 'Confirmado, todo disponible en obra.';
  const task = state.lookahead.find((t) => t.id === flow.taskId);
  const targetIdSet = new Set(step.targetChecklistItemIds);
  const linkedItems = task
    ? task.checklist.filter((c) => targetIdSet.size === 0 || targetIdSet.has(c.id))
    : [];

  const analysis = await analyzeContactReplyWithAI({
    contactName: step.contactName,
    contactRole: step.contactRole,
    projectName: state.project.name,
    taskTitle: flow.taskTitle,
    taskZone: task?.zone || 'Baño Piso 4',
    quantityNote: task?.quantityNote,
    plannedDate: task?.plannedDate || '2026-12-21',
    originalPrompt: step.message,
    replyText,
    linkedItems,
  });

  step.replyText = replyText;
  step.replyAt = now;
  if (analysis.intent === 'confirmed' || analysis.intent === 'blocked') {
    step.status = 'answered';
  }

  flow.logs.unshift({
    timestamp: now,
    text: `[IA · ${analysis.intent.toUpperCase()}] ${analysis.summaryNote}`,
    tone:
      analysis.intent === 'confirmed'
        ? 'success'
        : analysis.intent === 'partial'
          ? 'info'
          : 'warn',
  });

  let recovery = null;
  if (task && flow.autoUpdateChecklist) {
    const libSet = new Set(analysis.liberatedItemIds);
    const blkSet = new Set(analysis.blockedItemIds);
    for (const item of task.checklist) {
      if (libSet.has(item.id)) {
        item.status = 'ok';
        item.source = 'confirmacion_humana';
        item.detail = `Liberada (análisis IA · ${step.contactName}): "${replyText}"`;
        item.checkedAt = now;
      } else if (blkSet.has(item.id)) {
        item.status = 'blocker';
        item.detail = `Restricción activa (análisis IA · ${step.contactName}): "${replyText}"`;
        item.checkedAt = now;
      }
    }

    if (task.checklist.every((c) => c.status === 'ok')) {
      flow.status = 'resolved';
      flow.logs.unshift({
        timestamp: now,
        text: `Todas las restricciones liberadas para "${task.title}". Automatización cerrada.`,
        tone: 'success',
      });
    } else if (analysis.intent === 'blocked') {
      const blockedItems = task.checklist.filter((c) =>
        analysis.blockedItemIds.length > 0
          ? analysis.blockedItemIds.includes(c.id)
          : c.status !== 'ok',
      );
      recovery = await triggerAgnosticRecovery({
        state,
        flow,
        task,
        failedStep: step,
        failureReason: `${step.contactName} reportó impedimento: "${replyText}"`,
        blockedItems,
        autoDispatch: true,
      });
    }
  }

  flow.updatedAt = now;
  writeState(state);
  return NextResponse.json({ ok: true, analysis, recovery, flow, state });
}
