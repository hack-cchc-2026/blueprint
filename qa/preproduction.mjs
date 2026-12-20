// Usar exclusivamente desde sh qa/preproduction.sh. Cada paso pasa por el proxy web.
// Prisma se utiliza solo para verificar el registro persistido de la jornada.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@destraba/database';

const env = process.env;
assert.equal(env.NODE_ENV, 'test');
assert.equal(env.QA_DISPOSABLE_ERP, 'true');
assert.equal(env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(env.DATABASE_URL).host, 'db:5432');
assert.equal(env.REDIS_URL, 'redis://redis:6379');
assert.equal(env.ERP_BASE_URL, 'http://erp:3910');
assert.equal(env.OPENAI_BASE_URL, 'http://model:3900/v1');
assert.ok(!env.RESEND_API_KEY && !env.TWILIO_ACCOUNT_SID && !env.TWILIO_API_KEY_SECRET);
for (const channel of ['WA', 'EMAIL', 'VOICE']) assert.equal(env[channel + '_TRANSPORT'], 'sim');

const db = new PrismaClient();
const base = 'http://web/api/v1/';
const start = Date.now();
let requests = 0;
const auth = user => ({ authorization: 'Bearer ' + user.accessToken });
async function api(user, path, data, method = data ? 'POST' : 'GET', status = method === 'POST' ? 201 : 200) {
  const form = data instanceof FormData;
  const response = await fetch(base + path, {
    method, signal: AbortSignal.timeout(15000), redirect: 'error',
    headers: { ...(user && auth(user)), ...(!form && { 'content-type': 'application/json' }) },
    body: form ? data : JSON.stringify(data),
  });
  assert.equal(response.status, status, method + ' ' + path + ' HTTP ' + response.status);
  requests++;
  return response.json();
}
const login = email => api(null, 'auth/login', { email, password: 'Destraba2026!' });
function upload(csv, name, projectId) {
  const form = new FormData();
  form.set('file', new Blob([csv], { type: 'text/csv' }), name);
  if (projectId) form.set('projectId', projectId);
  return form;
}

async function waitForAlert(response, id) {
  let pending = '';
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + part).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = JSON.parse(line.slice(5));
      if (data.type === 'hse_alert' && data.alertId === id) return data;
    }
  }
  assert.fail('El flujo terminó sin publicar la urgencia');
}

