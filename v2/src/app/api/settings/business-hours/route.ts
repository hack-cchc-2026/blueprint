import { NextResponse } from 'next/server';
import { getCurrentSession } from '@/lib/auth';
import { recordAudit } from '@/lib/db';
import { getSchedulerStatus } from '@/lib/scheduler';
import { readState, writeState } from '@/lib/store';

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    enabled?: boolean;
    startHour?: number;
    endHour?: number;
    timezone?: string;
  };

  const state = readState();
  const current = state.businessHours || {
    enabled: false,
    startHour: 8,
    endHour: 19,
    timezone: 'America/Santiago',
  };

  state.businessHours = {
    enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
    startHour:
      typeof body.startHour === 'number'
        ? Math.max(0, Math.min(23, body.startHour))
        : current.startHour,
    endHour:
      typeof body.endHour === 'number'
        ? Math.max(1, Math.min(24, body.endHour))
        : current.endHour,
    timezone: body.timezone || current.timezone,
  };

  writeState(state);
  const session = await getCurrentSession();
  await recordAudit(
    session?.email || 'system',
    'settings.business_hours',
    `Horario laboral: ${state.businessHours.enabled ? 'ACTIVO' : 'DESACTIVADO'} (${state.businessHours.startHour}:00–${state.businessHours.endHour}:00)`,
  );

  return NextResponse.json({
    ok: true,
    scheduler: getSchedulerStatus(),
    state,
  });
}
