import { snapshot, type Prisma } from '@destraba/database';
import { ZodError } from 'zod';
import { withHseGates } from '../governance/hse-gates';
import { projectScenario } from './projection';

// Rules and assistant must read the same publications (including intermediate
// revisions cited by a constraint), approvals and active locks as planning.
export const projectionInclude = {
  planVersions: {
    where: { kind: { in: ['BASE', 'REVISION'] } },
    orderBy: { versionNumber: 'asc' },
    include: { tasks: { orderBy: { wbsCode: 'asc' } } },
  },
  planningConstraints: { orderBy: { createdAt: 'desc' } },
  planningDecisions: { orderBy: { createdAt: 'desc' } },
  hseAlerts: {
    where: { status: { not: 'RESOLVED' } },
    select: { constraintId: true, lookaheadConstraintId: true, status: true, folio: true },
  },
  lookaheadState: { select: { payload: true, version: true } },
} satisfies Prisma.ProjectInclude;

export function siteProjection(project: Prisma.ProjectGetPayload<{ include: typeof projectionInclude }>) {
  const open = withHseGates(project.planningConstraints, project.hseAlerts, project.lookaheadState?.payload)
    .filter(c => c.status === 'OPEN' || c.status === 'CONFIRMED');
  const published = project.planVersions.map(snapshot);
  const base = published[0];
  const latest = published.at(-1);
  let scenario: ReturnType<typeof projectScenario> | null = null;
  if (base && latest) {
    try {
      scenario = projectScenario(project.id, base, latest, open, project.planningDecisions,
        undefined, published.filter(v => v !== null));
    } catch (error) {
      // An invalid imported plan must not produce fallback amounts or make
      // unrelated stock and purchase order inquiries unavailable.
      if (!(error instanceof RangeError || error instanceof ZodError)) throw error;
    }
  }
  const impacts = new Map(scenario?.constraintImpacts.map(row => [row.constraintId, row]));
  return { latest, open, scenario, impacts };
}

type Projection = ReturnType<typeof siteProjection>;

export function impactDetail(projection: Projection, constraint: Projection['open'][number]) {
  const impact = projection.impacts.get(constraint.id);
  const gate = constraint.isHardGate ? ' · Bloqueo HSE' : '';
  if (constraint.supplyState === 'RECEIVED') return 'Recibido · Pendiente de verificación' + gate;
  if (impact?.amountClp == null) return 'Impacto CPM pendiente de cálculo' + gate;
  return [
    'CPM v' + projection.latest!.version,
    impact.isCriticalPath ? 'Ruta crítica' : 'Con holgura',
    'Impacto marginal de ' + impact.delayDays + (impact.delayDays === 1 ? ' día' : ' días') +
      ' · $' + BigInt(impact.amountClp).toLocaleString('es-CL') + ' CLP',
  ].join(' · ') + gate;
}
