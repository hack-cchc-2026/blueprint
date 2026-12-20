const test = require('node:test');
const assert = require('node:assert/strict');
const { EventsController } = require('../api/dist/governance/events.controller');
const { RealtimeEventsService } = require('../api/dist/governance/realtime-events.service');

const reporter = {
  tenantId: 'andes', tenantRole: 'MEMBER', userId: 'marcela', fullName: 'Marcela',
  email: 'marcela@example.test', rolesVersion: 1, projectRoles: [{ projectId: 'north', role: 'HSE_OFFICER' }],
};
const body = { projectId: 'north', front: 'Piso 3', description: 'Baranda suelta', assigneeId: 'lead', requestId: 'qa-1234' };

test('HSE links by explicit Gantt reference or constraint, including other restrictions on the same work front', () => {
  const { withHseGates } = require('../api/dist/governance/hse-gates');
  const constraints = [
    { id: 'stock', wbsCode: 'A-01' }, { id: 'trade', wbsCode: 'A-01' }, { id: 'other', wbsCode: 'B-01' },
  ];
  const checklist = { tasks: [{ wbsCode: 'B-01', ganttRef: 'A-01', constraints: [{ id: 'barrier' }] }] };
  const flags = alerts => withHseGates(constraints, alerts, checklist).map(c => c.isHardGate);
  assert.deepEqual(flags([{ lookaheadConstraintId: 'barrier', status: 'ACKNOWLEDGED' }]), [true, true, false]);
  assert.deepEqual(flags([{ constraintId: 'trade', status: 'OPEN' }]), [true, true, false]);
  assert.deepEqual(flags([{ constraintId: 'trade', status: 'RESOLVED' }, { status: 'OPEN' }]), [false, false, false]);
});

function setup() {
  const alerts = [], audits = [], seen = [];
  let committed = false;
  const tx = {
    auditCounter: { upsert: async () => ({ sequence: 1 }) },
    project: { findFirst: async ({ where }) => where.id === 'north' && where.tenantId === 'andes' ? { name: 'Norte' } : null },
    user: { findFirst: async ({ where }) => where.id === 'lead' ? { id: 'lead', fullName: 'Jefa' } : null },
    planningConstraint: { findFirst: async () => null },
    hseAlert: {
      findFirst: async ({ where }) => alerts.find(a => a.tenantId === where.tenantId && (where.id ? a.id === where.id : a.requestId === where.requestId)),
      findMany: async ({ where }) => alerts.filter(a => a.tenantId === where.tenantId &&
        (where.status.not ? a.status !== where.status.not : a.status === where.status)),
      create: async ({ data }) => {
        const row = { ...data, id: 'alert', createdAt: new Date(), status: 'OPEN' };
        alerts.push(row);
        return row;
      },
      updateMany: async ({ where, data }) => {
        const row = alerts.find(a => a.id === where.id && a.status === where.status);
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      },
    },
  };
  const db = { ...tx, $transaction: async fn => {
    committed = false;
    const result = await fn(tx);
    committed = true;
    return result;
  }};
  const governance = { appendAuditEntry: async (_, input) => {
    audits.push(input);
    return { folio: 'HSE-00' + audits.length };
  }};
  function restart() {
    const events = new RealtimeEventsService();
    events.streamForTenant('andes').subscribe(({ data }) => seen.push([data.type, committed]));
    const { HseAlertsService } = require('../api/dist/governance/hse-alerts.service');
    return new HseAlertsService(db, governance, events);
  }
  return { restart, seen, audits, tx };
}

test('linked sign-off rechecks current membership under the project lock and audits a stale role', async () => {
  const { restart, seen, audits, tx } = setup();
  tx.planningConstraint.findFirst = async () => ({ id: 'barrier' });
  tx.planningConstraint.findMany = async () => [{ id: 'barrier', wbsCode: 'A-01' }];
  tx.planningConstraint.updateManyAndReturn = async ({ where }) => {
    assert.equal(where.wbsCode, 'A-01');
    assert.equal(where.supplyState, 'RECEIVED');
    return [{ id: 'covered' }];
  };
  const hse = restart();
  const { id, folio } = await hse.publish(reporter, { ...body, constraintId: 'barrier' });
  const steps = [];
  tx.auditCounter.upsert = async ({ where }) => steps.push(where.id);
  await hse.ack(reporter, id);
  let authorized = false;
  tx.user.findFirst = async ({ where }) => {
    steps.push('role');
    assert.equal(where.id, reporter.userId);
    assert.equal(where.tenantId, reporter.tenantId);
    assert.equal(where.membership.rolesVersion, reporter.rolesVersion);
    assert.equal(where.isActive, true);
    assert.equal(where.tenant.status, 'ACTIVE');
    assert.deepEqual(where.projectRoles.some, {
      tenantId: reporter.tenantId, projectId: body.projectId, project: { status: 'ACTIVE' },
      role: { in: ['SITE_ADMIN', 'HSE_OFFICER'] },
    });
    return authorized ? { id: reporter.userId } : null;
  };
  const close = () => hse.resolve(reporter, id, { reason: 'Inspección verificada' });
  await assert.rejects(close(), { status: 403 });
  assert.deepEqual(steps, ['project/north', 'project/north', 'role']);
  assert.equal((await hse.list(reporter))[0].status, 'ACKNOWLEDGED');
  assert.equal(seen.length, 2);
  assert.equal(audits.at(-1).action, 'HSE_GATE_DENIED');
  assert.equal(audits.at(-1).payload.reason, 'ROLE');
  assert.deepEqual(audits.at(-1).payload.folios, [folio]);
  authorized = true;
  assert.equal((await close()).status, 'RESOLVED');
  assert.equal(audits.at(-1).action, 'HSE_RESOLVED');
  assert.deepEqual(audits.at(-1).payload.covered, ['covered']);
});

