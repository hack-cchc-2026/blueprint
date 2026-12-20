const { test } = require('node:test');
const assert = require('node:assert/strict');
const { norteFixture } = require('../packages/shared/dist/fixtures/norte');
const { demandKey } = require('../api/dist/planning/supply-lifecycle');
const { supplyPriorities } = require('../api/dist/automations/supply-priority');

const scope = { tenantId: 'co', projectId: 'norte' };
const now = new Date('2026-12-20T02:45:00Z'); // 19 December in Santiago
function demand(id, start = '2026-12-21', data = {}) {
  return {
    id, wbsCode: id, status: 'OPEN', supplyState: 'PENDING',
    requiredQty: 20, availableQty: 5, shortageQty: 15, unit: 'unidades',
    supplyKey: demandKey({ wbsCode: id, sku: id, plannedStart: start }, false),
    slipDays: 0, slipKnown: true, planVersion: 1, ...data,
  };
}
function fixture(planningConstraints) {
  const project = {
    id: scope.projectId, workingHoursJson: { timezone: 'America/Santiago' },
    planningConstraints, planningDecisions: [], planVersions: [], hseAlerts: [],
    lookaheadState: null, actionItems: [], supplyCases: [],
  };
  const db = { project: { findFirst: async ({ where }) => {
    if (where.id !== scope.projectId || where.tenantId !== scope.tenantId ||
        where.status !== 'ACTIVE' || where.tenant?.status !== 'ACTIVE') return null;
    return structuredClone(project);
  } } };
  return { project, db, read: (at = now) => supplyPriorities(db, scope, at) };
}

test('priorities use the active project, exclude unrelated or closed work and tolerate a legacy key', async () => {
  const { read, db } = fixture([
    demand('legacy', '', { supplyKey: 'legacy' }),
    demand('closed', '', { status: 'RESOLVED' }), demand('dismissed', '', { status: 'DISMISSED' }),
    { id: 'labour', wbsCode: 'L', status: 'OPEN' },
  ]);
  assert.equal((await supplyPriorities(db, { ...scope, tenantId: 'other' }, now)).size, 0);
  assert.equal((await supplyPriorities(db, { ...scope, projectId: 'other' }, now)).size, 0);
  const rows = await read();
  assert.deepEqual([...rows.keys()], ['legacy']);
  assert.doesNotMatch(rows.get('legacy').reason, /ruta crítica|vencid|\$|0 días/i);
  assert.match(rows.get('legacy').reason, /fecha/i);
});

test('a near start and depleted stock raise the risk, a real receipt changes the recommended work', async () => {
  const { project, read } = fixture([
    demand('now', '2026-12-19'), demand('near'), demand('later', '2027-01-20'),
    demand('empty', '2026-12-21', { availableQty: 0, shortageQty: 20 }),
  ]);
  const rank = await read();
  assert.ok(rank.get('now').priority > rank.get('near').priority);
  assert.ok(rank.get('near').priority > rank.get('later').priority);
  assert.ok(rank.get('empty').priority > rank.get('near').priority);
  assert.match(rank.get('now').reason, /15 unidades/);
  const row = project.planningConstraints[0];
  Object.assign(row, { supplyState: 'PARTIAL', availableQty: 11, shortageQty: 9 });
  assert.match((await read()).get('now').reason, /9 unidades/);
  Object.assign(row, { supplyState: 'RECEIVED', availableQty: 20, shortageQty: 0 });
  const covered = (await read()).get('now');
  assert.ok(covered.priority < rank.get('later').priority);
  assert.match(covered.reason, /verific|comprobante/i);
  assert.doesNotMatch(covered.reason, /proveedor|despacho|vencid/i);
});

test('the same CPM as planning breaks ties and a linked HSE gate takes precedence even after receipt', async () => {
  const { project, read } = fixture([demand('B', undefined, { slipDays: 3 }), demand('C', undefined, { slipDays: 2 })]);
  const { input: { baseline } } = norteFixture();
  project.planVersions = [{
    startDate: baseline.startDate, versionNumber: 1, createdAt: now, siteFixedDailyClp: 1200000n,
    tasks: baseline.tasks.map(t => ({ wbsCode: t.wbs, durationDays: t.durationDays, predecessorsJson: t.predecessors })),
  }];
  const ranks = await read();
  assert.ok(ranks.get('B').priority > ranks.get('C').priority);
  assert.match(ranks.get('B').reason, /ruta crítica/i);
  assert.match(ranks.get('B').reason, /3 días/);
  project.hseAlerts.push({ status: 'ACKNOWLEDGED', constraintId: 'C', folio: 'HSE-01' });
  Object.assign(project.planningConstraints[1], { supplyState: 'RECEIVED', shortageQty: 0 });
  const blocked = (await read()).get('C');
  assert.ok(blocked.priority > ranks.get('B').priority);
  assert.match(blocked.reason, /HSE.*Prevención/);
  assert.doesNotMatch(blocked.reason, /proveedor|despacho|verific/i);
  project.hseAlerts[0].status = 'RESOLVED';
  assert.match((await read()).get('C').reason, /verific|comprobante/i);
});

test('actual due dates, commitments and open coordination steps determine the next action locally', async () => {
  const { project, read } = fixture([demand('A', '2026-12-30'), demand('B', '2026-12-30')]);
  project.actionItems.push(
    { constraintId: 'A', dueDate: '2026-12-24', promisedDate: '2026-12-19', status: 'PENDING' },
    { constraintId: 'B', dueDate: '2026-12-18', promisedDate: null, status: 'PENDING' },
    { constraintId: 'A', dueDate: '2025-01-01', status: 'VERIFIED' },
  );
  const ranks = await read();
  assert.match(ranks.get('A').reason, /2026-12-19/);
  assert.doesNotMatch(ranks.get('A').reason, /vencid/i);
  assert.match(ranks.get('B').reason, /tarea vencida/i);
  assert.ok(ranks.get('B').priority > ranks.get('A').priority);
  const late = (await read(new Date('2026-12-20T03:05:00Z'))).get('A');
  assert.match(late.reason, /compromiso vencido/i);
  assert.ok(late.priority > ranks.get('A').priority);
  project.actionItems.length = 0;
  project.supplyCases.push({ stage: 'VALIDATE_COMMITMENT', constraintIds: ['A'] });
  assert.match((await read()).get('A').reason, /validar.*propuesta/i);
  project.supplyCases[0].stage = 'REVIEW';
  const review = (await read()).get('A');
  assert.match(review.reason, /revisar.*evidencia/i);
  assert.doesNotMatch(review.reason, /llamar|enviar/i);
});
