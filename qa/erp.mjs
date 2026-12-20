// Seeded, isolated QA stack only. Run via compose exec -T api node --input-type=module < qa/erp.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@destraba/database';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(process.env.DATABASE_URL).host, 'db:5432');
assert.equal(process.env.ERP_BASE_URL, 'http://erp:3910');
const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const { Queue } = require('bullmq');
const { getWaConfig, WA_QUEUES } = require('@destraba/shared');
const { prefix, redisUrl } = getWaConfig();
const outbound = new Queue(WA_QUEUES.OUTBOUND, { prefix, connection: { url: redisUrl } });
const db = new PrismaClient();

async function request(path, token, body, status = 200, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData;
  const response = await fetch('http://web/api/v1/' + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: {
      ...(!form && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: form ? body : JSON.stringify(body),
  });
  assert.ok([status].flat().includes(response.status),
    method + ' ' + path + ' returned ' + response.status + ', expected ' + status);
  return response.json();
}

const login = async email => (await request('auth/login', null, { email, password: 'Destraba2026!' }, 201)).accessToken;
function form(file, filename = 'cordillera.csv') {
  const body = new FormData();
  if (file !== undefined) body.set('file', new Blob([file]), filename);
  return body;
}

async function snapshot(tenantIds) {
  const where = { tenantId: { in: tenantIds } };
  const orderBy = { id: 'asc' };
  const records = {};
  for (const model of [
    'projectBuilding', 'resourceItem', 'inventoryStock', 'purchaseOrder', 'budgetAccount', 'externalContact',
    'planVersion', 'ganttTask', 'planningConstraint', 'actionItem', 'automationRun', 'agentMission', 'missionAttempt',
  ]) {
    records[model] = await db[model].findMany({ where, orderBy });
  }
  // The fake worker can independently deliver inbound fixtures while these checks run.
  records.sent = await db.siteEvent.findMany({
    where: { ...where, OR: [
      { externalId: { startsWith: 'out_' } }, { externalId: { startsWith: 'sim_out_' } }, { channel: 'EMAIL' },
    ] }, orderBy,
  });
  records.outbound = await outbound.getJobCounts();
  return records;
}

// Match the demand in datasets/planificacion-semanal-cordillera.csv inside the API container.
const plan = [
  ['WBS', 'Partida', 'Fecha_Inicio', 'Material', 'Cantidad_Requerida', 'Unidad'],
  ['SEM-01', 'Instalación WC piso 4', '2026-12-21', 'WC Cerámico Completo', 20, 'unidad'],
  ['SEM-02', 'Perforación', '2026-12-22', 'Taladro Percutor Industrial', 1, 'unidad'],
  ['SEM-03', 'Enfierradura', '2026-12-23', 'Acero A630-420H', 12, 'ton'],
];
const csv = plan.map(row => row.join(',')).join('\n');
const workbook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(plan), 'Semanal');
const xlsx = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

function checkBatch(batch, projectId, receivedQty) {
  assert.equal(batch.source, 'Cordillera ERP');
  assert.ok(Number.isFinite(Date.parse(batch.queriedAt)));
  assert.ok(!('simulated' in batch));
  assert.equal(batch.projectId, projectId);
  assert.deepEqual(batch.items.toSorted((a, b) => a.sku.localeCompare(b.sku)), [
    { sku: 'HER-TAL-01', name: 'Taladro Percutor Industrial', unit: 'unidad', availableQty: 1 },
    { sku: 'MAT-FIERRO-A630', name: 'Acero A630-420H', unit: 'kg', availableQty: 12000 },
    { sku: 'SAN-WC-01', name: 'WC Cerámico Completo', unit: 'unidad', availableQty: receivedQty },
  ]);
  assert.deepEqual(batch.orders, [{
    poNumber: 'OC-412', supplierName: 'Sanitarios del Pacífico S.A.', sku: 'SAN-WC-01',
    orderedQty: 20, receivedQty, remainingQty: 20 - receivedQty,
  }]);
}

