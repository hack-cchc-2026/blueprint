// Disposable Compose stack only. Exercise the real API and Postgres, never real channels.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@destraba/database';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(process.env.DATABASE_URL, 'postgresql://qa:fixture@db:5432/qa');
assert.equal(process.env.OPENAI_BASE_URL, 'http://model:3900/v1');
assert.ok(!process.env.TWILIO_ACCOUNT_SID && !process.env.RESEND_API_KEY);
const db = new PrismaClient();
const tag = randomUUID().slice(0, 8);
const password = 'Destraba2026!';
let token;
async function request(path, body, method = body ? 'POST' : 'GET', status = method === 'POST' ? 201 : 200) {
  const file = body instanceof FormData;
  const response = await fetch('http://localhost:3000/api/v1/' + path, {
    method, signal: AbortSignal.timeout(30000),
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(!file && { 'content-type': 'application/json' }) },
    body: file ? body : JSON.stringify(body),
  });
  const json = await response.json();
  assert.equal(response.status, status, path + ' ' + json.message);
  return json;
}
const base = 'planning/lookahead/';
try {
  const admin = await request('auth/login', { email: 'admin@andes.cl', password });
  token = admin.accessToken;
  const { id: projectId } = await request('projects', { name: 'Plan QA ' + tag, code: 'LA-' + tag });
  const tenantId = admin.user.tenant.id;
  const scope = { tenantId, projectId };
  await request('users', { fullName: 'Responsable QA', email: 'la-' + tag + '@example.test', password,
    projectAssignments: [{ projectId, role: 'FIELD_CHIEF' }], phone: '+56900000004' });
  for (const code of ['TA', 'TB']) {
    await request('projects/' + projectId + '/buildings', { name: 'Torre ' + code, code, floors: 4 });
  }
  const [a, b] = await db.projectBuilding.findMany({ where: scope, orderBy: {code:'asc'} });
  const upload = (id, first = 21, status = 201) => {
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('buildingId', id);
    form.set('startDate', '2026-07-20');
    const data = ['semana,wbs,tarea,modalidad,material,cantidad,unidad',
      first + ',QA-01,Preparar moldaje,Por la casa,Tabla QA,12,unidad',
      '22,QA-02,Retiro de moldaje,Por la casa,,,',
      '24,QA-04,Verificar sellos,Por la casa,,,'];
    form.set('file', new Blob([data.join('\n')]), 'programa.csv');
    return request(base + 'upload', form, 'POST', status);
  };
  await upload(a.id, 54, 400);
  await upload('wrong-building', 21, 400);
  const first = await upload(a.id);
  assert.deepEqual([first.startWeekNumber,first.endWeekNumber,first.horizonWeeks],[21,24,4]);
  assert.equal(first.tasks[2].plannedStart, '2026-08-10');
  const current = await upload(a.id);
  const other = await upload(b.id);
  const plans = base + 'plans?projectId=' + projectId;
  assert.equal((await request(plans + '&buildingId=' + a.id)).length, 2);
  assert.equal((await request(plans + '&buildingId=' + b.id)).length, 1);
  const route = base + 'plans/' + first.id;
  const task = route + '/tasks/' + first.tasks[0].id;
  const aut = task + '/automations/' + first.tasks[0].automations[0].id;
  await request(aut, { objectivePrompt: '¿Está el moldaje disponible?' }, 'PATCH');
  const enabled = first.tasks.flatMap(t => t.automations.filter(a => a.enabled).map(a => a.id)).sort();
  assert.ok(enabled.length > 0);
  const responses = await Promise.all([1,2].map(() => request(route + '/activate', {transportMode:'sim'})));
  assert.deepEqual(responses.map(r => r.launchedCount).sort(), [0, enabled.length]);
  const missions = await db.agentMission.findMany({where: {...scope, lookaheadPlanId: first.id}, include: { attempts: true }});
  assert.deepEqual(missions.map(m => m.entityId).sort(), enabled);
  assert.ok(missions.some(m => m.objectivePrompt === '¿Está el moldaje disponible?'));
  for (const mission of missions) {
    assert.equal(mission.targetPhone, '+56900000004');
    assert.equal(mission.targetRole, 'FIELD_CHIEF');
    assert.equal(mission.simulated, true);
    assert.equal(mission.ruleId, null);
    assert.deepEqual(mission.attempts.map(a => a.status), ['WAITING_REPLY']);
  }
  await request(task + '/completion', {completionStatus:'DELAYED', delayReason:'Reprogramación QA', moveToNextWeek:true}, 'PATCH');
  for (const expected of [1, 0]) assert.equal((await request(route + '/checkin', { week: 1 })).launchedCount, expected);
  const control = await request(base + 'control?projectId=' + projectId + '&planId=' + first.id + '&buildingId=' + a.id);
  assert.equal(control.weeklyProgress.length, 4);
  assert.equal(control.weeklyCheckins.length, 1);
  assert.equal(control.financialImpact.delayedTasksCount, 1);
  assert.deepEqual((await request(plans)).map(p => p.id), [other.id, current.id]);
  console.log('PASS Lookahead · weeks 21–24, building history, concurrent activation, simulated receipt, reprogramming and weekly check-in');
} finally { await db.$disconnect(); }
