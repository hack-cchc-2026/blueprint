const { test } = require('node:test');
const assert = require('node:assert/strict');
const { weeklyBalances } = require('../api/dist/planning/weekly-import');
const { supplyFacts, describeSupply } = require('../api/dist/planning/supply-facts');

const snapshot = (stock, ...demand) => {
  const rows = demand.map((requiredQty, i) => ({ requiredQty, materialName: 'WC', unit: 'unidad',
    wbsCode: i ? 'B-S2' : 'SEM-01', plannedStart: '2026-12-21', taskName: 'WC piso 4' }));
  const balances = weeklyBalances(rows, stock == null ? [] : [{ id: 'wc', name: 'WC', sku: 'WC',
    unit: 'unidad', stocks: [{ availableQty: stock }],
    purchaseOrders: [{ poNumber: 'OC-412', remainingQty: 15, supplierName: 'Proveedor' }] }]);
  return supplyFacts(balances, 'p', 2, 'ERP', '2026-12-19T00:00:00Z');
};
test('ERP order balance is independent of the front and allocated stock', () => {
  for (const [stock, need, expected] of [[5,20,15],[5,6,1],[12,20,8],[20,20,0]]) {
    const [f] = snapshot(stock, need);
    assert.equal(f.shortageQty, expected);
    const text = describeSupply(f);
    assert.match(text, /OC-412.*saldo 15.*fecha sin confirmar/);
    assert.match(text, new RegExp('faltante ' + expected + '\\b'));
    assert.doesNotMatch(text, /atrasad|faltante 10/);
  }
  assert.deepEqual(snapshot(5,4,3).map(f => f.shortageQty), [0,2]);
});
test('no SKU is not zero stock', () => {
  const [fact] = snapshot(null, 20);
  assert.equal(fact.availableQty, null);
  assert.equal(fact.shortageQty, null);
  assert.match(describeSupply(fact), /sin identificar/);
});
