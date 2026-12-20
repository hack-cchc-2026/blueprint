// Via stdin in the disposable API container of qa/compose.yaml.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@destraba/database';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(process.env.DATABASE_URL).host, 'db:5432');
const db = new PrismaClient();
async function api(user, path, data, expected = data ? 201 : 200) {
  const form = data instanceof FormData;
  const response = await fetch('http://api:3000/api/v1/' + path, {
    method: data ? 'POST' : 'GET', signal: AbortSignal.timeout(15000),
    headers: { ...(user && { authorization: 'Bearer ' + user.accessToken }),
      ...(!form && { 'content-type': 'application/json' }) },
    body: form ? data : JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.status, expected, path + ' HTTP ' + response.status + ' ' + result.message);
  return result;
}
try {
  const slug = 'hse-' + randomUUID();
  const password = 'Destraba-QA2026';
  const admin = await api(null, 'auth/register-tenant', {
    companyName: 'Control QA', companySlug: slug, fullName: 'Administrador QA',
    email: slug + '@example.test', password,
  });
  const projectId = admin.user.projectRoles[0].projectId;
  const email = 'chief-' + slug + '@example.test';
  await api(admin, 'users', {email, fullName: 'Jefe QA', password, projectAssignments: [{ projectId, role: 'SITE_CHIEF' }]});
  const chief = await api(null, 'auth/login', { email, password });
  const base = 'planning/lookahead/';
  const plan = await api(chief, base + 'demo-bathroom', { projectId });
  const task = plan.tasks[0];
  const safety = task.constraints.find(c => c.approvalStatus === 'APPROVED' && c.category === 'SEGURIDAD');
  const action = base + 'plans/' + plan.id + '/tasks/' + task.id + '/constraints/' + safety.id + '/unblock';
  const release = { action: 'MARK_RELEASED' };
  const gantt = 'planning/projects/' + projectId;
  const publication = {
    expectedVersion: 0, startDate: '2026-12-10', valuationDate: '2026-12-10',
    siteFixedDailyClp: '10000', ufRate: null, calendar: 'CALENDAR_DAYS',
    tasks: [{ wbs: task.wbsCode, name: task.name, durationDays: 4, predecessors: [] }],
  };
  await api(admin, gantt + '/plans', publication);
  const form = new FormData();
  form.set('projectId', projectId);
  form.set('autoDispatch', 'false');
  form.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,atraso_dias\n' +
    task.wbsCode + ',Baño,2026-12-10,WC,5,unidad,3\n']), 'semana.csv');
  const week = await api(admin, 'planning/weekly/upload', form);
  const { constraintId, id } = week.alerts[0];
  const incident = {
    projectId, front: 'Baño QA', description: 'Baranda inestable en el piso 3', assigneeId: chief.user.id,
  };
  const report = () => api(admin, 'events/hse', {
    ...incident, requestId: randomUUID(), lookaheadConstraintId: safety.id,
  });
  const alert = await report();
  await api(admin, action, release, 409);
  await api(admin, action, { action: 'VERIFY_ERP' }, 400);
  await api(chief, base + 'demo-bathroom', { projectId }, 409);
  const list = async () => (await api(admin, base + 'plans?projectId=' + projectId))[0];
  const status = row => row.tasks[0].constraints.find(c => c.id === safety.id).releaseStatus;
  assert.equal(status(await list()), 'BLOQUEADA');
  assert.deepEqual((await list()).tasks[0].hseBlocks, [alert.folio]);
  assert.deepEqual((await list()).tasks[1].hseBlocks, []);
  const ack = alert => api(chief, 'events/hse/' + alert.id + '/ack', {});
  const resolve = alert => api(admin, 'events/hse/' + alert.id + '/resolve', { reason: 'Baranda repuesta e inspeccionada por jefatura' });
  await ack(alert);
  await api(chief, 'events/hse/' + alert.id + '/resolve', { reason: 'Sin firma técnica' }, 403);
  await api(admin, 'events/hse/' + alert.id + '/resolve', { reason: '   ' }, 400);
  await api(admin, action, release, 409);
  await api(admin, gantt + '/plans', { ...publication, expectedVersion: 1, tasks: [{
    ...publication.tasks[0], progress: { actualStart: '2026-12-10', actualEndExclusive: '2026-12-11' },
  }] }, 409);
  assert.equal((await api(admin,gantt)).constraints.find(c => c.id === constraintId).isHardGate, true);
  await resolve(alert);
  await api(chief, action, release, 403);
  assert.equal(status(await api(admin, action, release)), 'LIBERADA');
  const next = await report();
  assert.equal(status(await list()), 'BLOQUEADA', 'a new hazard must revoke a previous release');
  await ack(next);
  await resolve(next);
  const linked = await api(admin, 'events/hse', { ...incident, requestId: randomUUID(), constraintId });
  const latestAlert = async () => (await api(admin, 'planning/weekly/alerts?projectId=' + projectId))[0].alerts[0];
  await api(admin, action, release, 409);
  await api(admin, 'planning/weekly/alerts/' + id + '/action', { action: 'approve' }, 409);
  await api(admin, 'planning/weekly/alerts/' + id + '/action', { action: 'dismiss' }, 409);
  await api(admin, gantt + '/decisions', {status:'APPROVED',constraintId, recoverDays:1,costClp:'100'}, 409);
  assert.equal((await api(admin, gantt)).current.version, 1);
  const other = await report();
  const demand = async () => (await api(admin, gantt)).constraints.find(c => c.id === constraintId);
  await api(admin, 'projects/' + projectId + '/material-receipts', {
    material: { kind: 'new', sku: 'WC-01', name: 'WC', unit: 'unidad' }, quantity: 5,
  });
  assert.equal((await demand()).supplyState, 'RECEIVED');
  assert.equal((await demand()).status, 'OPEN', 'a receipt cannot release a safety hold');
  assert.equal((await latestAlert()).isHardGate, true);
  await ack(linked);
  await resolve(linked);
  assert.equal((await demand()).status, 'OPEN', 'all linked incidents need sign-off');
  await ack(other);
  await resolve(other);
  assert.equal((await demand()).status, 'RESOLVED');
  assert.equal((await demand()).isHardGate, false);
  assert.equal((await latestAlert()).isHardGate, false);
  assert.equal(status(await api(admin, action, release)), 'LIBERADA');
  await api(admin, gantt + '/plans', { ...publication, expectedVersion: 1 });

  // A previous upload still carries its former WBS. The guard must read the
  // live estimate, even when the action comes from a stale browser tab.
  form.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,atraso_dias\n' +
    'OTRA,Frente secundario,2026-12-12,Arnés,5,unidad,2\n']), 'otra.csv');
  const [pending] = (await api(admin, 'planning/weekly/upload', form)).alerts;
  const tracked = async () => (await api(admin, gantt)).constraints.find(c => c.id === pending.constraintId);
  const estimate = gantt + '/constraints/' + pending.constraintId + '/estimate';
  const estimateBody = async () => ({
    wbsCode: task.wbsCode, slipDays: 2, evidence: 'Replanteo con jefatura', expectedUpdatedAt: (await tracked()).updatedAt,
  });
  await api(admin, estimate, await estimateBody());
  const moved = await report();
  assert.equal((await latestAlert()).isHardGate, true);
  const decide = 'planning/weekly/alerts/' + pending.id + '/action';
  await api(admin, decide, { action: 'approve' }, 409);
  await api(admin, estimate, await estimateBody(), 409);
  await ack(moved);
  await resolve(moved);
  await api(admin, decide, { action: 'approve' });
  const follow = (await api(admin, gantt)).actionItems.find(item => item.constraintId === pending.constraintId);
  await api(admin, 'projects/' + projectId + '/material-receipts', {
    material: { kind: 'new', sku: 'AR-01', name: 'Arnés', unit: 'unidad' }, quantity: 5,
  });
  const work = gantt + '/tasks/' + follow.id;
  await api(admin, work, { action: 'complete', evidence: 'Guía recibida' });
  const verify = { action: 'verify', evidence: 'Inspección en terreno' };
  const check = await report();
  await api(admin, work, verify, 409);
  await ack(check);
  await resolve(check);
  assert.equal((await tracked()).status, 'CONFIRMED', 'a tracked delivery still needs human verification');
  assert.equal((await api(admin, work, verify)).status, 'VERIFIED');
  assert.equal((await tracked()).status, 'RESOLVED');
  const denials = await db.auditLog.findMany({ where: {
    projectId, tenantId: admin.user.tenant.id, action: 'HSE_GATE_DENIED',
  }});
  for (const op of ['LOOKAHEAD_RELEASE', 'LOOKAHEAD_PLAN_CREATED', 'PLAN_PUBLISH', 'HSE_RESOLVE',
      'WEEKLY_ACTION', 'DECISION', 'ESTIMATE', 'TASK_VERIFY']) {
    assert.ok(denials.some(row => row.payloadJson.operation === op), 'missing denial for ' + op);
  }
  assert.ok(denials.every(row => row.entryHash && row.actorUserId && row.folio));
  console.log('HSE gates · linked alerts, closure, permissions, reactivation, weekly actions, publication and denials passed');
} finally {
  await db.$disconnect();
}