test('an assigned recipient may acknowledge, but only administration or HSE may close', async () => {
  const { restart } = setup();
  const api = new EventsController({}, {}, {}, restart());
  const { id } = await api.publishHse(reporter, body);
  const assigned = { ...reporter, userId: 'lead', fullName: 'Jefa', projectRoles: [{ projectId: 'north', role: 'SITE_CHIEF' }] };
  const unrelated = { ...assigned, userId: 'other' };
  await assert.rejects(api.ackHse(unrelated, id), { status: 403 });
  const acknowledged = await api.ackHse(assigned, id);
  assert.equal(acknowledged.acknowledgedById, 'lead');
  await assert.rejects(api.resolveHse(assigned, id, { reason: 'Inspección' }), { status: 403 });
  const resolved = await api.resolveHse(reporter, id, { reason: 'Inspección' });
  assert.equal(resolved.resolvedById, 'marcela');
  assert.equal((await api.recentHse(reporter)).length, 1);
});

test('HSE persists across service restarts, retries without a second alert, and only emits after commit', async () => {
  const { restart, seen, audits } = setup();
  const first = await restart().publish(reporter, body);
  assert.equal(first.folio, 'HSE-001');
  const next = restart();
  assert.equal((await next.publish(reporter, body)).id, first.id);
  assert.equal((await next.list(reporter))[0].description, body.description);
  await assert.rejects(next.publish(reporter, { ...body, front: 'Piso 4' }), { status: 409 });
  assert.deepEqual(seen, [['hse_alert', true]]);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].actorUserId, reporter.userId);
});

test('HSE rejects unassigned sites, unauthorized roles, unknown leads, foreign constraints and blank details', async () => {
  const { restart, seen, audits } = setup();
  const hse = restart();
  await assert.rejects(hse.publish(reporter, { ...body, projectId: 'south' }), { status: 403 });
  await assert.rejects(hse.publish({ ...reporter, projectRoles: [{ projectId: 'north', role: 'WAREHOUSE_KEEPER' }] }, body), { status: 403 });
  await assert.rejects(hse.publish(reporter, { ...body, assigneeId: 'other' }), { status: 400 });
  await assert.rejects(hse.publish(reporter, { ...body, constraintId: 'other' }), { status: 400 });
  await assert.rejects(hse.publish(reporter, { ...body, description: ' ' }), { status: 400 });
  assert.deepEqual([audits.length, seen.length], [0, 0]);
});

test('a closure requires an acknowledgement and a reason and retains the actors', async () => {
  const { restart, seen, audits } = setup();
  const hse = restart();
  const { id } = await hse.publish(reporter, body);
  await assert.rejects(hse.resolve(reporter, id, { reason: 'Corregida' }), { status: 409 });
  const ack = await hse.ack(reporter, id);
  assert.equal(ack.status, 'ACKNOWLEDGED');
  await hse.ack(reporter, id);
  await assert.rejects(hse.resolve(reporter, id, { reason: '    ' }), { status: 400 });
  const done = await hse.resolve(reporter, id, { reason: 'Baranda repuesta' });
  assert.equal(done.status, 'RESOLVED');
  assert.equal(done.acknowledgedById, 'marcela');
  assert.equal(done.resolvedById, 'marcela');
  assert.equal(done.resolution, 'Baranda repuesta');
  assert.deepEqual(seen, Array(3).fill(['hse_alert', true]));
  assert.equal(audits.length, 3);
});

test('WhatsApp and EMIT_LIVE_ALERT share a persisted HSE case, even if a message is retried', async () => {
  const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');
  const { AutomationsService } = require('../api/dist/automations/automations.service');
  const { restart, seen, audits } = setup();
  const hse = restart();
  const events = new RealtimeEventsService();
  const wa = new WhatsappService({ project: { findFirst: async () => ({ id:'north', name:'Norte' }) } });
  let notices = 0;
  wa.hse = hse;
  wa.notificationDispatcher = { dispatch: async () => { notices++; } };
  const params = {
    tenantId: 'andes', projectId: 'north', senderName: 'QA', text: 'Falta una baranda', sourceRef: 'WA-123', siteEventId: 'abc',
  };
  await wa.evaluateOperationalSignal(params);
  await wa.evaluateOperationalSignal(params);
  const rules = new AutomationsService({}, {}, {}, events);
  rules.hse = hse;
  await rules.executeLiveAction({
    ctx: reporter, ruleId: 'R1', item: {
      projectId: 'north', projectName:'Norte', entityType: 'SITE_EVENT', entityId: 'abc', subtitle: params.text,
    }, action: { type: 'EMIT_LIVE_ALERT', params: { severity: 'HSE_URGENT' } },
  });
  assert.equal(notices, 1);
  assert.equal(audits.length, 1);
  assert.deepEqual(seen, [['hse_alert', true]]);
  assert.equal((await hse.list(reporter))[0].source, 'WHATSAPP');
});
