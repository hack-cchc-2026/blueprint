const {test} = require('node:test');
const assert = require('node:assert/strict');
const {LookaheadService} = require('../api/dist/planning/lookahead.service');
const user = {tenantId: 'qa', tenantRole: 'MEMBER', projectRoles: [{projectId:'one', role:'SITE_CHIEF'}]};
const service = () => new LookaheadService({}, {}, {}, {}, {});
test('Lookahead checks assignments before reading or importing', async () => {
  const s = service();
  await assert.rejects(s.listPlans(user, 'another'), {status:403});
  await assert.rejects(s.createBathroomDemoPlan(user, 'another'), {status:403});
});
test('an impossible date is reported before any ERP call', async () => {
  const file = { originalname:'wrong.csv', buffer: Buffer.from('semana,wbs,tarea,fecha_inicio,fecha_fin\n1,B1,Piso,2026-02-30,2026-03-01') };
  await assert.rejects(service().uploadLookaheadPlan(user, 'one', file), /Fila 2/);
});

test('Lookahead validates whole weeks from 1 through 53 before reading the ERP', async () => {
  for (const week of ['0', '-1', '1.5', '54', 'X']) {
    const file = { originalname:'weeks.csv', buffer: Buffer.from('semana,wbs,tarea\n' + week + ',B1,Piso') };
    await assert.rejects(service().uploadLookaheadPlan(user, 'one', file), /Semana inválida/);
  }
});

test('Lookahead respects ISO week boundaries and rejects impossible start dates', () => {
  const { computeIsoWeekNumber } = require('../api/dist/planning/lookahead.service');
  assert.equal(computeIsoWeekNumber('2021-01-01'), 53);
  assert.equal(computeIsoWeekNumber('2021-01-04'), 1);
  assert.throws(() => computeIsoWeekNumber('2026-02-30'), /Fecha/);
});
