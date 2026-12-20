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
  const upload = (source, target, expected = 201, material = 'WC') => {
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('autoDispatch', 'false');
    form.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,atraso_dias,gantt_ref\n' +
      source + ',Baño,2026-12-10,' + material + ',5,unidad,3,' + target + '\n']), 'semana.csv');
    return api(admin, 'planning/weekly/upload', form, expected);
  };
  await api(admin, 'projects/' + projectId + '/material-receipts', {
    material: { kind: 'new', sku: 'SAN-WC-01', name: 'WC', unit: 'unidad' }, quantity: 1,
  });
  const week = await upload('SEM-01', task.wbsCode);
  const { constraintId, id } = week.alerts[0];
  const weeklyAction = id => 'planning/weekly/alerts/' + id + '/action';
  const weeklyHistory = () => api(admin, 'planning/weekly/alerts?projectId=' + projectId);
  const weeklyAlert = async upload => (await weeklyHistory()).find(w => w.id === upload.id).alerts[0];
  const otherWbs = plan.tasks[1].wbsCode;
  const checkReimport = async hazard => {
    const scope = { projectId, tenantId: admin.user.tenant.id, kind: 'WEEKLY_UPLOAD' };
    const count = await db.planVersion.count({ where: scope });
    const rejected = await upload('SEM-01', otherWbs, 409);
    assert.ok(rejected.message.includes(hazard.folio), 'expected the active safety folio');
    const bySku = await upload('SEM-01', otherWbs, 409, 'SAN-WC-01');
    assert.ok(bySku.message.includes(hazard.folio), 'using the SKU instead of the name cannot bypass the hold');
    assert.equal(await db.planVersion.count({ where: scope }), count, 'denied upload must roll back');
    const saved = (await api(admin, gantt)).constraints.find(c => c.id === constraintId);
    assert.equal(saved.wbsCode, task.wbsCode);
    assert.equal(saved.status, 'OPEN');
    assert.equal(saved.isHardGate, true);
  };
  const incident = {
    projectId, front: 'Baño QA', description: 'Baranda inestable en el piso 3', assigneeId: chief.user.id,
  };
  const report = () => api(admin, 'events/hse', {
    ...incident, requestId: randomUUID(), lookaheadConstraintId: safety.id,
  });
  const alert = await report();
  // The weekly source code differs from its Gantt reference. A checklist
  // alert must still block this exact work front and stay put on reimport.
  await checkReimport(alert);
  assert.equal((await weeklyAlert(week)).isHardGate, true);
  await api(chief, weeklyAction(id), { action: 'approve' }, 403);
  await api(admin, weeklyAction(id), { action: 'dismiss' }, 409);
  const other = await upload('SEM-02', otherWbs);
  assert.equal(other.alerts[0].isHardGate, false);
  await api(admin, weeklyAction(other.alerts[0].id), { action: 'dismiss' });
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
  const held = await api(admin, gantt);
  assert.equal(held.constraints.find(c => c.id === constraintId).isHardGate, true);
  assert.deepEqual(held.hseBlockedWbs, [task.wbsCode]);
  await resolve(alert);
  await api(chief, action, release, 403);
  assert.equal(status(await api(admin, action, release)), 'LIBERADA');
  const next = await report();
  assert.equal(status(await list()), 'BLOQUEADA', 'a new hazard must revoke a previous release');
  await ack(next);
  await resolve(next);
  const linked = await api(admin, 'events/hse', { ...incident, requestId: randomUUID(), constraintId });
  await api(admin, action, release, 409);
  await api(admin, weeklyAction(id), { action: 'approve' }, 409);
  await api(admin, weeklyAction(id), { action: 'dismiss' }, 409);
  await api(admin, gantt + '/decisions', {status:'APPROVED',constraintId, recoverDays:1,costClp:'100'}, 409);
  assert.equal((await api(admin, gantt)).current.version, 1);
  await ack(linked);
  await checkReimport(linked);
  await api(admin, weeklyAction(id), { action: 'dismiss' }, 409);
  const history = await weeklyHistory();
  assert.equal(history.length, 2);
  const blocked = history.find(w => w.id === week.id).alerts[0];
  assert.equal(blocked.isHardGate, true);
  assert.equal(blocked.resolutionStatus, 'PENDING_APPROVAL');
  assert.deepEqual(blocked.actions, []);
  const overlapping = await report();
  await resolve(linked);
  assert.equal((await weeklyAlert(week)).isHardGate, true, 'all linked incidents need sign-off');
  const remaining = await api(admin, weeklyAction(id), { action: 'approve' }, 409);
  assert.ok(remaining.message.includes(overlapping.folio));
  assert.ok(!remaining.message.includes(linked.folio));
  await ack(overlapping);
  await resolve(overlapping);
  assert.equal((await weeklyAlert(week)).isHardGate, false);
  assert.equal((await api(admin, gantt)).constraints.find(c => c.id === constraintId).isHardGate, false);
  assert.deepEqual((await api(admin, gantt)).hseBlockedWbs, []);
  assert.equal(status(await api(admin, action, release)), 'LIBERADA');
  await api(admin, gantt + '/plans', { ...publication, expectedVersion: 1 });
  const moved = await upload('SEM-01', otherWbs);
  assert.equal(moved.alerts[0].constraintId, constraintId);
  await api(admin, weeklyAction(id), { action: 'approve' }, 409);
  // Keep the previous upload in a stale tab and move the constraint back to
  // the first task. Both snapshots need to reflect the live safety block.
  const returned = await upload('SEM-01', task.wbsCode);
  assert.equal(returned.alerts[0].constraintId, constraintId);
  const shifted = await report();
  assert.equal((await weeklyAlert(moved)).isHardGate, true);
  assert.equal((await weeklyAlert(returned)).isHardGate, true);
  const stale = await api(admin, weeklyAction(moved.alerts[0].id), { action: 'approve' }, 409);
  assert.ok(stale.message.includes(shifted.folio));
  await ack(shifted);
  await resolve(shifted);
  assert.equal((await weeklyAlert(moved)).isHardGate, false);
  await api(admin, weeklyAction(moved.alerts[0].id), { action: 'approve' }, 409);
  // Recording a manual estimate must not make an obsolete mapping valid again.
  const current = (await api(admin, gantt)).constraints.find(c => c.id === constraintId);
  await api(admin, gantt + '/constraints/' + constraintId + '/estimate', {
    wbsCode: task.wbsCode, slipDays: 2, evidence: 'Revisión en terreno', expectedUpdatedAt: current.updatedAt,
  });
  await api(admin, weeklyAction(moved.alerts[0].id), { action: 'approve' }, 409);
  await api(admin, weeklyAction(returned.alerts[0].id), { action: 'approve' });
  const denials = await db.auditLog.findMany({ where: {
    projectId, tenantId: admin.user.tenant.id, action: 'HSE_GATE_DENIED',
  }});
  assert.ok(denials.length >= 7);
  assert.ok(denials.every(row => row.entryHash && row.actorUserId && row.folio));
  for (const op of ['LOOKAHEAD_RELEASE', 'LOOKAHEAD_PLAN_CREATED', 'PLAN_PUBLISH', 'HSE_RESOLVE',
      'WEEKLY_ACTION', 'WEEKLY_REIMPORT', 'DECISION']) {
    assert.ok(denials.some(row => row.payloadJson.operation === op), 'missing denial for ' + op);
  }
  for (const hazard of [alert, linked]) {
    for (const operation of ['WEEKLY_REIMPORT', 'WEEKLY_ACTION']) {
      assert.ok(denials.some(({ payloadJson: p }) => p.operation === operation &&
        p.constraintId === constraintId && p.wbsCode === task.wbsCode && p.folios.includes(hazard.folio)));
    }
  }
  console.log('HSE gates · linked alerts, closure, permissions, reactivation, weekly actions, publication and denials passed');
} finally {
  await db.$disconnect();
}
