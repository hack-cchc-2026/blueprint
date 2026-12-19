// Disposable API container only. Keep seeded Cordillera stock untouched.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@destraba/database';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(process.env.DATABASE_URL).host, 'db:5432');
const require = createRequire(import.meta.url);
const { Queue } = require('bullmq');
const { getWaConfig, WA_QUEUES } = require('@destraba/shared');
const { prefix, redisUrl } = getWaConfig();
const outbound = new Queue(WA_QUEUES.OUTBOUND, { prefix, connection: { url: redisUrl } });
const db = new PrismaClient();
const password = 'WarehouseQA2026!';
const suffix = randomUUID();

async function api(session, path, body, method = body ? 'POST' : 'GET', expected = method === 'POST' ? 201 : 200) {
  const r = await fetch('http://localhost:3000/api/v1/' + path, {
    method, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', ...(session && { Authorization: 'Bearer ' + session.accessToken }) },
  });
  if (expected === null) return r.status;
  const result = await r.json();
  assert.equal(r.status, expected, method + ' ' + path + ' returned ' + r.status + ' ' + result.message);
  return result;
}

try {
  const admin = await api(null, 'auth/register-tenant', {
    companySlug: 'wh-' + suffix, companyName: 'Bodega QA', fullName: 'Admin QA',
    email: suffix + '@example.test', password,
  });
  const [site] = await api(admin, 'projects');
  const second = await api(admin, 'projects', { name: 'Otra obra', code: 'OTRA-01' });
  const scope = { tenantId: admin.user.tenant.id, projectId: site.id };
  const root = 'projects/' + site.id;
  const receipts = root + '/material-receipts';
  const requests = root + '/internal-dispatches';
  async function staff(role) {
    const email = randomUUID() + '@example.test';
    await api(admin, 'users', { email, password, fullName: 'Operador QA', projectAssignments: [{ projectId: site.id, role }] });
    return api(null, 'auth/login', { email, password });
  }
  const keeper = await staff('WAREHOUSE_KEEPER');
  const other = await staff('WAREHOUSE_KEEPER');
  const chief = await staff('SITE_CHIEF');
  const foreign = await api(null, 'auth/login', { email: 'admin@litoral.cl', password: 'Destraba2026!' });
  const material = { kind: 'new', sku: 'WC-01', name: 'WC', unit: 'unidad' };
  const { resourceId } = await api(admin, receipts, { material, quantity: 5 });
  const order = await db.purchaseOrder.create({
    data: { ...scope, resourceId, poNumber: 'OC-QA', supplierName: 'Proveedor QA', orderedQty: 20, remainingQty: 15, dispatchedQty: 5 },
  });
  const queueBefore = await outbound.getJobCounts();
  const stock = async () => (await api(keeper, 'projects'))[0].stocks[0];
  const receive = { material: { kind: 'existing', resourceId }, quantity: 3, idempotencyKey: randomUUID() };
  await api(keeper, receipts, { ...receive, material }, 'POST', 403);
  await api(keeper, receipts, { ...receive, quantity: 1.25 }, 'POST', 400);
  await api(keeper, 'projects/' + second.id + '/material-receipts', receive, 'POST', 403);
  await api(chief, receipts, receive, 'POST', 403);
  await api(keeper, root, { name: 'Cambio' }, 'PATCH', 403);
  const supplier = root + '/purchase-orders/' + order.id + '/dispatch-';
  await api(keeper, supplier + 'preview', undefined, 'GET', 403);
  await api(keeper, supplier + 'request', { expectedRemainingQty: 15 }, 'PATCH', 403);
  const [first, retry] = await Promise.all([api(keeper, receipts, receive), api(keeper, receipts, receive)]);
  assert.deepEqual(first, retry);
  assert.ok(first.folio);
  assert.equal(first.pendingErpReceiptQty, 0);
  assert.equal((await stock()).availableQty, 8);
  const ask = { resourceId, quantity: 4, front: 'Piso 4', unit: 'unidad', idempotencyKey: randomUUID() };
  await api(keeper, requests, ask, 'POST', 403);
  await api(chief, requests, { ...ask, unit: 'kg' }, 'POST', 400);
  await api(foreign, requests, undefined, 'GET', 404);
  await api(foreign, requests, ask, 'POST', 404);
  await api(keeper, 'projects/' + second.id + '/internal-dispatches', undefined, 'GET', 403);
  const ticket = await api(chief, requests, ask);
  assert.deepEqual(await api(chief, requests, ask), ticket);
  assert.equal((await api(keeper, requests))[0].status, 'PENDING');
  const issue = requests + '/' + ticket.id;
  const data = { quantity: 2, version: 1, unit: 'unidad', idempotencyKey: randomUUID() };
  await api(chief, issue, data, 'PATCH', 403);
  await api(foreign, issue, data, 'PATCH', 404);
  await api(admin, 'projects/' + second.id + '/internal-dispatches/' + ticket.id, data, 'PATCH', 404);
  await api(keeper, issue, { ...data, quantity: 5 }, 'PATCH', 409);
  await api(keeper, issue, { ...data, unit: 'kg' }, 'PATCH', 400);
  const results = await Promise.all([1, 2].map(() => api(keeper, issue, data, 'PATCH')));
  assert.deepEqual(results[0], results[1]);
  assert.ok(results[0].folio);
  assert.equal((await stock()).availableQty, 6);
  const [partial] = await api(chief, requests);
  assert.deepEqual([partial.status, partial.version, partial.remainingQty, partial.folio], ['PARTIAL', 2, 2, results[0].folio]);
  await api(keeper, issue, { ...data, quantity: 1 }, 'PATCH', 409);
  const race = await Promise.all([keeper, other].map(actor => api(actor, issue,
    { ...data, idempotencyKey: randomUUID(), version: 2 }, 'PATCH', null)));
  assert.deepEqual(race.sort(), [200, 409]);
  assert.deepEqual(await api(keeper, requests), []);
  assert.equal((await api(chief, requests + '?includeCompleted=true'))[0].status, 'FULFILLED');
  assert.equal((await stock()).availableQty, 4);
  await db.inventoryStock.update({ where: { id: first.id }, data: { reservedQty: 3, availableQty: 1 } });
  const next = await api(chief, requests, { ...ask, idempotencyKey: randomUUID() });
  await api(keeper, requests + '/' + next.id, { ...data, idempotencyKey: randomUUID() }, 'PATCH', 409);
  const balance = await stock();
  assert.deepEqual([balance.onHandQty, balance.availableQty, balance.reservedQty], [4, 1, 3]);
  const events = await db.auditLog.findMany({ where: { ...scope, action: 'INTERNAL_DISPATCH_ISSUED' } });
  assert.equal(events.length, 2);
  assert.equal(events.filter(e => e.folio === results[0].folio && e.actorUserId === keeper.user.id).length, 1);
  assert.deepEqual(await db.purchaseOrder.findUnique({ where: { id: order.id } }), order);
  assert.deepEqual(await outbound.getJobCounts(), queueBefore);
  console.log('Warehouse · scoped receipts, request, partial issue, replay, concurrent keepers, reservations, audit and supplier isolation passed');
} finally {
  await outbound.close();
  await db.$disconnect();
}
