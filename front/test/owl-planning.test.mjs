import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundle } from '../scripts/assistant-catalog.mjs';

Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } });
const { byName, tools } = await bundle('catalog');

const p = { id: 'obra1', code: 'P-01', name: 'Torre del parque' };
const projectRoles = role => [{ role, projectId: p.id }];
function context(role = 'SITE_ADMIN', tenantRole = 'MEMBER') {
  return {
    signal: new AbortController().signal,
    project: () => p,
    user: { id: 'u', tenantRole, projectRoles: projectRoles(role) },
    users: [{ id: 'u', fullName: 'Alba Sol', email: 'alba@example.com', projectRoles: projectRoles(role), isActive: true }],
  };
}
function requests(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const info = {
      url, method: init.method || 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    };
    calls.push(info);
    return Response.json(respond(info));
  });
  return calls;
}
const prepare = (name, ctx, args) => byName.get(name).prepare(ctx, args);
const option = { constraint: 'L-03', costClp: '160000', recoverDays: 2 };
const project = {
  ...p, revision: 'rev', canDecide: true, canPublish: true,
  constraints: [{ id: 'block', wbsCode: 'L-03', taskName: 'Losa', cause: 'Sin acero', status: 'OPEN' }],
};

test('site approval requires a project role, binds the scenario and delays the write until confirmation', async t => {
  const calls = requests(t, ({ url }) => {
    if (url.endsWith('/simulate')) return {
      revision: 'rev', scenario: {
        forecast: {}, withoutAction: { delayDays: 3, totalClp: '500000' }, delayDays: 1, totalClp: '220000', projectedBenefitClp: '280000',
      }
    };
    if (url.endsWith('/decisions')) return { receipt: { folio: 'DEC-001' } };
    return project;
  });
  const args = { ...option, status: 'APPROVED' };
  await assert.rejects(prepare('planning_decide', context('AUDITOR_ITO', 'TENANT_ADMIN'), args), /permiso/);
  assert.equal(calls.length, 0);
  const result = await prepare('planning_decide', context(), args);
  assert.equal(calls.length, 2);
  assert.match(result.text, /160\.000 CLP/);
  assert.match(result.text, /avisos/);
  assert.match((await result.execute()).text, /DEC-001/);
  const last = calls.at(-1);
  assert.equal(last.url, '/api/v1/planning/projects/obra1/decisions');
  assert.equal(last.body.expectedRevision, 'rev');
  assert.ok(last.body.idempotencyKey);
  assert.equal(last.body.constraintId, 'block');
});

test('simulation stays read-only for an auditor and rejects a stale projection', async t => {
  let revision = 'rev';
  const calls = requests(t, ({ url }) => url.endsWith('/simulate') ? {
    revision, scenario: {
      forecast: {}, withoutAction: { delayDays: 3, totalClp: '500000' }, delayDays: 1, totalClp: '220000', projectedBenefitClp: '280000',
    }
  } : project);
  const result = await prepare('planning_simulate', context('AUDITOR_ITO'), option);
  assert.equal(result.execute, undefined);
  assert.equal(result.path, '/obras/obra1/decisiones/block');
  revision = 'new';
  await assert.rejects(prepare('planning_decide', context(), { ...option, status: 'REJECTED' }), /cambió/);
  assert.ok(calls.every(call => !call.url.endsWith('/decisions')));
});

