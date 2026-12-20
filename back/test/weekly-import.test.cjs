const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { snapshot } = require('@destraba/database');
const { projectScenario } = require('../api/dist/planning/projection');
const { parseWeeklyPlan, weeklyShortages } = require('../api/dist/planning/weekly-import');

test('la identidad de la demanda sigue al SKU resuelto por catálogo, aunque cambien las columnas del archivo', () => {
  const { demandKey } = require('../api/dist/planning/supply-lifecycle');
  const row = { wbsCode: 'SEM-01', materialName: 'WC Cerámico Completo', plannedStart: '2026-12-21' };
  for (const connected of [false, true]) {
    const key = demandKey(row, connected, 'SAN-WC-01');
    assert.equal(key, demandKey({ ...row, sku: 'san-wc-01' }, connected, 'SAN-WC-01'));
    assert.notEqual(key, demandKey(row, connected, 'SAN-WC-02'));
    assert.notEqual(key, demandKey({ ...row, shift: 'B' }, connected, 'SAN-WC-01'));
    assert.notEqual(key, demandKey(row, !connected, 'SAN-WC-01'));
  }
});

const header = 'WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad';
const parse = (...lines) => parseWeeklyPlan(Buffer.from([header, ...lines].join('\n')), 'test.csv');
const resources = [{
  id: 'steel', sku: 'A630', name: 'Fierro estriado', unit: 'kg',
  stocks: [{ availableQty: 100 }], purchaseOrders: [],
}];

test('ERP preview distinguishes unknown items from missing stock and keeps purchase orders out of stock', () => {
  const { compareWeeklyPlan } = require('../api/dist/integrations/erp/preview');
  const rows = parse('A,Losa,2026-12-21,A630,0.12,ton', 'B,Losa,2026-12-22,Fierro estriado extra,1,kg');
  const stock = { sku: 'A630', name: 'Fierro estriado', unit: 'kg', availableQty: 100 };
  const batch = { items: [stock], orders: [
    { sku: 'A630', poNumber: 'OC-001', remainingQty: 0 },
    { sku: 'A630', poNumber: 'OC-002', remainingQty: 30 },
  ] };
  const result = compareWeeklyPlan(rows, batch);
  assert.deepEqual(result.unmatched, [{ wbsCode: 'B', materialName: 'Fierro estriado extra' }]);
  assert.deepEqual(result.shortages, [{ wbsCode: 'A', materialName: 'Fierro estriado', requiredQty: 120,
    availableQty: 100, shortageQty: 20, unit: 'kg', poNumber: 'OC-002' }]);
  assert.equal(stock.availableQty, 100);
  assert.throws(() => compareWeeklyPlan(parse('A,Losa,2026-12-21,A630,1,unidad'), batch), { status: 400 });
  assert.deepEqual(compareWeeklyPlan(null, batch), { shortages: null, unmatched: null });
});

test('ERP balances separate checked demand, unmatched materials and shortages by scheduled date', () => {
  const { evaluateErpPlan } = require('../api/dist/integrations/erp/preview');
  const rows = parse('B,Losa,2026-12-22,Fierro estriado,0.08,ton', 'A,Muro,2026-12-21,A630,60,kg',
    'X,Muro,2026-12-21,Fierro,5,kg', 'Y,Terminado,2026-12-20,A630,200,kg');
  rows[3].status = 'completed';
  const result = evaluateErpPlan(rows, {
    items: [{ sku: 'A630', name: 'Fierro estriado', unit: 'kg', availableQty: 100 }], orders: [],
  });
  assert.deepEqual(result.covered.map(e => e.row.wbsCode), ['A']);
  assert.deepEqual(result.unmatched, [{ wbsCode: 'X', materialName: 'Fierro' }]);
  assert.deepEqual(result.shortages.map(e => [e.row.wbsCode, e.availableQty, e.shortageQty, e.openPo]),
    [['B', 40, 40, undefined]]);
});

test('ERP stock is matched by explicit SKU even when the sheet has a separate material label', () => {
  const { evaluateErpPlan } = require('../api/dist/integrations/erp/preview');
  const rows = parseWeeklyPlan(Buffer.from([
    'WBS,Partida,SKU,Material,Cantidad,Unidad',
    'A,Muro,A630,Acero,10,kg',
    'B,Muro,OTHER,Fierro estriado,10,kg',
  ].join('\n')), 'plan.csv');
  const result = evaluateErpPlan(rows, {
    items: [{ sku: 'A630', name: 'Fierro estriado', unit: 'kg', availableQty: 6 }], orders: [],
  });
  assert.deepEqual(result.shortages.map(e => [e.row.wbsCode, e.shortageQty]), [['A', 4]]);
  assert.deepEqual(result.unmatched.map(e => e.wbsCode), ['B']);
});

test('bundled CSV and Excel imports preserve identifiers, dates and UTF-8 with and without BOM', () => {
  const load = name => parseWeeklyPlan(readFileSync(join(__dirname, '../../datasets', name)), name);
  const csv = load('planificacion-semanal-cordillera.csv');
  assert.deepEqual(csv, load('planificacion-semanal-cordillera.xlsx'));
  assert.equal(csv.length, 3);
  assert.equal(csv[0].plannedStart, '2026-12-21');
  assert.equal(csv[0].materialName, 'WC Cerámico Completo');
  const lastPlanner = load('processed/obra_demo_chile_plan_semanal.csv');
  assert.equal(lastPlanner.length, 14);
  assert.match(lastPlanner[1].taskName, /eléctricas/);
  assert.equal(lastPlanner.at(-1).plannedStart, '');
  const shortages = weeklyShortages(lastPlanner, resources);
  assert.deepEqual(shortages.map(s => [s.row.ganttRef, s.requiredQty, s.shortageQty]), [['G-04', 4200, 4100]]);
  assert.equal(parse('001,Prueba,2028-02-29,A630,1,kg')[0].wbsCode, '001');
});

