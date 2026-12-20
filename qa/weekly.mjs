// Run via `docker compose ... exec -T api node --input-type=module < qa/weekly.mjs` on the isolated QA stack.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
const { PrismaClient } = createRequire(import.meta.url)('@prisma/client');
const db = new PrismaClient();
const suffix = randomUUID();
const password = 'Test-weekly-2026';
async function request(url, session, body, status = body ? 201 : 200, method = body ? 'POST' : 'GET') {
  const form = body instanceof FormData;
  const response = await fetch('http://web/api/v1/' + url, {
    method, headers: {
      ...(!form && { 'Content-Type': 'application/json' }),
      ...(session && { Authorization: 'Bearer ' + session.accessToken }),
    },
    body: form ? body : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  assert.equal(response.status, status, method + ' ' + url + ' returned ' + response.status + ' ' + data.message);
  return data;
}

try {
  const admin = await request('auth/register-tenant', null, {
    companyName: 'QA semanal', companySlug: 'ws-' + suffix, fullName: 'QA administrador',
    email: suffix + '@example.test', password,
  });
  const [project] = await request('projects', admin);
  const scope = { projectId: project.id, tenantId: admin.user.tenant.id };
  const detail = 'planning/projects/' + project.id;
  const plan = {
    expectedVersion: 0, startDate: '2026-12-14', valuationDate: '2026-12-14',
    calendar: 'CALENDAR_DAYS', siteFixedDailyClp: '1200000', ufRate: null,
    tasks: [
      { wbs: 'A', name: 'Muro', durationDays: 2, predecessors: [] },
      { wbs: 'B', name: 'Losa', durationDays: 3, predecessors: ['A'] },
      { wbs: 'D', name: 'Recepción', durationDays: 2, predecessors: ['B'], earliestStart: '2026-12-21' },
    ],
  };
  await request(detail + '/plans', admin, plan);
  assert.equal((await request(detail, admin)).scenario.baseline.lastWorkDay, '2026-12-22');
  await request(detail + '/plans', admin, { ...plan, expectedVersion: 1, tasks: [
    ...plan.tasks, { wbs: 'E', name: 'Entrega', durationDays: 1, predecessors: ['D'], sameDayPredecessors: ['D'] },
  ] });
  const revised = await request(detail, admin);
  assert.deepEqual(revised.current.tasks.find(t => t.wbs === 'E').sameDayPredecessors, ['D']);
  assert.equal(revised.scenario.forecast.lastWorkDay, '2026-12-22');

  const { id: resourceId } = await db.resourceItem.create({ data: {
    ...scope, sku: 'ACERO-01', name: 'Fierro', resourceType: 'MATERIAL', unit: 'kg',
  } });
  await db.inventoryStock.create({ data: { ...scope, resourceId, onHandQty: 100, availableQty: 100 } });
  const upload = (lines, status = 201, auto = false, user = admin) => {
    const form = new FormData();
    form.set('projectId', project.id);
    if (auto !== null) form.set('autoDispatch', String(auto));
    form.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,gantt_ref\n', lines]), 'prueba.csv');
    return request('planning/weekly/upload', user, form, status);
  };
  const row = (id, qty, unit = 'kg', date = '2026-12-15') => [id, 'Instalación ' + id, date, 'Fierro', qty, unit, 'B'].join(',');
  const valid = row('UNO', 120);
  for (const invalid of [valid, row('DOS', 20, 'kg', '2026-13-45'), row('OTRO', 20, 'lt')]) {
    await upload(valid + '\n' + invalid, 400);
  }
  assert.equal(await db.planVersion.count({ where: { ...scope, kind: 'WEEKLY_UPLOAD' } }), 0);
  assert.equal(await db.planningConstraint.count({ where: scope }), 0);
  assert.equal(await db.auditLog.count({ where: { ...scope, action:'WEEKLY_PLAN_UPLOADED' } }), 0);
  assert.deepEqual(await request('planning/weekly/alerts', admin), []);
  console.log('Weekly · baseline, revision, invalid dates, duplicate WBS and atomic unit rejection passed');

  const warehouse = await request('users', admin, {
    email: 'store-' + suffix + '@example.test', fullName: 'QA bodega', phone: '+56900000000', password,
    projectAssignments: [{ projectId: project.id, role: 'WAREHOUSE_KEEPER' }],
  });
  await request('automations', admin, {
    name: 'Crear tarea para faltante', projectId: project.id, enabled: true, respectWorkingHours: false,
    trigger: { id: 'weekly', type: 'WEEKLY_PLAN_SHORTAGE', params: {} },
    actions: [{ id: 'task', type: 'CREATE_ACTION_ITEM', params: { titleTemplate: 'QA {{partida}}' } }],
  });
  const recipients = 'planning/weekly/recipients?projectId=' + project.id;
  assert.deepEqual(await request(recipients, admin), { contacts:[], rules:['Crear tarea para faltante'] });
  const review = new FormData();
  review.set('projectId', project.id);
  review.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,gantt_ref\n', valid]), 'prueba.csv');
  const [preview] = await request('planning/weekly/review', admin, review);
  assert.equal(preview.shortage,20);
  assert.equal(await db.planningConstraint.count({ where:scope }),0);
  const defaultOff = await upload(row('TRES', 1, 'ton'),201,null);
  assert.equal(defaultOff.alerts[0].notificationNote,undefined);
  assert.equal(await db.actionItem.count({ where:scope }),0);
  const first = await upload(row('DOS', 60, 'kg', '2026-12-16') + '\n' + row('UNO', 0.06, 'ton'), 201, true);
  assert.equal(first.alertCount, 1);
  const a = first.alerts[0];
  assert.deepEqual([a.wbsCode, a.taskName, a.requiredQty, a.availableQty, a.shortageQty, a.unit],
    ['DOS','Instalación DOS',60,40,20,'kg']);
  assert.deepEqual(a.actions, []);
  assert.match(a.notificationNote, /reglas/i);

  const change = enabled => request('users/' + warehouse.id + '/notifications', admin,
    { rules:[{ eventType: 'STOCK_SHORTAGE', channel: 'CALL', enabled }] }, 200, 'PATCH');
  await change(true);
  await change(false);
  const next = await upload(row('TRES', 1, 'ton'), 201, true);
  assert.equal(next.alerts[0].shortageQty, 900);
  assert.deepEqual(next.alerts[0].actions, []);
  assert.match(next.alerts[0].notificationNote, /desactivadas/i);
  assert.equal(next.alerts[0].constraintId,defaultOff.alerts[0].constraintId);
  const replay = await upload(row('TRES', 1, 'ton'), 201, true);
  assert.match(replay.alerts[0].notificationNote,/omitió el reenvío/);
  assert.deepEqual(replay.alerts[0].actions,[]);
  const tasks = await db.actionItem.findMany({ where: scope, select: { title:true } });
  assert.deepEqual(tasks.map(t => t.title).sort(), ['QA B · Instalación DOS','QA B · Instalación TRES']);
  assert.equal(await db.inventoryStock.count({ where: { ...scope, availableQty:100 } }), 1);
  console.log('Weekly · allocation, unit conversions, no fallback and scoped shortage callbacks passed');

  const second = await request('projects', admin, { code:'QA-2', name:'Obra secundaria' });
  const staff = async (projectId, role) => {
    const email = role + '-' + suffix + '@example.test';
    await request('users',admin,{ email,password,fullName: 'QA usuario',projectAssignments:[{projectId,role}] });
    return request('auth/login',null,{email,password});
  };
  const operator = await staff(project.id,'FIELD_CHIEF');
  await upload(valid,403,true,operator);
  await request(recipients,operator,undefined,403);
  await request('planning/weekly/alerts/'+a.id+'/action',operator,{ action:'call_manager' },403);
  const viewer = await staff(second.id, 'OPERATOR');
  const audit = await staff(project.id, 'AUDITOR_ITO');
  assert.deepEqual(await request('planning/weekly/alerts?projectId=' + second.id, admin), []);
  assert.deepEqual(await request('planning/weekly/alerts', viewer), []);
  const action = 'planning/weekly/alerts/' + a.id + '/action';
  for (const user of [viewer,audit]) {
    await upload(valid, 403, false, user);
    await request(action, user, { action:'approve' }, 403);
  }
  await request(action, admin, { action:'approve' });
  await request(action, admin, { action:'approve' }, 409);
  await request(action, admin, { action:'dismiss' }, 409);
  assert.equal(await db.actionItem.count({ where: scope }), 3);

  const foreign = await request('auth/login', null, { email:'admin@litoral.cl', password:'Destraba2026!' });
  await request('planning/weekly/alerts?projectId=' + project.id, foreign, undefined, 404);
  await request(action, foreign, { action:'approve' }, 404);
  await upload(valid, 404, false, foreign);

  const previous = await upload(row('OTRA', 120));
  const amended = await upload(row('OTRA', 140));
  assert.equal(previous.alerts[0].constraintId, amended.alerts[0].constraintId);
  const decide = alert => 'planning/weekly/alerts/' + alert.id + '/action';
  await request(decide(previous.alerts[0]), admin, { action:'approve' }, 409);
  await request(decide(amended.alerts[0]), admin, { action:'dismiss' });
  assert.equal(await db.actionItem.count({ where: scope }), 3);
  const dismissed = await upload(row('OTRA',140),201,true);
  assert.equal(dismissed.alerts[0].constraintId,amended.alerts[0].constraintId);
  assert.equal(dismissed.alerts[0].resolutionStatus,'DISMISSED');
  assert.deepEqual(dismissed.alerts[0].actions,[]);
  assert.equal(await db.actionItem.count({ where: scope }), 3);
  const corrected = new FormData();
  corrected.set('projectId',project.id);
  corrected.set('file', new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,gantt_ref,atraso_dias\n',
    row('UNO',60)+',0\n'+row('DOS',60,'kg','2026-12-16')+',3']), 'correccion.csv');
  const correctedWeek = await request('planning/weekly/upload',admin,corrected);
  assert.equal(correctedWeek.alerts[0].constraintId,a.constraintId);
  const correctedDemand = await db.planningConstraint.findUniqueOrThrow({where:{id:a.constraintId}});
  assert.deepEqual([correctedDemand.slipKnown,correctedDemand.slipDays,correctedDemand.supplyState],[true,3,'AUTHORIZED']);
  console.log('Weekly · tenant/project permissions, stale edits and duplicate approval passed');

  await change(true);
  await db.user.update({ where:{id:warehouse.id}, data:{isActive:false} });
  const suppressed = await upload(row('INACTIVO', 200), 201, true);
  assert.deepEqual(suppressed.alerts[0].actions, []);
  assert.match(suppressed.alerts[0].notificationNote, /destinatarios/i);
  assert.equal((await request('voice/status', admin)).phoneNumber, null);
  await db.user.update({ where:{id:warehouse.id}, data:{isActive:true} });
  const failed = await upload(row('PROVEEDOR', 200), 201, true);
  assert.deepEqual(failed.alerts[0].actions.map(a => a.status), ['error']);
  assert.equal(failed.alerts[0].notificationNote, undefined);

  const padding = '\n'.repeat(1100000);
  const large = await upload(row('GRANDE', 10) + padding);
  assert.equal(large.alertCount, 0);
  assert.equal(large.rowCount, 1);
  await db.project.update({ where:{id:project.id}, data:{status:'ARCHIVED'} });
  assert.deepEqual(await request('planning/weekly/alerts', admin), []);
  await request('planning/weekly/alerts?projectId=' + project.id, admin, undefined, 404);
  await request(decide(failed.alerts[0]), admin, { action:'approve' }, 403);
  console.log('Weekly · recipient eligibility, unconfigured provider, 1.1 MB upload via nginx and archived site passed');
} finally {
  await db.$disconnect();
}