test('Gantt changes preserve other tasks, progress, same-day dependencies and version', async t => {
  const progress = { actualStart: '2026-10-01', actualEndExclusive: '2026-10-03' };
  const current = {
    version: 5, startDate: '2026-10-01', valuationDate: '2026-10-03', siteFixedDailyClp: '30000', ufRate: null,
    tasks: [
      { wbs: 'A', durationDays: 2, name: 'Base', predecessors: [], progress },
      { wbs: 'B', durationDays: 3, name: 'Losa', predecessors: ['A'], sameDayPredecessors: ['A'] },
    ],
  };
  const calls = requests(t, ({ method }) => method === 'GET' ? { ...project, current } : { version: 6 });
  const preview = await prepare('planning_publish', context(), { tasks: [{ wbs: 'B', durationDays: 5 }] });
  assert.equal(calls.length, 1);
  assert.match(preview.text, /Losa · 5 días/);
  await preview.execute();
  const body = calls.at(-1).body;
  assert.equal(body.expectedVersion, 5);
  assert.deepEqual(body.tasks[0].progress, progress);
  assert.deepEqual(body.tasks[1].sameDayPredecessors, ['A']);
  assert.equal(body.tasks[1].durationDays, 5);
});

test('weekly import validates attachments, defaults to no automatic contact and blocks auditors', async t => {
  const calls = requests(t, () => ({ planVersionNumber: 1, alertCount: 0, rowCount: 1 }));
  await assert.rejects(prepare('weekly_upload', context('AUDITOR_ITO'), {}), /permiso/);
  await assert.rejects(prepare('weekly_upload', context(), {}), /CSV/);
  const file = new File(['WBS,Partida\nA,Base'], 'plan.csv');
  const draft = await prepare('weekly_upload', { ...context(), file }, {});
  assert.equal(calls.length, 0);
  assert.match(draft.text, /plan\.csv/);
  await draft.execute();
  assert.equal(calls[0].body.get('autoDispatch'), 'false');
  assert.equal(calls[0].body.get('file').name, 'plan.csv');
});

