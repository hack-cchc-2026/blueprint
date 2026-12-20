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

test('el asistente presenta impacto marginal de la versión vigente y separa HSE, tareas sin datos y recepción', async t => {
  requests(t, () => ({
    ...project, scenario: {
      current: { version: 4 }, forecast: {}, delayDays: 2, totalClp: '3500000',
      unmodeledConstraintIds: ['unknown'],
      constraintImpacts: [{ constraintId: 'block', delayDays: 1, amountClp: '1200000', isCriticalPath: true }],
    },
    constraints: [
      { ...project.constraints[0], slipDays: 6, isHardGate: true },
      { ...project.constraints[0], id: 'unknown', slipKnown: false },
      { ...project.constraints[0], id: 'done', supplyState: 'RECEIVED' },
    ],
  }));
  const { text } = await prepare('planning_detail', context(), { view: 'trabas' });
  assert.match(text, /CPM v4/);
  assert.match(text, /Bloqueo HSE · Ruta crítica · Impacto marginal de 1 día · \$1\.200\.000 CLP/);
  assert.match(text, /Impacto CPM pendiente de cálculo/);
  assert.match(text, /Recibido, pendiente de verificación/);
  assert.doesNotMatch(text, /6 días|undefined/);
});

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

test('el asistente no ofrece publicar una Gantt bloqueada por seguridad', async t => {
  const calls = requests(t, () => ({ ...project, hseBlocks: ['HSE-007'] }));
  await assert.rejects(prepare('planning_publish', context(), { tasks: [{ wbs: 'B', durationDays: 4 }] }), /HSE-007/);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('la autorización semanal confirma la cantidad actual, no el saldo histórico de la alerta', async t => {
  const alert = { id: 'a', wbsCode: 'L-03', materialName: 'Acero', unit: 'kg', erpCheck: {},
    shortageQty: 20, liveShortageQty: 5, resolutionStatus: 'PENDING_APPROVAL' };
  const calls = requests(t, ({method}) => method === 'GET'
    ? [{ id: 'v1', planVersionNumber: 1, alerts: [alert] }] : { status: 'ok', detail: 'Autorizado' });
  const draft = await prepare('weekly_action', context(), { alert: 'L-03', action: 'approve' });
  assert.match(draft.text, /5 kg/);
  await draft.execute();
  assert.deepEqual(calls.at(-1).body, { action: 'approve', expectedShortageQty: 5 });
});

test('un bloqueo o cambio de saldo posterior a la vista previa invalida la autorización semanal', async t => {
  const alert = { id: 'a', wbsCode: 'L-03', materialName: 'Acero', unit: 'kg', erpCheck: {},
    shortageQty: 20, liveShortageQty: 5, resolutionStatus: 'PENDING_APPROVAL', isHardGate: false };
  const calls = requests(t, ({method}) => method === 'GET'
    ? [{ id: 'v1', planVersionNumber: 1, alerts: [alert] }] : { status: 'ok', detail: 'Autorizado' });
  const prepareApproval = () => prepare('weekly_action', context(), { alert: 'L-03', action: 'approve' });
  const first = await prepareApproval();
  alert.liveShortageQty = 2;
  await assert.rejects(first.execute(), /cambió/);
  const second = await prepareApproval();
  alert.isHardGate = true;
  await assert.rejects(second.execute(), /seguridad/);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('weekly import validates attachments, previews shortages, defaults to no automatic contact and blocks auditors', async t => {
  const calls = requests(t, ({url}) => url.endsWith('/review')
    ? [{ wbs: 'A', material: 'Acero', shortage: 5, unit: 'kg' }]
    : { planVersionNumber: 1, alertCount: 0, rowCount: 1 });
  await assert.rejects(prepare('weekly_upload', context('AUDITOR_ITO'), {}), /permiso/);
  await assert.rejects(prepare('weekly_upload', context(), {}), /CSV/);
  const file = new File(['WBS,Partida\nA,Base'], 'plan.csv');
  const draft = await prepare('weekly_upload', { ...context(), file }, {});
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/review'));
  assert.match(draft.text, /plan\.csv/);
  assert.match(draft.text, /Acero.*5 kg/);
  await draft.execute();
  assert.equal(calls.at(-1).body.get('autoDispatch'), 'false');
  assert.equal(calls.at(-1).body.get('file').name, 'plan.csv');
  const review = await prepare('weekly_upload', { ...context(), file }, { previewOnly: true });
  assert.equal(review.execute, undefined);
});

test('la estimación requiere una partida de la versión vigente, evidencia y confirmación', async t => {
  const detail = {
    ...project, decisions: [], current: { version: 2, tasks: [{ wbs: 'L-04', name: 'Radier' }] },
    constraints: [{ ...project.constraints[0], updatedAt: '2026-12-20T12:00:00.000Z' }],
  };
  const calls = requests(t, ({method}) => method === 'GET' ? detail : detail.constraints[0]);
  const args = { constraint: 'L-03', wbsCode: 'L-04', slipDays: 2, evidence: 'Proveedor confirma entrega el jueves' };
  await assert.rejects(prepare('planning_estimate', context('AUDITOR_ITO'), args), /permiso/);
  await assert.rejects(prepare('planning_estimate', context(), { ...args, evidence: ' ' }), /evidence/);
  await assert.rejects(prepare('planning_estimate', context(), { ...args, wbsCode: 'L-07' }), /partida/);
  const draft = await prepare('planning_estimate', context(), args);
  assert.match(draft.text, /Radier.*2 días/);
  assert.ok(calls.every(call => call.method === 'GET'));
  await draft.execute();
  assert.ok(calls.at(-1).url.endsWith('/constraints/block/estimate'));
  assert.deepEqual(calls.at(-1).body, {
    wbsCode: 'L-04', slipDays: 2, evidence: args.evidence, expectedUpdatedAt: detail.constraints[0].updatedAt,
  });
  detail.hseBlockedWbs = ['L-04'];
  await assert.rejects(prepare('planning_estimate', context(), args), /seguridad/);
  detail.hseBlockedWbs = [];
  detail.constraints[0].isHardGate = true;
  await assert.rejects(prepare('planning_estimate', context(), args), /seguridad/);
});

test('el seguimiento separa compromiso, cumplimiento del responsable y verificación de jefatura', async t => {
  const c = { ...project.constraints[0], supplyState: 'AUTHORIZED' };
  const task = { id: 'a', constraintId: c.id, status: 'PENDING', ownerRole: 'Adquisiciones', title: 'Recibir acero' };
  const detail = { ...project, constraints: [c], actionItems: [task] };
  const calls = requests(t, ({method}) => method === 'GET' ? detail : { folio: 'SEG-001' });
  const action = (role, action, extra = {}) => prepare('planning_follow_up', context(role), {
    task: 'L-03', action, evidence: 'Guía de despacho 21', ...extra,
  });
  const buyer = 'PROCUREMENT';
  await assert.rejects(action(buyer, 'complete'), /recepción/);
  await assert.rejects(action(buyer, 'commit'), /fecha/);
  const commit = await action(buyer, 'commit', { promisedDate: '2026-12-22' });
  assert.match(commit.text, /2026-12-22/);
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.match((await commit.execute()).text, /SEG-001/);
  assert.ok(calls.at(-1).url.endsWith('/tasks/a'));
  assert.equal(calls.at(-1).body.promisedDate, '2026-12-22');
  c.supplyState = 'RECEIVED';
  const complete = await action(buyer, 'complete');
  assert.match(complete.text, /pendiente de verificación/);
  await complete.execute();
  task.status = 'DONE';
  await assert.rejects(action(buyer, 'verify'), /permiso/);
  const verify = await action('SITE_CHIEF', 'verify');
  c.isHardGate = true;
  await assert.rejects(verify.execute(), /seguridad|cambió/);
  assert.equal(calls.filter(call => call.method === 'POST').length, 2);
  c.isHardGate = false;
  await (await action('SITE_CHIEF', 'verify')).execute();
  assert.deepEqual(calls.at(-1).body, { action: 'verify', evidence: 'Guía de despacho 21' });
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

test('HSE gates block publication, simulation and decisions before preview, including weekly dismissals', async t => {
  const gated = { ...project, hseBlocks: ['HSE-008'], constraints: [{ ...project.constraints[0], isHardGate: true }] };
  const weekly = { alerts: [{ id: 'a', wbsCode: 'SEM-01', constraintId: 'block', ganttWbs: 'L-03', erpCheck: {} }] };
  const calls = requests(t, ({ url }) => url.includes('/weekly/') ? [weekly] : gated);
  const summary = await prepare('planning_detail', context('AUDITOR_ITO'), { view: 'trabas' });
  assert.match(summary.text, /HSE-008/);
  assert.match(summary.text, /L-03.*[Bb]loqueo/);
  for (const [name, args] of [
    ['planning_publish', { tasks: [{ wbs: 'B', name: 'Muros', durationDays: 5 }] }],
    ['planning_simulate', option],
    ['planning_decide', { ...option, status: 'APPROVED' }],
    ['weekly_action', { alert: 'SEM-01', action: 'approve' }],
    ['weekly_action', { alert: 'SEM-01', action: 'dismiss' }],
  ]) await assert.rejects(prepare(name, context(), args), /bloque.*seguridad/i);
  weekly.alerts[0].constraintId = 'free';
  weekly.alerts[0].ganttWbs = 'B';
  gated.constraints.push({ id: 'free', wbsCode: 'B', isHardGate: false });
  assert.ok((await prepare('weekly_action', context(), { alert: 'SEM-01', action: 'approve' })).execute);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('a checklist-only incident identifies the affected Gantt task without a material shortage', async t => {
  const tasks = ['L-03', 'R-02'].map(wbs => ({ wbs, name: wbs, predecessors: [], durationDays: 2 }));
  requests(t, () => ({ ...project, current: { tasks }, constraints: [],
    hseBlocks: ['HSE-006'], hseBlockedWbs: ['R-02'] }));
  const read = await prepare('planning_detail', context('AUDITOR_ITO'), { view: 'gantt' });
  assert.match(read.text, /R-02.*bloqueada por seguridad/);
  assert.doesNotMatch(read.text, /L-03.*bloqueada/);
});

test('HSE report previews and confirmed payloads distinguish Gantt, checklist and unlinked reports', async t => {
  const item = { category: 'SEGURIDAD', approvalStatus: 'APPROVED', title: 'Andamio', id: 'check' };
  const plan = { projectId: p.id, tasks: [{ wbsCode: 'R', constraints: [item] }] };
  const calls = requests(t, ({ url, method, body }) => method === 'POST' ? { ...body, status: 'OPEN', folio: 'HSE-001' }
    : url.includes('/lookahead/') ? [plan] : project);
  const ctx = context('HSE_OFFICER');
  const base = { front: 'Norte', assignee: 'Alba', description: 'Riesgo' };
  for (const [link, label, constraintId, lookaheadConstraintId] of [
    [{ constraint: 'L-03' }, /Gantt.*L-03/, 'block', undefined],
    [{ task: 'R', restriction: 'Andamio' }, /[Cc]hecklist.*R.*Andamio/, undefined, 'check'],
    [{}, /Sin vínculo/, undefined, undefined],
  ]) {
    const draft = await prepare('hse_report', ctx, { ...base, ...link });
    assert.match(draft.text, label);
    const result = await draft.execute();
    assert.match(result.text, constraintId || lookaheadConstraintId ? /bloqueada/i : /Sin vínculo/);
    assert.equal(calls.at(-1).body.constraintId, constraintId);
    assert.equal(calls.at(-1).body.lookaheadConstraintId, lookaheadConstraintId);
  }
  await assert.rejects(prepare('hse_report', { ...ctx, message: 'Vincula la urgencia a la traba de Gantt L-03' }, base), /Gantt/);
  await assert.rejects(prepare('hse_report', { ...ctx, message: 'Vincúlala al checklist de R' }, { ...base, constraint: 'R' }), /checklist/);
  const hazard = 'Reporta riesgo asociado a una excavación sin protección desde hace tres semanas';
  assert.match((await prepare('hse_report', { ...ctx, message: hazard }, base)).text, /Sin vínculo/);
});

test('a linked urgency needs a site signer even for operations management', async t => {
  const alert = { id: 'a', folio: 'HSE-002', projectId: p.id, status: 'ACKNOWLEDGED', constraintId: 'block' };
  requests(t, () => [alert]);
  const args = { folio: alert.folio, reason: 'Se verificaron las barandas' };
  const manager = context('SITE_CHIEF', 'OPERATIONS_MANAGER');
  for (const role of [manager, context('AUDITOR_ITO', 'TENANT_ADMIN'), context('SITE_CHIEF')]) {
    await assert.rejects(prepare('hse_resolve', role, args), /permiso/);
  }
  for (const role of [context('HSE_OFFICER'), context('SITE_ADMIN')]) assert.ok((await prepare('hse_resolve', role, args)).execute);
  alert.constraintId = null;
  assert.ok((await prepare('hse_resolve', manager, args)).execute);
});

test('a renewed HSE lock takes precedence over a past release in the checklist', async t => {
  const item = { id: 'i', category: 'SEGURIDAD', title: 'Andamio', approvalStatus: 'APPROVED', releaseStatus: 'BLOQUEADA',
    automationLogs: [{ action: 'MARK_RELEASED', detail: 'Restricción marcada como liberada' }] };
  const task = { id: 't', wbsCode: 'R', name: 'Radier', constraints: [item], hseBlocks: ['HSE-008'] };
  const plan = { id: 'l', projectId: p.id, tasks: [task], hseBlocks: task.hseBlocks };
  requests(t, () => [plan]);
  const args = { task: 'R', restriction: item.title, action: 'MARK_RELEASED' };
  const read = await prepare('lookahead_list', context(), { task: 'R', status: 'bloqueada' });
  assert.match(read.text, /HSE-008/);
  assert.doesNotMatch(read.text, /marcada como liberada/);
  await assert.rejects(prepare('lookahead_demo', context(), {}), /HSE-008/);
  await assert.rejects(prepare('lookahead_unblock', context(), args), /HSE-008/);
  task.hseBlocks.length = 0;
  await assert.rejects(prepare('lookahead_unblock', context('SITE_CHIEF'), args), /Prevención/);
  assert.ok((await prepare('lookahead_unblock', context('HSE_OFFICER'), args)).execute);
});

test('offline planning commands retain money, WBS and literal incident text', () => {
  const match = (name, text) => byName.get(name).match(text, text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  assert.deepEqual(match('planning_simulate', 'Simula traba L-03 por $160.000 para recuperar 2 días'), { ...option, constraint: 'l-03' });
  assert.equal(match('planning_simulate', 'Simula traba L-03 por 2 días con costo de $160.000').costClp, '160000');
  assert.equal(match('planning_decide', 'Aprueba traba L-03 por 2 días'), undefined);
  assert.equal(match('planning_decide', 'Aprueba traba L-03 por 2 días con costo de 450 UF'), undefined);
  assert.equal(match('hse_resolve', 'Cierra HSE-001 por favor'), undefined);
  assert.deepEqual(match('hse_report', 'Reporta urgencia en P-01, frente Nivel 4, responsable Alba Sol: Riesgo de caída'), {
    project: 'P-01', front: 'Nivel 4', assignee: 'Alba Sol', description: 'Riesgo de caída',
  });
  assert.equal(match('planning_decide', '¿Se aprueba la traba L-03 por $160.000 y 2 días?'), undefined);
});

test('each planning tool has an offline example with valid arguments', () => {
  const examples = {
    planning_portfolio: 'Muéstrame el portafolio',
    planning_detail: 'Cuál es la ruta crítica',
    planning_estimate: 'Vincula la traba SEM-1 a la partida L-04 con 2 días de atraso: entrega confirmada para el jueves',
    planning_follow_up: 'Verifica la tarea L-04: acero revisado en bodega',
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
