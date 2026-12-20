import { NextResponse } from 'next/server';
import { dispatchAutomationStep } from '@/lib/comms';
import { readState, writeState } from '@/lib/store';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as {
    stepId?: string;
    dryRun?: boolean;
    activate?: boolean;
    parallel?: boolean;
  };

  const state = readState();
  const flow = state.automations.find((a) => a.id === id);
  if (!flow) {
    return NextResponse.json({ error: 'Automatización no encontrada' }, { status: 404 });
  }

  const now = new Date().toISOString();
  if (body.activate) {
    flow.status = 'active';
    flow.logs.unshift({
      timestamp: now,
      text: body.parallel
        ? 'Agente autónomo activado: ejecutando canales en paralelo (WhatsApp + Llamada).'
        : 'Automatización confirmada y activada por el usuario.',
      tone: 'success',
    });
  }

  // Decide which steps to run:
  // - If stepId is specified -> run only that step
  // - If parallel is true (or activate without stepId) -> run ALL pending non-escalation steps in parallel!
  let targetSteps = body.stepId
    ? flow.steps.filter((s) => s.id === body.stepId)
    : body.parallel || body.activate
      ? flow.steps.filter((s) => s.status === 'pending' && s.channel !== 'ESCALATE')
      : [flow.steps.find((s) => s.status === 'pending') || flow.steps[0]].filter(Boolean);

  if (targetSteps.length === 0 && !body.stepId) {
    const fallback = flow.steps.find((s) => s.status === 'pending');
    if (fallback) targetSteps = [fallback];
  }

  if (targetSteps.length === 0) {
    writeState(state);
    return NextResponse.json({
      ok: true,
      dispatch: { detail: 'Todos los pasos operativos ya fueron ejecutados.' },
      flow,
      state,
    });
  }

  // Execute all selected steps in parallel!
  const results = await Promise.all(
    targetSteps.map(async (step) => {
      const res = await dispatchAutomationStep(step, {
        dryRun: body.dryRun,
        flowId: flow.id,
      });
      return { step, res };
    }),
  );

  let anyOk = false;
  for (const { step, res } of results) {
    step.lastSentAt = now;
    step.externalRef = res.externalRef;
    step.waDeepLink = res.waDeepLink;
    step.status = res.ok ? 'waiting_reply' : 'failed';
    if (res.ok) anyOk = true;

    flow.logs.unshift({
      timestamp: now,
      text: `[${step.channel}] ${res.detail}`,
      tone: res.ok ? 'success' : 'error',
    });
  }

  if (anyOk) {
    flow.status = 'waiting_reply';
  }
  flow.updatedAt = now;
  writeState(state);

  const summaryDetail =
    results.length > 1
      ? `Ejecutados ${results.length} canales en paralelo: ${results.map((r) => `${r.step.channel} → ${r.step.contactName}`).join(' + ')}.`
      : results[0].res.detail;

  return NextResponse.json({
    ok: anyOk,
    dispatch: {
      ok: anyOk,
      detail: summaryDetail,
      count: results.length,
    },
    flow,
    state,
  });
}
