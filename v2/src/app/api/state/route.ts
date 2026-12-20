import { NextResponse } from 'next/server';
import { fetchErpSnapshot } from '@/lib/erp';
import { getIntegrationStatus } from '@/lib/comms';
import { readState, resetState, writeState } from '@/lib/store';
import { runContinuousMonitor } from '@/lib/agent';

export async function GET() {
  const state = readState();
  const erp = await fetchErpSnapshot(state.project.businessCenterId);
  const integrations = getIntegrationStatus();
  return NextResponse.json({ state, erp, integrations });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === 'reset') {
    const state = resetState();
    const erp = await fetchErpSnapshot(state.project.businessCenterId);
    runContinuousMonitor(state, erp);
    writeState(state);
    return NextResponse.json({
      state,
      erp,
      integrations: getIntegrationStatus(),
    });
  }

  return NextResponse.json({ error: 'Acción no soportada' }, { status: 400 });
}
