import { weeklyBalances, type WeeklyPlanRow } from '../../planning/weekly-import';
import type { ErpBatch, ErpProjectRef, ErpProvider } from './provider';

export async function previewSupply(provider: ErpProvider, ref: ErpProjectRef, rows: WeeklyPlanRow[] | null) {
  const batch = await provider.pull(ref);
  return { items: batch.items, orders: batch.orders, units: batch.units, ...compareWeeklyPlan(rows, batch) };
}

export function evaluateErpPlan(rows: WeeklyPlanRow[], batch: ErpBatch) {
  const resources = batch.items.map(item => ({
    ...item, id: item.sku, stocks: [{ availableQty: item.availableQty }],
    purchaseOrders: batch.orders.filter(order => order.sku === item.sku && order.remainingQty > 0),
  }));
  // Never guess an external SKU from a partial material name.
  const balances = weeklyBalances(rows, resources, 'exact');
  return {
    balances,
    shortages: balances.filter(entry => entry.matchedSku && entry.shortageQty > 0),
    covered: balances.filter(entry => entry.matchedSku && entry.shortageQty === 0),
    unmatched: balances.filter(entry => !entry.matchedSku)
      .map(({ row, materialName }) => ({ wbsCode: row.wbsCode, materialName })),
  };
}

export function compareWeeklyPlan(rows: WeeklyPlanRow[] | null, batch: ErpBatch) {
  if (!rows) return { shortages: null, unmatched: null };
  const { shortages, unmatched } = evaluateErpPlan(rows, batch);
  return {
    shortages: shortages.map(({ row, materialName, requiredQty, availableQty, shortageQty, unit, openPo }) => ({
      wbsCode: row.wbsCode, materialName, requiredQty, availableQty, shortageQty, unit, poNumber: openPo?.poNumber ?? null,
    })),
    unmatched,
  };
}
