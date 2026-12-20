import { Prisma, type PlanningConstraint, type ResourceItem } from '@destraba/database';
import { normalized } from '../common/normalized';
import { blocksTarget, lockHse, projectHseBlocks } from '../governance/hse-gates';
import type { WeeklyPlanRow } from './weekly-import';

type Scope = { tenantId: string; projectId: string };
type Demand = PlanningConstraint & { tasks: { id: string }[] };

export function demandKey(row: WeeklyPlanRow, connected: boolean, matchedSku?: string) {
  // Quantity, slip and Gantt mapping can be corrected without losing the case.
  return JSON.stringify([connected, row.wbsCode, normalized(matchedSku || row.sku || row.materialName || ''),
    row.plannedStart, row.front || '', row.shift || '']);
}

export async function receiveDemand(tx: Prisma.TransactionClient, scope: Scope, demand: Demand,
  availableQty: number, requiredQty: number, source: string, safetyHold: boolean) {
  const shortageQty = Prisma.Decimal.max(0, new Prisma.Decimal(requiredQty).minus(availableQty)).toNumber();
  const covered = shortageQty === 0;
  const tracked = demand.tasks.length > 0;
  await tx.planningConstraint.update({
    where: { ...scope, id: demand.id },
    data: {
      requiredQty, availableQty, shortageQty,
      supplyState: covered ? 'RECEIVED' : tracked ? 'PARTIAL' : 'PENDING',
      cause: covered ? 'Demanda cubierta por existencias de bodega.'
        : 'Faltan ' + shortageQty + ' ' + demand.unit + ' de ' + demand.materialName + '.',
      erpSummary: source,
      ...(covered && {
        status: tracked ? 'CONFIRMED' : safetyHold ? 'OPEN' : 'RESOLVED', slipDays: 0,
        slipBeforeReceipt: demand.slipBeforeReceipt ?? demand.slipDays,
      }),
    },
  });
  return { constraintId: demand.id, sourceRef: demand.sourceRef, shortageQty };
}

// Receiving stock and authorizing work are separate facts. Close a covered
// demand with no follow-up task only when its last linked incident is signed.
export async function closeCoveredDemands(tx: Prisma.TransactionClient, scope: Scope,
  blocks: Awaited<ReturnType<typeof projectHseBlocks>>, folio: string) {
  const cleared = blocks.find(b => b.folio === folio);
  if (!cleared?.wbsCode || blocks.some(b => b.folio !== folio && b.wbsCode === cleared.wbsCode)) return [];
  const rows = await tx.planningConstraint.updateManyAndReturn({
    where: { ...scope, wbsCode: cleared.wbsCode, supplyState: 'RECEIVED', status: 'OPEN', tasks: { none: {} } },
    data: { status: 'RESOLVED' },
    select: { id: true },
  });
  return rows.map(row => row.id);
}

// The existing stock was already allocated at upload. Allocate only this receipt,
// once, in the same order as the weekly plan. Never add it to an ERP snapshot.
export async function allocateReceipt(tx: Prisma.TransactionClient, scope: Scope, resource: ResourceItem,
  quantity: number, poNumber?: string, guide?: string) {
  const demands = await tx.planningConstraint.findMany({
    where: { ...scope, status: { in: ['OPEN', 'CONFIRMED'] }, erpSku: null, unit: resource.unit,
      shortageQty: { gt: 0 }, supplyState: { not: null } },
    include: { tasks: { select: { id: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const matches = demands.filter(d => d.supplySku
    ? normalized(d.supplySku) === normalized(resource.sku)
    : [normalized(resource.sku), normalized(resource.name)].includes(normalized(d.materialName || '')));
  if (!matches.length) return [];
  await lockHse(tx, scope.projectId);
  const blocks = await projectHseBlocks(tx, scope);
  const date = (d: Demand) => d.supplyKey ? String(JSON.parse(d.supplyKey)[3]) : '';
  matches.sort((a,b) => date(a).localeCompare(date(b)));
  let remaining = new Prisma.Decimal(quantity);
  const applied = [];
  for (const d of matches) {
    if (!d.requiredQty || !d.shortageQty || remaining.lte(0)) continue;
    const delta = Prisma.Decimal.min(remaining, d.shortageQty);
    const available = new Prisma.Decimal(d.availableQty ?? 0).plus(delta).toNumber();
    const source = ['Recepción en bodega', poNumber, guide].filter(Boolean).join(' · ');
    const safetyHold = blocks.some(b => blocksTarget(b, { constraintId: d.id, wbsCode: d.wbsCode }));
    applied.push({ ...await receiveDemand(tx, scope, d, available, d.requiredQty, source, safetyHold), quantity: delta.toNumber() });
    remaining = remaining.minus(delta);
  }
  return applied;
}
