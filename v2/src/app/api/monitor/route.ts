import { NextResponse } from 'next/server';
import { fetchErpSnapshot } from '@/lib/erp';
import { runContinuousMonitor } from '@/lib/agent';
import { readState, writeState } from '@/lib/store';

export async function POST() {
  const state = readState();
  const erp = await fetchErpSnapshot(state.project.businessCenterId);
  const summary = runContinuousMonitor(state, erp);
  writeState(state);

  return NextResponse.json({
    ok: true,
    summary,
    state,
    erp,
  });
}
