// Run inside the API container of the disposable, network-isolated QA stack.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@destraba/database';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
const db = new PrismaClient();
let token;
async function request(path, data) {
  const form = data instanceof FormData;
  const response = await fetch('http://localhost:3000/api/v1/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      ...(token && { authorization: 'Bearer ' + token }),
      ...(!form && { 'content-type': 'application/json' }),
    },
    body: form ? data : JSON.stringify(data),
  });
  const result = await response.json();
  assert.ok(response.ok, path + ' ' + response.status + ' ' + result.message);
  return result;
}

try {
  const slug = 'cpm-' + randomUUID();
  const admin = await request('auth/register-tenant', {
    companyName: 'QA CPM', companySlug: slug, fullName: 'QA Admin',
    email: slug + '@example.test', password: 'QA-Destraba2026!',
  });
  token = admin.accessToken;
  const projectId = admin.user.projectRoles[0].projectId;
  const scope = { tenantId: admin.user.tenant.id, projectId };
  const plan = 'planning/projects/' + projectId;
  const receipt = (name, sku) => request('projects/' + projectId + '/material-receipts', {
    quantity: 5, material: { kind: 'new', name, sku, unit: 'kg' }, idempotencyKey: randomUUID(),
  });
  const steel = await receipt('Acero', 'AC-01');
  await receipt('Pintura', 'PT-01');
  await receipt('Yeso', 'YE-01');
  const unused = await receipt('Clavos', 'CL-01');
  await db.purchaseOrder.createMany({ data: [steel, unused].map((row, index) => ({
    ...scope, resourceId: row.resourceId, poNumber: 'OC-' + index, supplierName: 'Proveedor QA',
    orderedQty: 15, remainingQty: 15,
  })) });

  const publication = {
    expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate: '2026-12-14', valuationDate: '2026-12-16',
    siteFixedDailyClp: '1200000', ufRate: null, tasks: [
      { wbs: 'B', name: 'Losa', durationDays: 4, predecessors: [] },
      { wbs: 'C', name: 'Pintar', durationDays: 2, predecessors: [] },
      { wbs: 'D', name: 'Entrega', durationDays: 1, predecessors: ['B', 'C'] },
    ],
  };
  await request(plan + '/plans', publication);
  const form = new FormData();
  form.set('projectId', projectId);
  form.set('autoDispatch', 'false');
  form.set('file', new Blob([
    'WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,atraso_dias\n',
    'B,Losa,2026-12-14,Acero,20,kg,3\n',
    'C,Pintar,2026-12-14,Pintura,20,kg,2\n',
    'SEM,Enlucido,2026-12-14,Yeso,20,kg,4\n',
  ], { type: 'text/csv' }), 'cpm.csv');
  const upload = await request('planning/weekly/upload', form);
  // A weekly upload occupies v2. Use v3's price and v1's original start dates.
  await request(plan + '/plans', { ...publication, expectedVersion: 1, siteFixedDailyClp: '1300000' });
  await db.project.update({ where: { id: projectId }, data: { siteFixedDailyClp: 999 } });
  const detail = await request(plan);
  const impact = wbs => detail.scenario.constraintImpacts.find(i =>
    i.constraintId === detail.constraints.find(c => c.wbsCode === wbs).id);
  assert.equal(detail.scenario.current.version, 3);
  assert.equal(detail.scenario.totalClp, '3900000');
  assert.equal(impact('B').amountClp, '3900000');
  assert.equal(impact('C').amountClp, '0');
  assert.equal(impact('SEM').amountClp, null);

  const rule = {
    projectId, name: 'Paridad CPM', respectWorkingHours: false,
    trigger: { type: 'OPEN_SCHEDULE_CONSTRAINT' },
    conditions: [{ id: 'threshold', type: 'MIN_FINANCIAL_IMPACT_CLP', params: { minAmountClp: 3800000 } }],
    actions: [{ id: 'task', type: 'CREATE_ACTION_ITEM', params: {
      titleTemplate: '{{partida}} · {{dias_atraso}} días · {{monto_riesgo}}',
    } }],
  };
  for (const type of ['OPEN_SCHEDULE_CONSTRAINT', 'PO_DELAYED_OR_NO_DISPATCH', 'WEEKLY_PLAN_SHORTAGE']) {
    const preview = await request('automations/preview', { ...rule, trigger: { type } });
    assert.equal(preview.itemsMatched, 1, type);
    assert.match(preview.traces.at(-1).simulatedPreviews[0], /B · Losa · 3 días · \$3\.900\.000/);
    assert.match(preview.traces.at(-1).sampleItems[0].subtitle, /CPM v3/);
  }
  const noncritical = await request('automations/preview', {
    ...rule, conditions: [{ id: 'route', type: 'IS_CRITICAL_PATH', params: { mustBeCritical: 'false' } }],
  });
  assert.equal(noncritical.itemsMatched, 1);
  assert.match(noncritical.traces.at(-1).simulatedPreviews[0], /C · Pintar · 0 días · \$0/);
  assert.equal(await db.actionItem.count({ where: scope }), 0);
  const saved = await request('automations', { ...rule, enabled: true });
  const run = await request('automations/' + saved.id + '/run', { dryRun: false });
  assert.equal(run.itemsMatched, 1);
  const tasks = await db.actionItem.findMany({ where: scope });
  assert.deepEqual(tasks.map(t => t.title), ['B · Losa · 3 días · $3.900.000']);
  const answer = await request('ai/ask', { projectId, question: '¿Qué faltantes de abastecimiento hay?' });
  assert.equal(answer.model, 'Datos verificados de obra');
  assert.match(answer.answer, /CPM v3/);
  assert.match(answer.answer, /\$3\.900\.000 CLP/);
  assert.match(answer.answer, /Impacto CPM pendiente de cálculo/);
  assert.ok(answer.citations.some(c => c.detail.includes('Impacto marginal de 3 días · $3.900.000 CLP')));
  const alert = upload.alerts.find(a => a.wbsCode === 'B');
  await request('planning/weekly/alerts/' + alert.id + '/action', { action: 'approve', expectedShortageQty: 15 });
  const po = await db.purchaseOrder.findFirstOrThrow({ where: { ...scope, poNumber: 'OC-0' } });
  const receive = (quantity, guide) => request('projects/' + projectId + '/material-receipts', {
    material: { kind: 'existing', resourceId: steel.resourceId }, purchaseOrderId: po.id,
    quantity, guide, idempotencyKey: randomUUID(),
  });
  const ask = async () => (await request('ai/ask', { projectId, question: '¿Qué faltantes hay en B?' })).answer;
  await receive(6, 'QA-201');
  assert.match(await ask(), /disponible 11, faltante 9.*saldo 9/);
  assert.equal((await request('automations/preview', rule)).itemsMatched, 1);
  await receive(9, 'QA-202');
  const received = await ask();
  assert.match(received, /disponible 20, faltante 0/);
  assert.match(received, /Pendiente de verificación/);
  assert.equal((await request('automations/preview', rule)).itemsMatched, 0);
  assert.equal((await request(plan)).scenario.totalClp, '0');
  assert.equal(await db.agentMission.count({ where: scope }), 0);
  console.log('CPM parity · revisions, float, missing WBS, orders, live internal task, preview, receipts and assistant passed');
} finally {
  await db.$disconnect();
}
