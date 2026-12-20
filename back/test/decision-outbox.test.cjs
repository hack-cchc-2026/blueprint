const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DecisionOutbox } = require('../api/dist/planning/decision-outbox');

function fixture(dispatch, modes = { callMode: 'sim', whatsappMode: 'sim' }) {
  const row = {
    tenantId: 't', projectId: 'p', decisionId: 'd', status: 'PENDING', attempts: 0, ...modes,
    decision: { decidedByUserId: 'u', status: 'APPROVED', folio: 'DEC-12', costClp: '450000', recoverDays: 2,
      title: 'Acero', project: { name: 'Edificio', status: 'ACTIVE' }, tenant: { status: 'ACTIVE' } },
  };
  const db = { decisionNotification: {
    updateMany: async ({ where, data }) => {
      if (where.status !== row.status || (where.attempts !== undefined && row.attempts !== where.attempts)) return { count: 0 };
      Object.assign(row, data, { attempts: row.attempts + (data.attempts?.increment ?? 0) });
      return { count: 1 };
    },
    findUniqueOrThrow: async () => structuredClone(row),
  } };
  return { outbox: new DecisionOutbox(db, { dispatch }), row };
}

test('only one replica claims an approval, using its original simulated modes', async () => {
  const calls = [];
  const { outbox, row } = fixture(async input => {
    calls.push(input);
    return [{ status: 'ok', deliveryState: 'SIMULATED' }];
  });
  await Promise.all([outbox.deliver('d'), outbox.deliver('d')]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].decision, { id: 'd', actorId: 'u', callMode: 'sim', whatsappMode: 'sim' });
  assert.equal(calls[0].eventType, 'DECISION_APPROVED');
  assert.match(calls[0].whatsappMessage, /DEC-12/);
  assert.equal(row.status, 'PROCESSED');
});

test('unconfirmed external delivery waits for review and never triggers another automatic attempt', async () => {
  let calls = 0;
  const { outbox, row } = fixture(async () => { calls++; return [{ status: 'pending', deliveryState: 'UNKNOWN' }]; },
    { callMode: 'sim', whatsappMode: 'real' });
  await outbox.deliver('d');
  await outbox.deliver('d');
  assert.equal(row.status, 'REVIEW');
  assert.equal(calls, 1);
});

test('retired projects never trigger deliveries', async () => {
  const { outbox, row } = fixture(async () => assert.fail('archived project'));
  row.decision.project.status = 'ARCHIVED';
  await outbox.deliver('d');
  assert.equal(row.status, 'SKIPPED');
});