try {
  assert.equal((await api(null, 'health')).demo, true);
  const [admin, chief, keeper, hse] = await Promise.all(
    ['admin', 'jefe', 'bodega', 'prevencion'].map(role => login(role + '@andes.cl')),
  );
  const project = (await api(admin, 'projects')).find(p => p.code === 'CORD-01');
  assert.ok(project.erpReadOnly);
  const projectId = project.id;
  const gantt = async () => {
    const { baseline, current } = await api(chief, 'planning/projects/' + projectId);
    assert.ok(baseline?.tasks.length && current?.tasks.length);
    return { baseline, current };
  };
  const published = await gantt();
  const scope = { tenantId: project.tenantId, projectId };
  const root = 'projects/' + projectId;
  const order = await db.purchaseOrder.findFirstOrThrow({ where: { ...scope, poNumber: 'OC-412' } });
  const wc = project.stocks.find(s => s.resource.sku === 'SAN-WC-01');
  assert.equal(wc.availableQty, 5);
  const week = await readFile('/qa/week.csv');
  const compare = () => api(admin, root + '/erp/preview', upload(week, 'week.csv'), 'POST', 200);
  const snapshot = await compare();
  const [gap] = snapshot.shortages;
  assert.deepEqual([gap.wbsCode, gap.requiredQty, gap.availableQty, gap.shortageQty, gap.poNumber],
    ['SEM-01', 20, 5, 15, 'OC-412']);
  const po = snapshot.orders.find(item => item.poNumber === gap.poNumber);
  assert.deepEqual([po.remainingQty, po.supplierName], [15, order.supplierName]);
  const form = upload(week, 'week.csv', projectId);
  form.set('autoDispatch', 'false');
  const weekly = await api(admin, 'planning/weekly/upload', form);
  assert.equal(weekly.alertCount, 1);
  assert.equal(weekly.alerts[0].shortageQty, 15);
  console.log('ERP · SEM-01 requiere 20, disponibles 5, faltan 15. OC-412 con proveedor y saldo 15.');

  const ticket = root + '/internal-dispatches';
  const resourceId = wc.resource.id;
  const request = await api(chief, ticket, {
    front: 'Torre Norte piso 4', resourceId, unit: 'unidad', quantity: 2, idempotencyKey: randomUUID(),
  });
  const receipt = await api(keeper, root + '/material-receipts', {
    material: { kind: 'existing', resourceId }, quantity: 3, idempotencyKey: randomUUID(),
  });
  assert.equal(receipt.pendingErpReceiptQty, 3);
  const issue = { quantity: 2, version: 1, unit: 'unidad', idempotencyKey: randomUUID() };
  const dispatch = () => api(keeper, ticket + '/' + request.id, issue, 'PATCH');
  const movement = await dispatch();
  assert.deepEqual(await dispatch(), movement);
  const [completed] = await api(chief, ticket + '?includeCompleted=true');
  assert.deepEqual([completed.id, completed.status, completed.remainingQty], [request.id, 'FULFILLED', 0]);
  const site = (await api(keeper, 'projects')).find(p => p.id === projectId);
  assert.equal(site.stocks.find(s => s.resource.id === resourceId).availableQty, 6);
  assert.deepEqual((await compare()).shortages, snapshot.shortages);
  console.log('Bodega · 5 + 3 − 2 = 6. Solicitud completada, reintento sin duplicación y ERP independiente.');

  const plan = await api(chief, 'planning/lookahead/upload',
    upload(await readFile('/qa/lookahead.csv'), 'lookahead.csv', projectId));
  const task = plan.tasks.find(t => t.wbsCode === 'B-S2');
  assert.equal(task.executionMode, 'SUBCONTRATISTA');
  const erp = task.constraints.find(c => c.erp?.sku === 'SAN-WC-01').erp;
  assert.deepEqual([erp.requiredQty, erp.availableQty, erp.shortageQty, erp.poRemainingQty], [6, 5, 1, 15]);
  const plans = 'planning/lookahead/plans';
  await api(chief, plans + '/' + plan.id + '/tasks/' + task.id + '/mode', { executionMode: 'POR_LA_CASA' }, 'PATCH');
  const [saved] = await api(admin, plans + '?projectId=' + projectId);
  assert.equal(saved.version, 2);
  assert.equal(saved.updatedBy, chief.user.fullName);
  assert.equal(saved.tasks.find(t => t.id === task.id).executionMode, 'POR_LA_CASA');
  assert.deepEqual(await gantt(), published, 'La carga semanal y el Lookahead deben conservar la Gantt publicada');
  console.log('Lookahead · B-S2 requiere 6, faltante 1. Administración verificó v2 y autor de Jefatura.');

  const first = saved.tasks.find(t => t.wbsCode === 'B-S1');
  const safety = first.constraints.find(c => c.approvalStatus === 'APPROVED' && c.category === 'SEGURIDAD');
  const stream = await fetch(base + 'events/stream', { headers: auth(admin), signal: AbortSignal.timeout(8000) });
  assert.equal(stream.status, 200);
  const issued = Date.now();
  const report = await api(hse, 'events/hse', {
    projectId, lookaheadConstraintId: safety.id, front: first.zone, description: 'Simulacro QA, revisar barandas',
    assigneeId: admin.user.id, requestId: randomUUID(),
  });
  const event = await waitForAlert(stream, report.id);
  const latency = Date.now() - issued;
  assert.deepEqual([event.folio, event.projectId, event.status], [report.folio, projectId, 'OPEN']);
  assert.ok(latency <= 2000, 'SSE tardó ' + latency + ' ms');
  const alert = 'events/hse/' + report.id;
  assert.equal((await api(admin, alert + '/ack', {})).status, 'ACKNOWLEDGED');
  const release = plans + '/' + plan.id + '/tasks/' + first.id + '/constraints/' + safety.id + '/unblock';
  await api(admin, release, {action:'MARK_RELEASED'}, 'POST', 409);
  await api(admin, alert + '/resolve', { reason: 'Fin de simulacro' });
  const [held] = await api(admin, plans + '?projectId=' + projectId);
  const state = plan => plan.tasks.find(t => t.id === first.id).constraints.find(c => c.id === safety.id).releaseStatus;
  assert.equal(state(held), 'BLOQUEADA');
  assert.equal(state(await api(admin, release, {action:'MARK_RELEASED'})), 'LIBERADA');
  const closed = (await api(hse, 'events/hse')).find(a => a.id === report.id);
  assert.deepEqual([closed.status, closed.lookaheadConstraintId, closed.resolvedById], ['RESOLVED', safety.id, admin.user.id]);
  console.log('HSE · ' + report.folio + ' recibido por SSE en ' + latency + ' ms, acusado y resuelto.');

  const asked = Date.now();
  const { answer, citations } = await api(admin, 'ai/ask', {
    projectId, question: '¿Qué problemas de abastecimiento o bloqueos críticos hay en Conjunto Cordillera?',
  });
  const elapsed = Date.now() - asked;
  assert.ok(elapsed < 10000);
  assert.match(answer, /SEM-01.*requiere 20, disponible 5, faltante 15.*OC-412.*saldo 15/);
  assert.match(answer, /B-S2.*requiere 6, disponible 5, faltante 1\b.*OC-412.*saldo 15/);
  assert.match(answer, /6 bloqueos/);
  assert.ok(citations.some(c => c.path.includes(task.id)));
  console.log('Asistente · consulta HTTP en ' + elapsed + ' ms. Dos frentes, seis bloqueos y cita de B-S2.');

  const supplier = (await api(admin, 'contacts')).find(c => c.company === order.supplierName);
  const rule = await api(admin, 'automations', {
    name: 'Simulación OC-412', projectId, enabled: true, respectWorkingHours: false,
    trigger: { type: 'PO_DELAYED_OR_NO_DISPATCH', params: { minDelayDays: 0 } },
    actions: [{ id: 'seguimiento', type: 'AGENTIC_CONTACT_MISSION',
      params: { targetMode: 'PO_SUPPLIER_MATCH', channelLadder: ['WHATSAPP', 'EMAIL'], slaMinutes: 5 } }],
  });
  const run = await api(admin, 'automations/' + rule.id + '/run', { dryRun: false, autoSimulateReply: false });
  assert.equal(run.missionsCreated, 1);
  const mission = (await api(admin, 'automations/missions')).find(m => m.ruleId === rule.id);
  assert.deepEqual([mission.simulated, mission.contactId, mission.entityId, mission.currentChannel],
    [true, supplier.id, order.id, 'WHATSAPP']);
  const advance = (action, replyText) => api(admin, 'automations/missions/' + mission.id + '/advance', { action, replyText });
  const email = await advance('NO_ANSWER_NEXT_CHANNEL');
  assert.ok(email.simulated && email.currentChannel === 'EMAIL');
  const reply = await advance('SIMULATE_CONTACT_REPLY', 'Confirmo el despacho mañana a las 09:00.');
  assert.equal(reply.status, 'ACHIEVED');
  assert.match(reply.extractedData.fecha_despacho, /09:00/);
  assert.deepEqual(await db.purchaseOrder.findUnique({ where: { id: order.id } }), order);
  console.log('Proveedor simulado · WhatsApp, correo y respuesta registrada sin modificar la OC.');

  const foreign = await login('admin@litoral.cl');
  assert.deepEqual((await api(foreign, 'projects')).map(p => p.code), ['PTO-01']);
  await api(foreign, ticket, undefined, 'GET', 404);
  await api(foreign, root + '/erp/preview', new FormData(), 'POST', 404);
  await api(foreign, alert + '/ack', {}, 'POST', 404);
  for (const path of [plans, 'events/hse', 'automations/missions', 'automations/runs']) {
    assert.deepEqual(await api(foreign, path), []);
  }
  const coast = await api(foreign, 'ai/ask', { question: '¿Qué obras activas tenemos y cuál es su situación actual?' });
  assert.match(coast.answer, /PTO-01/);
  assert.doesNotMatch(coast.answer, /Cordillera|CORD-01|OC-412|B-S2|SEM-01/);
  console.log('Litoral · solo PTO-01. Tres accesos directos rechazados con HTTP 404.');

  const audit = await db.auditLog.findMany({ where: { ...scope, entryHash: { not: null } }, orderBy: { createdAt: 'asc' } });
  assert.equal(new Set(audit.map(e => e.folio)).size, audit.length);
  audit.forEach((e, i) => assert.equal(e.prevHash, audit[i - 1]?.entryHash ?? 'GENESIS'));
  for (const action of ['WEEKLY_PLAN_UPLOADED', 'MATERIAL_RECEIVED', 'INTERNAL_DISPATCH_REQUESTED',
    'INTERNAL_DISPATCH_ISSUED', 'LOOKAHEAD_PLAN_UPLOADED', 'LOOKAHEAD_MODE', 'HSE_PRIORITY_ALERT',
    'HSE_ACKNOWLEDGED', 'HSE_RESOLVED', 'HSE_GATE_DENIED', 'LOOKAHEAD_RELEASE', 'AI_ASK', 'AUTOMATION_RULE_CREATED']) {
    assert.equal(audit.filter(e => e.action === action).length, 1, action);
  }
  console.log('Preproducción local T2 aprobada · ' + requests + ' peticiones HTTP, ' +
    audit.length + ' folios encadenados, ' + (Date.now() - start) + ' ms sin contar el arranque.');
} finally {
  await db.$disconnect();
}