test('lookahead revalidates the reviewed plan before a mutation', async t => {
  let version = 1;
  const calls = requests(t, () => [{ projectId: p.id, version, id: 'plan', tasks: [{ id: 'task', name: 'Radier', wbsCode: 'R' }] }]);
  const preview = await prepare('lookahead_add', context('SITE_CHIEF'), { task: 'R', category: 'SEGURIDAD', title: 'Revisar andamio' });
  version++;
  await assert.rejects(preview.execute(), /Cambió/);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('HSE assignee can acknowledge but only an authorized manager can close', async t => {
  const alert = { id: 'alert', projectId: p.id, projectName: p.name, assigneeId: 'u', folio: 'HSE-001', status: 'OPEN' };
  const calls = requests(t, ({ method }) => method === 'GET' ? [alert] : { ...alert, status: 'ACKNOWLEDGED' });
  const ctx = context('FIELD_CHIEF');
  const draft = await prepare('hse_acknowledge', ctx, { folio: 'HSE-001' });
  assert.equal(calls.length, 1);
  await draft.execute();
  assert.equal(calls.at(-1).url, '/api/v1/events/hse/alert/ack');
  alert.status = 'ACKNOWLEDGED';
  await assert.rejects(prepare('hse_resolve', ctx, { folio: 'HSE-001', reason: 'Reparado' }), /permiso/);
  await assert.rejects(prepare('hse_report', ctx, { front: 'A', description: 'Riesgo', assignee: 'Alba' }), /permiso/);
  const report = await prepare('hse_report', context('HSE_OFFICER'), { front: 'A', description: 'Riesgo', assignee: 'Alba' });
  assert.match(report.text, /Alba Sol/);
  assert.equal(calls.filter(c => c.method !== 'GET').length, 1);
});

test('offline planning commands retain money, WBS and literal incident text', () => {
  const match = (name, text) => byName.get(name).match(text, text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  assert.deepEqual(match('planning_simulate', 'Simula traba L-03 por $160.000 para recuperar 2 días'), { ...option, constraint: 'l-03' });
  assert.equal(match('planning_simulate', 'Simula traba L-03 por 2 días con costo de $160.000').costClp, '160000');
  assert.equal(match('planning_decide', 'Aprueba traba L-03 por 2 días'), undefined);
  assert.equal(match('planning_decide', 'Aprueba traba L-03 por 2 días con costo de 450 UF'), undefined);
  assert.deepEqual(match('hse_report', 'Reporta urgencia en P-01, frente Nivel 4, responsable Alba Sol: Riesgo de caída'), {
    project: 'P-01', front: 'Nivel 4', assignee: 'Alba Sol', description: 'Riesgo de caída',
  });
  assert.equal(match('planning_decide', '¿Se aprueba la traba L-03 por $160.000 y 2 días?'), undefined);
});

test('each planning tool has an offline example with valid arguments', () => {
  const examples = {
    planning_portfolio: 'Muéstrame el portafolio',
    planning_detail: 'Cuál es la ruta crítica',
    planning_simulate: 'Simula traba L-03 por $160.000 para recuperar 2 días',
    planning_decide: 'Aprueba traba L-03 por $160.000 para recuperar 2 días',
    planning_publish: 'Publica una revisión de la Gantt en P-01, partida L-03 a 5 días',
    lookahead_list: 'Muestra el plan de tres semanas',
    lookahead_templates: 'Lista plantillas de restricciones',
    lookahead_demo: 'Carga la demo de baño',
    lookahead_upload: 'Sube mi plan de tres semanas',
    lookahead_mode: 'Cambia la partida L-03 a subcontratista',
    lookahead_suggest: 'Sugiere restricciones para la partida L-03',
    lookahead_add: 'Agrega una restricción de seguridad a la partida L-03: Barandas',
    lookahead_review: 'Aprueba la sugerencia Barandas de la partida L-03',
    lookahead_unblock: 'Libera la restricción Barandas de la partida L-03',
    weekly_alerts: 'Muestra las alertas preventivas',
    weekly_upload: 'Sube el plan semanal',
    weekly_action: 'Descarta la alerta semanal de la partida L-03',
    hse_alerts: 'Lista las alertas de seguridad',
    hse_report: 'Reporta urgencia en P-01, frente Nivel 4, responsable Alba Sol: Riesgo de caída',
    hse_acknowledge: 'Acusa recibo de HSE-001',
    hse_resolve: 'Resuelve HSE-001 por instalación de barandas',
  };
  for (const [name, entry] of byName) {
    if (!/^(planning|lookahead|weekly|hse)_/.test(name)) continue;
    const raw = examples[name];
    const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const match = tools.find(t => t.match?.(raw, normalized));
    assert.equal(match?.name, name, raw);
    entry.schema.parse(entry.match(raw, normalized));
  }
});

test('HSE rejects duplicate folios until a site is selected', async t => {
  const alert = { id: 'first', projectId: p.id, projectName: p.name, folio: 'HSE-001', status: 'OPEN' };
  const calls = requests(t, () => [alert, { ...alert, id: 'second', projectId: 'p2', projectName: 'Costanera' }]);
  const ctx = context('SITE_CHIEF', 'OPERATIONS_MANAGER');
  await assert.rejects(prepare('hse_acknowledge', ctx, { folio: alert.folio }), /detalle/);
  const preview = await prepare('hse_acknowledge', { ...ctx, current: p }, { folio: alert.folio });
  assert.match(preview.text, /Torre del parque/);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('a suggested contact cannot switch from simulation to real delivery before execution', async t => {
  const plan = {
    projectId: p.id, id: 'plan', tasks: [{
      id: 'task', wbsCode: 'A', name: 'Radier', constraints: [{
        id: 'item', title: 'Cemento', category: 'MATERIALES', approvalStatus: 'APPROVED', releaseStatus: 'BLOQUEADA',
      }],
    }]
  };
  let mode = 'sim';
  const calls = requests(t, ({ url }) => url.endsWith('/voice/status') ? { canCall: true, transportMode: mode } : [plan]);
  const options = { task: 'A', restriction: 'Cemento', action: 'CALL_SUPPLIER' };
  const draft = await prepare('lookahead_unblock', context(), options);
  assert.match(draft.text, /Simulación/);
  mode = 'real';
  await assert.rejects(draft.execute(), /modo/);
  assert.ok(calls.every(c => c.method === 'GET'));
});
