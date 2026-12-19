import type { weeklyBalances } from './weekly-import';

interface Order {
  poNumber: string;
  supplierName: string;
  remainingQty: number;
  promisedDate?: Date | null;
  dispatchRequested?: boolean;
}

export interface SupplyFact {
  projectId: string;
  version: number;
  plannedStart: string;
  wbs: string;
  task: string;
  owner: string | null;
  material: string;
  sku: string | null;
  unit: string;
  requiredQty: number;
  availableQty: number | null;
  shortageQty: number | null;
  poNumber: string | null;
  remainingQty: number | null;
  supplier: string | null;
  promisedDate: string | null;
  dispatchRequested: boolean | null;
  source: string;
  queriedAt: string;
}

// One allocation per import. A pending purchase order is never usable stock.
export function supplyFacts(balances: ReturnType<typeof weeklyBalances<Order>>,
  projectId: string, version: number, source: string, queriedAt: string): SupplyFact[] {
  return balances.map(({ row, openPo, materialName, matchedSku, unit, requiredQty, availableQty, shortageQty }) => ({
    projectId, version, source, queriedAt, plannedStart: row.plannedStart,
    wbs: row.wbsCode, task: row.taskName, owner: row.owner || null,
    material: materialName, sku: matchedSku || null, unit, requiredQty,
    availableQty: matchedSku ? availableQty : null,
    shortageQty: matchedSku ? shortageQty : null,
    poNumber: openPo?.poNumber ?? null, remainingQty: openPo?.remainingQty ?? null,
    supplier: openPo?.supplierName ?? null, promisedDate: openPo?.promisedDate?.toISOString().slice(0, 10) ?? null,
    dispatchRequested: openPo?.dispatchRequested ?? null,
  }));
}

export function describeSupply(f: SupplyFact) {
  const row = f.wbs + ' · ' + f.task + ' · ' + f.material + ' (' + f.unit + ')';
  if (!f.sku) return row + ' · SKU sin identificar. Existencias y faltante desconocidos.';
  const qty = ' · requiere ' + f.requiredQty + ', disponible ' + f.availableQty + ', faltante ' + f.shortageQty;
  const order = f.poNumber ? f.poNumber + ' · ' + f.supplier + ' · saldo ' + f.remainingQty + ' · ' +
    (f.promisedDate ? 'fecha prometida ' + f.promisedDate : 'fecha sin confirmar') : 'Sin OC abierta identificada';
  return row + qty + '. ' + order + '.';
}
