// Run via stdin in the isolated QA api container, after seeding twice.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

assert.equal(process.env.NODE_ENV, 'test');
const password = 'Destraba2026!';
async function request(path, token, body, code = body ? 201 : 200, method = body ? 'POST' : 'GET') {
  const response = await fetch('http://web/api/v1/' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.ok([code].flat().includes(response.status), method + ' ' + path + ' ' + response.status + ' ' + data.message);
  return data;
}
assert.equal((await request('health')).demo, true);
const login = async email => (await request('auth/login', null, { email, password })).accessToken;
const ops = await login('gerencia@andes.cl');
const jefe = await login('jefe@andes.cl');
const puerto = await login('admin@litoral.cl');
const audit = await login('auditor@andes.cl');
const projects = await request('projects', ops);
assert.deepEqual(projects.map(p => p.code).sort(), ['CORD-01','PON-02']);
const north = projects.find(p => p.code === 'CORD-01').id;
const south = projects.find(p => p.code === 'PON-02').id;
assert.deepEqual((await request('projects', jefe)).map(p => p.id), [north]);
const coast = await request('projects', puerto);
assert.deepEqual(coast.map(p => p.code), ['PTO-01']);
const planning = id => 'planning/projects/' + id;
const plans = id => 'planning/projects/' + id + '/plans';
const norte = await request(planning(north), jefe);
assert.equal(norte.baseline.version, 1);
assert.equal(norte.current.version, 1);
assert.equal(norte.current.tasks.length, 4);
assert.equal(norte.current.ufRate.clpPerUf, '40000');
assert.equal(norte.accounts[0].committedClp, '18000000');
assert.equal(norte.canPublish, false);
await request(planning(south), jefe, undefined, 404);
await request(planning(north), puerto, undefined, 404);
await request(planning(coast[0].id), ops, undefined, 404);
await request(planning(north), null, undefined, 401);
await request(plans(north), audit, {}, 403);
await request(plans(north), ops, {}, 403);
for (const token of [audit, ops, jefe]) {
  await request(planning(north) + '/decisions', token, {}, 403);
}
await request('planning/weekly/alerts?projectId=' + south, jefe, undefined, 403);
await request('planning/weekly/alerts?projectId=' + north, puerto, undefined, 404);
await request('planning/weekly/upload', audit, {projectId:north}, 403);
assert.deepEqual((await request('planning/portfolio', jefe)).map(p => p.id), [north]);
assert.equal((await request('planning/portfolio', ops)).length, 2);
console.log('D03 · Seed, portfolio, project and tenant isolation, read-only roles passed');

const slug = 'qa-' + randomUUID();
const admin = (await request('auth/register-tenant', null, {
  companyName: 'Prueba D03', companySlug: slug, fullName: 'Admin Obra', email: slug + '@example.com', password,
})).accessToken;
const [project] = await request('projects', admin);
const id = project.id;
const read = () => request(planning(id), admin);
assert.equal((await read()).current, null);
assert.equal((await read()).canPublish, true);
const data = {
  expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate: '2027-01-12', valuationDate: '2027-01-13',
  siteFixedDailyClp: '9007199254740993', ufRate: { clpPerUf: '42999.1223456789', source: 'Prueba' },
  tasks: [{ wbs: '01', name: 'Cimientos', durationDays: 2, predecessors: [] }],
};
for (const extra of [
  { projectId: north }, { tasks: [{ ...data.tasks[0], plan: { connect: { projectId: north } } }] },
  { ufRate: { clpPerUf: '1.12345678901', source: 'Prueba' } }, { siteFixedDailyClp: '0.5' },
]) await request(plans(id), admin, { ...data, ...extra }, 422);
for (const tasks of [[...data.tasks, ...data.tasks], [{ ...data.tasks[0], predecessors: ['01'] }]]) {
  await request(plans(id), admin, { ...data, tasks }, 422);
}
assert.equal((await read()).baseline, null);
const publish = body => request(plans(id), admin, body, [201,409]);
const race = await Promise.all([publish(data), publish(data)]);
assert.equal(race.filter(r => r.statusCode === 409).length, 1);
const saved = await read();
assert.deepEqual(saved.baseline, saved.current);
assert.equal(saved.current.siteFixedDailyClp, data.siteFixedDailyClp);
assert.deepEqual(saved.current.ufRate, data.ufRate);
await request(plans(id), admin, { ...data, expectedVersion: 1, ufRate: null, siteFixedDailyClp: '42',
  tasks: [...data.tasks, { wbs: '02', name: 'Losa', durationDays: 4, predecessors: ['01'] }] });
const next = await read();
assert.deepEqual(next.baseline, saved.baseline);
assert.equal(next.current.ufRate, null);
assert.equal(next.current.version, 2);
assert.equal(next.current.tasks.length, 2);
assert.equal(next.current.siteFixedDailyClp, '42');
assert.equal(next.scenario.delayDays, 4);
assert.equal(next.scenario.totalClp, '168');
assert.equal(next.scenario.ufStatus, 'PENDING');
assert.equal(next.auditLogs.filter(log => log.action === 'PLAN_PUBLISHED' && log.entryHash).length, 2);
console.log('D03 · Atomic publication, concurrency, exact CLP and UF, immutable baseline passed');

const member = await request('users', admin, {
  fullName: 'Persona Temporal', email: 'user-' + slug + '@example.com', password,
  projectAssignments: [{ projectId: id, role: 'SITE_ADMIN' }],
});
const token = await login(member.email);
const change = body => request('users/' + member.id + '/roles', admin, body, 200, 'PATCH');
assert.equal((await request(planning(id), token)).canPublish, true);
await change({ projectAssignments: [{ projectId: id, role: 'AUDITOR_ITO' }] });
assert.equal((await request(planning(id), token)).canPublish, false);
await request(plans(id), token, { ...data, expectedVersion: 2 }, 403);
await request('users/' + member.id + '/roles', admin, { expectedRolesVersion: 1, projectAssignments: [] }, 409, 'PATCH');
assert.equal((await request(planning(id), token)).canPublish, false);
await change({ projectAssignments: [] });
await request(planning(id), token, undefined, 404);
assert.deepEqual(await request('projects', token), []);
assert.deepEqual(await request('users', token), []);
await change({ isActive: false });
await request(planning(id), token, undefined, 401);
console.log('D03 · Active session downgrade, revocation and deactivation passed');

const upload = new FormData();
upload.append('projectId', id);
upload.append('autoDispatch', 'false');
upload.append('file', new Blob([
  'WBS,Partida,Fecha_Inicio,Fecha_Fin,Duracion,Material,Cantidad_Requerida,Unidad,Responsable,atraso_dias\n',
  'ZZ,Sin referencia,2027-01-14,2027-01-17,4,Clavos,20,unidad,Jefe de Terreno,3\n',
  '02,Losa,2027-01-14,2027-01-17,4,Acero,20,unidad,Jefe de Terreno,3\n',
], {type: 'text/csv'}), 'qa.csv');
const response = await fetch('http://web/api/v1/planning/weekly/upload', {
  method: 'POST', headers: { Authorization: 'Bearer ' + admin }, body: upload,
});
assert.equal(response.status, 201);
const record = await response.json();
assert.equal(record.planVersionNumber, 3);
assert.equal((await read()).current.version, 2);
assert.equal((await request('planning/weekly/alerts', admin)).length, 1);
assert.ok(!(await request('planning/weekly/alerts', jefe)).some(u => u.projectId === id));
const before = await read();
const constraint = before.constraints.find(c => c.sourceRef === '02');
const unknown = before.constraints.find(c => c.sourceRef === 'ZZ');
assert.deepEqual(before.scenario.unmodeledConstraintIds, [unknown.id]);
assert.equal(constraint.planVersion, 2);
assert.equal(constraint.wbsCode,'02');
const revised = next.current.tasks.map(t => t.wbs === '02'
  ? {...t, earliestStart:'2027-01-' + (14 + constraint.slipDays)} : t);
await request(plans(id), admin, { ...data, expectedVersion: 2, tasks: revised });
const after = await read();
assert.equal(after.constraints.find(c => c.id === constraint.id).planVersion,2);
assert.equal(after.scenario.delayDays, before.scenario.delayDays);
await request(planning(id) + '/simulate',admin,{constraintId:constraint.id, costClp:'0', recoverDays:1},[200,201]);
const alertAction = 'planning/weekly/alerts/' + record.alerts.find(a => a.wbsCode === '02').id + '/action';
const chief = await request('users', admin, {
  fullName:'Jefe temporal', email:'chief-' + slug + '@example.com', password,
  projectAssignments:[{projectId:id,role:'SITE_CHIEF'}],
});
const chiefToken = await login(chief.email);
await request(alertAction, chiefToken, {action:'approve'},403);
await request(alertAction, chiefToken, {action:'dismiss'},403);
await request(alertAction, admin, {action:'approve'});
await request(alertAction, admin, {action:'approve'},409);
assert.equal((await read()).current.version, 4);
console.log('D03 · Weekly import and revision share a sequence without replacing the base');