test('a malformed later row invalidates the whole plan', () => {
  const first = 'A,Losa,2026-10-02,A630,50,kg';
  for (const row of [first, ' A ,Otra,2026-11-01,A630,1,kg', 'B,,2026-01-01,A630,1,kg',
    'B,Losa,2026-13-45,A630,1,kg', 'B,Losa,2026-02-29,A630,1,kg', 'B,Losa,2026-02-14,A630,-1,kg']) {
    assert.throws(() => parse(first, row), { status: 400 });
  }
  assert.throws(() => parseWeeklyPlan(Buffer.from('WBS,Partida,Inicio,Fin\nB,Losa,2026-12-20,2026-12-18'), 'test.csv'), /anterior/);
});

test('Excel locale-specific display formats keep the raw date and quantity but retain WBS zeros', () => {
  const XLSX = require('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([header.split(','), [1, 'Pilar', 46376, 'A630', 1234.5, 'kg']]);
  sheet.A2.z = '000';
  sheet.C2.z = 'dd/mm/yyyy';
  sheet.E2.z = '#,##0.00';
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Plan');
  const [row] = parseWeeklyPlan(XLSX.write(book, { bookType:'xlsx', type:'buffer' }), 'plan.xlsx');
  assert.deepEqual([row.wbsCode, row.plannedStart, row.requiredQty], ['001', '2026-12-20', 1234.5]);
});

test('sort by demand date and consume each resource once, including aliases and mixed units', () => {
  const rows = parse('L,Losa,2026-12-18,Fierro,0.06,ton', 'M,Muro,2026-12-16,A630,60,kg');
  const needs = weeklyShortages(rows, resources);
  assert.deepEqual(needs.map(n => [n.row.wbsCode,n.requiredQty,n.availableQty,n.shortageQty,n.unit]), [['L',60,40,20,'kg']]);
  assert.equal(weeklyShortages(parse('L,Losa,2026-12-18,A630,1,ton'), resources)[0].shortageQty, 900);
  assert.throws(() => weeklyShortages(parse('L,Losa,2026-12-18,A630,12,lt'), resources), { status: 400 });
  assert.equal(resources[0].stocks[0].availableQty, 100);
  const tiny = parse('A,Primera,2026-10-01,A630,0.1,kg','B,Segunda,2026-10-01,A630,0.2,kg');
  assert.equal(weeklyShortages(tiny, [{ ...resources[0], stocks:[{availableQty:0.3}] }]).length, 0);
});

test('published Chile dates survive same-day dependencies and propagate later delays', () => {
  const { macro_gantt_piso_7: tasks } = require('../packages/database/prisma/obra_demo_chile_mvp.json');
  const source = {
    versionNumber: 1, createdAt: new Date(), siteFixedDailyClp: 1200000n,
    tasks: tasks.map(t => ({
      wbsCode: t.id, name: t.name, durationDays: t.duration_days,
      plannedStart: t.plan_start, plannedEnd: t.plan_end, predecessorsJson: t.predecessors,
    })),
  };
  const plan = snapshot(source);
  const delay = { id: 'steel', status: 'OPEN', wbsCode: 'G-04', slipDays: 2, planVersion: 1 };
  const scenario = projectScenario('p', plan, plan, [delay], []);
  const nextDay = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
  for (const row of tasks) {
    const t = scenario.baseline.tasks.find(t => t.wbs === row.id);
    assert.deepEqual([t.earlyStart, t.earlyEndExclusive], [row.plan_start, nextDay(row.plan_end)]);
  }
  assert.equal(scenario.baseline.lastWorkDay, '2026-12-18');
  assert.equal(scenario.forecast.lastWorkDay, '2026-12-20');
  assert.equal(scenario.baseline.floatDays['G-04'], 0);
  assert.deepEqual(scenario.forecast.tasks.find(t => t.wbs === 'G-08').blockingPredecessors, ['G-07']);
  const handoffs = plan.tasks.filter(t => t.sameDayPredecessors).map(t => ({ wbs: t.wbs, predecessors: t.sameDayPredecessors }));
  const revision = snapshot({
    ...source, versionNumber: 2, startDate: plan.startDate, calendarJson: { sameDayHandoffs: handoffs },
    tasks: source.tasks.map((t,i) => ({ ...t, durationDays:plan.tasks[i].durationDays, plannedEnd:null })),
  });
  assert.deepEqual(revision.tasks, plan.tasks);
  const invalid = { ...plan, tasks: plan.tasks.map(t => ({ ...t, sameDayPredecessors:['Z'] })) };
  assert.throws(() => projectScenario('p', invalid, invalid, [], []), /Predecesora del mismo día/);
});

test('weekly import never guesses delays from criticality and validates explicit time estimates', () => {
  const read = delay => parseWeeklyPlan(Buffer.from('WBS,Partida,critical,atraso_dias\nB,Losa,true,'+delay),'plan.csv')[0];
  assert.equal(read('').slipDays,undefined);
  assert.equal(read('0').slipDays,0);
  assert.equal(read('3').slipDays,3);
  for(const delay of ['-1','3.4','400','dos']) assert.throws(()=>read(delay),{status:400});
});
