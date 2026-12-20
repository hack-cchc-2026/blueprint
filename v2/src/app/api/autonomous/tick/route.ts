import { NextResponse } from 'next/server';
import { triggerAgnosticRecovery } from '@/lib/recovery';
import { readState, writeState } from '@/lib/store';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    forceOverdue?: boolean;
  };

  const state = readState();
  const now = new Date();
  let escalationsSent = 0;
  const escalatedDetails: string[] = [];

  for (const flow of state.automations) {
    if (flow.status === 'resolved' || flow.status === 'draft') continue;
    const task = state.lookahead.find((t) => t.id === flow.taskId);
    if (!task) continue;

    const overdueSteps = flow.steps.filter((s) => {
      if (s.status !== 'waiting_reply' || !s.lastSentAt) return false;
      if (s.channel === 'ESCALATE') return false;
      if (body.forceOverdue) return true;
      const elapsedMs = now.getTime() - new Date(s.lastSentAt).getTime();
      return elapsedMs >= (s.waitHours || 2) * 3600 * 1000;
    });

    if (overdueSteps.length === 0) continue;

    // Trigger agnostic recovery (alternate contact -> retry alternate channel -> escalate to chief)
    const firstOverdue = overdueSteps[0];
    const targetIds = new Set(firstOverdue.targetChecklistItemIds);
    const blockedItems = task.checklist.filter(
      (c) => (targetIds.size === 0 || targetIds.has(c.id)) && c.status !== 'ok',
    );

    const outcome = await triggerAgnosticRecovery({
      state,
      flow,
      task,
      failedStep: firstOverdue,
      failureReason: `Sin respuesta tras ${firstOverdue.waitHours}h (${overdueSteps.map((s) => s.contactName).join(', ')})`,
      blockedItems: blockedItems.length > 0 ? blockedItems : task.checklist.filter((c) => c.status !== 'ok'),
      autoDispatch: true,
    });

    if (outcome.action !== 'none') {
      escalationsSent++;
      escalatedDetails.push(`${flow.taskTitle}: ${outcome.detail}`);
    }
  }

  if (escalationsSent > 0) {
    writeState(state);
  }

  return NextResponse.json({
    ok: true,
    escalationsSent,
    escalatedDetails,
    state,
  });
}