assert.equal(process.env.QA_DISPOSABLE_ERP, 'true');
async function configure(resource, input) {
  const response = await fetch(process.env.ERP_BASE_URL + '/console/' + resource, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-ERP-Console': '1' },
    body: JSON.stringify(input),
  });
  assert.ok(response.ok);
  return response.json();
}
const supply = (received, outage = false) => configure('supply', { received, outage });
const comparable = ({ queriedAt, ...data }) => data;
try {
  const [admin, manager, member, foreign] = await Promise.all(
    ['admin@andes.cl', 'gerencia@andes.cl', 'jefe@andes.cl', 'admin@litoral.cl'].map(login),
  );
  const projects = await request('projects', admin);
  const site = projects.find(p => p.code === 'CORD-01');
  const other = projects.find(p => p.code === 'PON-02');
  const coast = await request('projects', foreign);
  const north = site.buildings.find(b => b.code === 'ED-N');
  assert.equal(north.name, 'Edificio Norte');
  assert.equal(site.stocks.find(s => s.resource.sku === 'SAN-WC-01').availableQty, 5);

  await supply(5);
  const read = () => snapshot([site.tenantId, coast[0].tenantId]);
  const before = await read();
  const root = id => 'projects/' + id + '/erp/';
  const preview = (body, status, token = admin) => request(root(site.id) + 'preview', token, body, status);
  const stock = await preview(form());
  checkBatch(stock, site.id, 5);
  assert.equal(stock.shortages, null);
  assert.equal(stock.unmatched, null);

  for (const list of [projects, await request('projects', manager)]) {
    assert.equal(list.find(p => p.id === site.id).erpName, 'Cordillera ERP');
    assert.ok(list.filter(p => p.id !== site.id).every(p => !('erpName' in p)));
  }
  for (const list of [coast, await request('projects', member)]) {
    assert.ok(list.length && list.every(p => !('erpName' in p)));
  }
  for (const [token, projectId, status] of [
    [null, site.id, 401], [member, site.id, 403], [foreign, site.id, 404],
    [foreign, coast[0].id, 404], [admin, other.id, 404], [admin, randomUUID(), 404],
  ]) {
    await request(root(projectId) + 'preview', token, form(), status);
  }
  console.log('ERP · optional plan, role visibility, session, tenant and project isolation passed');

  const partial = await preview(form(csv));
  checkBatch(partial, site.id, 5);
  assert.deepEqual(partial.shortages, [{
    wbsCode: 'SEM-01', materialName: 'WC Cerámico Completo', unit: 'unidad',
    requiredQty: 20, availableQty: 5, shortageQty: 15, poNumber: 'OC-412',
  }]);
  assert.deepEqual(partial.unmatched, []);
  await supply(20);
  const complete = await preview(form(csv), 200, manager);
  checkBatch(complete, site.id, 20);
  assert.deepEqual(complete.shortages, []);
  assert.deepEqual(complete.unmatched, []);
  assert.deepEqual(await read(), before);
  await supply(5, true);
  const outage = await preview(form(csv), 503);
  assert.ok(outage.message);
  for (const key of ['items', 'orders', 'shortages', 'unmatched']) assert.ok(!(key in outage));
  await supply(5);
  assert.deepEqual(comparable(await preview(form(csv))), comparable(partial));
  assert.deepEqual(comparable(await preview(form(xlsx, 'cordillera.xlsx'))), comparable(partial));
  console.log('ERP · partial 15, complete 0, outage with no fallback, retry and XLSX parity passed');

  await supply(20);
  const extra = await preview(form(csv.replace(',20,unidad', ',21,unidad').replace(',12,ton', ',13,ton')
    + '\nSEM-04,Terminación,2026-12-24,Pintura QA,3,lt'));
  assert.deepEqual(extra.unmatched, [{ wbsCode: 'SEM-04', materialName: 'Pintura QA' }]);
  assert.deepEqual(extra.shortages, [
    { ...partial.shortages[0], requiredQty: 21, availableQty: 20, shortageQty: 1, poNumber: null },
    { wbsCode: 'SEM-03', materialName: 'Acero A630-420H', unit: 'kg', requiredQty: 13000,
      availableQty: 12000, shortageQty: 1000, poNumber: null },
  ]);
  await supply(5);
  await preview(form(csv.replace(',12,ton', ',12,lt')), 400);
  await preview(form('WBS,Cantidad\nA,5'), 400);
  await preview(form('WBS,Partida,Cantidad\nA,Instalación,5'), 400);
  await preview(form(csv, 'plan.txt'), 400);
  const maxCsvBytes = 5 * 1024 * 1024;
  const paddedCsv = Buffer.alloc(maxCsvBytes + 1, 32);
  paddedCsv.write(csv, 'utf8');
  assert.deepEqual(comparable(await preview(form(paddedCsv.subarray(0, maxCsvBytes)))), comparable(partial));
  await preview(form(paddedCsv), [400, 413]);
  for (const [key, value] of [['scenario', 'outage'], ['url', 'https://example.invalid'], ['password', 'fixture'], ['autoDispatch', 'true']]) {
    const invalid = form(csv);
    invalid.set(key, value);
    await preview(invalid, 400);
    await request(root(site.id) + 'preview?' + new URLSearchParams({ [key]: value }), admin, form(), 400);
  }
  console.log('ERP · open balance, unknown material, tonne conversion and input validation passed');

  const wc = await configure('units', { buildingCode: north.code, floor: 4, code: 'WC-411' });
  const after = await preview(form(csv), 200, manager);
  assert.deepEqual(after.units, [...stock.units, wc]);
  assert.deepEqual(after.shortages, partial.shortages);
  await request(root(site.id) + 'buildings/' + north.id + '/wcs/WC-411', admin, { floor: 4 }, 404, 'PUT');
  assert.deepEqual(await read(), before);
  console.log('ERP · independent creation of WC-411 is visible, with unchanged local data and sends');

  // Publish through the normal endpoint with different stock in the ERP and local DB.
  const upload = (file, token = admin, status = 201, filename) => {
    const body = form(file, filename);
    body.set('projectId', site.id);
    body.set('autoDispatch', 'false');
    return request('planning/weekly/upload', token, body, status);
  };
  const scope = { tenantId: site.tenantId, projectId: site.id };
  const constraint = id => db.planningConstraint.findFirstOrThrow({ where: { ...scope, id } });
  const history = () => request('planning/weekly/alerts?projectId=' + site.id, admin);
  await supply(12);
  const published = await upload(csv);
  assert.equal(published.erp.source, 'Cordillera ERP');
  assert.ok(Number.isFinite(Date.parse(published.erp.queriedAt)));
  assert.deepEqual(published.erp.unmatched, []);
  assert.equal(published.alertCount, 1);
  const [alert] = published.alerts;
  assert.deepEqual([alert.wbsCode, alert.availableQty, alert.shortageQty, alert.erpCheck.poNumber,
    alert.erpCheck.remainingQty, alert.erpCheck.dispatchRequested], ['SEM-01', 12, 8, 'OC-412', 8, undefined]);
  const saved = await constraint(alert.constraintId);
  assert.deepEqual([saved.erpSku, saved.status, saved.requiredQty, saved.availableQty, saved.shortageQty,
    saved.erpPoNumber], ['SAN-WC-01', 'OPEN', 20, 12, 8, 'OC-412']);
  assert.match(saved.erpSummary, /Cordillera ERP/);
  assert.deepEqual((await history())[0].erp, published.erp);
  assert.equal((await read()).inventoryStock.find(s => s.id === site.stocks.find(
    s => s.resource.sku === 'SAN-WC-01').id).availableQty, 5);
  console.log('Weekly ERP · live stock overrides local DB and persists a linked constraint');

  await supply(20, true);
  const previous = await read();
  const previousHistory = await history();
  await upload(csv, foreign, 404);
  await upload(csv, admin, 503);
  assert.deepEqual(await read(), previous);
  assert.deepEqual(await history(), previousHistory);
  await supply(14);
  const revised = await upload(xlsx, member, 201, 'semanal.xlsx');
  assert.equal(revised.alerts[0].constraintId, saved.id);
  assert.equal((await constraint(saved.id)).shortageQty, 6);
  assert.equal(await db.planningConstraint.count({ where: { ...scope, sourceRef: 'SEM-01', status: 'OPEN' } }), 1);
  // The same catalog entry can move from a name-only row to an explicit SKU.
  const withSku = plan.map((row, i) => [...row, i === 0 ? 'SKU' : i === 1 ? 'SAN-WC-01' : ''].join(',')).join('\n');
  const named = await upload(withSku);
  assert.equal(named.alerts[0].constraintId, saved.id);
  assert.equal(await db.planningConstraint.count({ where: { ...scope, sourceRef: 'SEM-01', status: 'OPEN' } }), 1);
  const unknown = await upload(csv.replace('WC Cerámico Completo', 'WC sin código'));
  assert.deepEqual(unknown.erp.unmatched, [{ wbsCode: 'SEM-01', materialName: 'WC sin código' }]);
  assert.equal(unknown.alertCount, 0);
  assert.equal((await constraint(saved.id)).status, 'OPEN');
  await supply(20);
  const otherFront = withSku.split('\n').map((line, i) => line + ',' + (i === 0 ? 'gantt_ref' : i === 1 ? 'OTRA' : '')).join('\n');
  await upload(otherFront);
  assert.equal((await constraint(saved.id)).status, 'OPEN', 'a different work front cannot close this shortage');
  const fulfilled = await upload(withSku);
  assert.equal(fulfilled.alertCount, 0);
  const closed = await constraint(saved.id);
  assert.deepEqual([closed.shortageQty, closed.status, closed.slipDays], [0, 'RESOLVED', 0]);
  assert.equal((await history()).find(u => u.id === revised.id).alerts[0].resolutionStatus, 'COVERED');
  const audit = await db.auditLog.findFirstOrThrow({
    where: { ...scope, action: 'WEEKLY_PLAN_UPLOADED' }, orderBy: { createdAt: 'desc' },
  });
  assert.deepEqual(audit.payloadJson.coveredIds, [saved.id]);
  assert.deepEqual(audit.payloadJson.erp, fulfilled.erp);
  const final = await read();
  for (const key of ['inventoryStock', 'purchaseOrder', 'actionItem', 'sent', 'outbound']) {
    assert.deepEqual(final[key], before[key]);
  }
  console.log('Weekly ERP · outage atomicity, project writer, replay, unmatched material and restored stock passed');
} finally {
  await Promise.all([supply(5), outbound.close(), db.$disconnect()]);
}
