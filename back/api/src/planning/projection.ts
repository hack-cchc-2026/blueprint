import { schedule, simulate, type PlanInput } from '@destraba/shared';
import type { SavedPlan } from '@destraba/shared/dist/planning/publication';
import type { PlanningConstraint, PlanningDecision } from '@destraba/database';

export const toPlan = (projectId: string, version: SavedPlan): PlanInput => ({
  projectId, version: version.version, startDate: version.startDate, calendar: version.calendar,
  tasks: version.tasks.map(({ name, ...task }) => task),
});

export function addDays(isoDate: string, delta: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function projectScenario(
  projectId: string, baseline: SavedPlan, current: SavedPlan,
  constraints: (Pick<PlanningConstraint, 'id' | 'status' | 'wbsCode' | 'slipDays' | 'planVersion'> & {
    slipKnown?: boolean; supplyState?: string | null; isHardGate?: boolean;
  })[],
  decisions: Pick<PlanningDecision, 'id' | 'status' | 'costClp'>[],
  intervention?: { constraintId: string; costClp: string; recoverDays: number },
  citedPlans: SavedPlan[] = [],
) {
  const ufRate = current.ufRate && { ...current.ufRate, date: current.valuationDate };
  const basePlan = toPlan(projectId, baseline);
  const currentPlan = toPlan(projectId, current);
  const plans = new Map([...citedPlans, baseline, current].map(p => [p.version, p]));
  const starts = new Map<number, Map<string, string>>();
  function startsFor(version: number) {
    const cached = starts.get(version);
    if (cached) return cached;
    const plan = plans.get(version);
    if (!plan) throw new RangeError('Falta la versión citada por una restricción.');
    const tasks = schedule(toPlan(projectId, plan)).tasks;
    const dates = new Map(tasks.map(t => [t.wbs, t.earlyStart]));
    starts.set(version, dates);
    return dates;
  }

  const activeConstraints = constraints
    .filter((c) => (c.status === 'OPEN' || c.status === 'CONFIRMED') &&
      c.supplyState !== 'RECEIVED' && c.supplyState !== 'VERIFIED')
    .map((c) => {
      // Reports before the first publication use the baseline once available.
      const planVersion = c.planVersion ?? baseline.version;
      const baseStart = c.slipKnown === false ? undefined : startsFor(planVersion).get(c.wbsCode);
      const targetWbs = baseStart && startsFor(current.version).has(c.wbsCode) ? c.wbsCode : null;
      const slip = Math.max(0, c.slipDays);
      return {
        id: c.id,
        projectId,
        version: 1,
        planVersion,
        referenceStart: baseStart,
        wbs: targetWbs,
        earliestStart: !baseStart ? null : slip > 0 ? addDays(baseStart, slip) : baseStart,
        state: 'OPEN' as const,
        // The operational HSE lock is enforced independently. Unknown dates
        // stay unmodeled and cannot be simulated, even on a gated task.
        isHardGate: !!c.isHardGate && targetWbs !== null,
      };
    });

  const approvedCosts = decisions
    .filter((d) => d.status === 'APPROVED')
    .map((d) => ({
      decisionId: d.id,
      version: 1,
      costClp: d.costClp,
    }));

  return simulate({
    baseline: basePlan,
    current: currentPlan,
    constraints: activeConstraints,
    approvedCosts,
    siteFixedDailyClp: current.siteFixedDailyClp,
    costVersion: current.version,
    valuationDate: current.valuationDate,
    ufRate,
    ...(intervention ? { intervention } : {}),
  });
}
