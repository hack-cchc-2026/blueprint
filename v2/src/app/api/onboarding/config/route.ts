import { NextResponse } from 'next/server';
import { getIntegrationStatus } from '@/lib/comms';
import { fetchErpSnapshot } from '@/lib/erp';
import { readState, writeState } from '@/lib/store';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    code?: string;
    location?: string;
    businessCenterId?: string;
    warehouseCode?: string;
    description?: string;
  };

  const state = readState();
  if (body.name?.trim()) state.project.name = body.name.trim();
  if (body.code?.trim()) state.project.code = body.code.trim();
  if (body.location?.trim()) state.project.location = body.location.trim();
  if (body.businessCenterId?.trim()) {
    state.project.businessCenterId = body.businessCenterId.trim();
  }
  if (body.warehouseCode?.trim()) {
    state.project.warehouseCode = body.warehouseCode.trim();
  }
  if (typeof body.description === 'string') {
    state.project.description = body.description.trim();
  }

  writeState(state);
  const erp = await fetchErpSnapshot(state.project.businessCenterId);

  return NextResponse.json({
    ok: true,
    state,
    erp,
    integrations: getIntegrationStatus(),
  });
}
