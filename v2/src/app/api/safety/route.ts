import { NextResponse } from 'next/server';
import { fetchErpSnapshot } from '@/lib/erp';
import { runContinuousMonitor } from '@/lib/agent';
import { readState, writeState } from '@/lib/store';

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    id: string;
    contractOk?: boolean;
    odiOk?: boolean;
    eppOk?: boolean;
    esmerilInductionOk?: boolean;
    medicalExamExpiry?: string;
  };

  const state = readState();
  const record = state.safetyRecords.find((r) => r.id === body.id);
  if (!record) {
    return NextResponse.json({ error: 'Ficha de seguridad no encontrada' }, { status: 404 });
  }

  if (typeof body.contractOk === 'boolean') record.contractOk = body.contractOk;
  if (typeof body.odiOk === 'boolean') record.odiOk = body.odiOk;
  if (typeof body.eppOk === 'boolean') record.eppOk = body.eppOk;
  if (typeof body.esmerilInductionOk === 'boolean') {
    record.esmerilInductionOk = body.esmerilInductionOk;
  }
  if (typeof body.medicalExamExpiry === 'string' && body.medicalExamExpiry) {
    record.medicalExamExpiry = body.medicalExamExpiry;
  }

  const erp = await fetchErpSnapshot(state.project.businessCenterId);
  runContinuousMonitor(state, erp);
  writeState(state);

  return NextResponse.json({ ok: true, state, erp });
}
