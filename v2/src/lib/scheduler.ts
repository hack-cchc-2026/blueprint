import { runContinuousMonitor } from './agent';
import { fetchErpSnapshot } from './erp';
import { logger } from './logger';
import { triggerAgnosticRecovery } from './recovery';
import { readState, writeState } from './store';
import type { BusinessHoursConfig } from './types';

export interface SchedulerStatus {
  running: boolean;
  intervalSec: number;
  lastTickAt: string | null;
  ticksExecuted: number;
  withinBusinessHours: boolean;
  businessHours: BusinessHoursConfig;
}

declare global {
  // eslint-disable-next-line no-var
  var __dextrabaScheduler:
    | {
        timer: ReturnType<typeof setInterval> | null;
        lastTickAt: string | null;
        ticksExecuted: number;
      }
    | undefined;
}

export function isWithinBusinessHours(cfg?: BusinessHoursConfig): boolean {
  if (!cfg || !cfg.enabled) return true;
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: cfg.timezone || 'America/Santiago',
      weekday: 'short',
      hour: 'numeric',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || '12');

    if (weekday === 'Sat' || weekday === 'Sun') return false;
    return hour >= cfg.startHour && hour < cfg.endHour;
  } catch {
    return true;
  }
}

export async function runServerSchedulerTick(): Promise<void> {
  const rt = globalThis.__dextrabaScheduler;
  if (rt) {
    rt.lastTickAt = new Date().toISOString();
    rt.ticksExecuted += 1;
  }

  try {
    const state = readState();
    const erp = await fetchErpSnapshot(state.project.businessCenterId);
    runContinuousMonitor(state, erp);

    // Respect business hours before triggering autonomous outbound recovery/escalation
    const allowedNow = isWithinBusinessHours(state.businessHours);
    if (allowedNow) {
      const now = new Date();
      for (const flow of state.automations) {
        if (flow.status === 'resolved' || flow.status === 'draft') continue;
        const task = state.lookahead.find((t) => t.id === flow.taskId);
        if (!task) continue;

        const overdue = flow.steps.find((s) => {
          if (s.status !== 'waiting_reply' || !s.lastSentAt || s.channel === 'ESCALATE') {
            return false;
          }
          const elapsedMs = now.getTime() - new Date(s.lastSentAt).getTime();
          return elapsedMs >= (s.waitHours || 2) * 3600 * 1000;
        });

        if (overdue) {
          const blockedItems = task.checklist.filter((c) => c.status !== 'ok');
          await triggerAgnosticRecovery({
            state,
            flow,
            task,
            failedStep: overdue,
            failureReason: `Sin respuesta tras ${overdue.waitHours}h (scheduler servidor)`,
            blockedItems,
            autoDispatch: true,
          });
        }
      }
    }

    writeState(state);
  } catch (err) {
    logger.error('scheduler.tick.failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function startServerScheduler(intervalSec = 60): void {
  if (!globalThis.__dextrabaScheduler) {
    globalThis.__dextrabaScheduler = {
      timer: null,
      lastTickAt: null,
      ticksExecuted: 0,
    };
  }
  if (globalThis.__dextrabaScheduler.timer) return;

  globalThis.__dextrabaScheduler.timer = setInterval(() => {
    void runServerSchedulerTick();
  }, intervalSec * 1000);

  logger.info('scheduler.started', { intervalSec });
}

export function getSchedulerStatus(): SchedulerStatus {
  const state = readState();
  const bh: BusinessHoursConfig = state.businessHours || {
    enabled: false,
    startHour: 8,
    endHour: 19,
    timezone: 'America/Santiago',
  };
  return {
    running: Boolean(globalThis.__dextrabaScheduler?.timer),
    intervalSec: 60,
    lastTickAt: globalThis.__dextrabaScheduler?.lastTickAt || null,
    ticksExecuted: globalThis.__dextrabaScheduler?.ticksExecuted || 0,
    withinBusinessHours: isWithinBusinessHours(bh),
    businessHours: bh,
  };
}
