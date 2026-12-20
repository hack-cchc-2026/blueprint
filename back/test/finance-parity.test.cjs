const { test } = require('node:test');
const assert = require('node:assert/strict');
const { norteFixture } = require('../packages/shared/dist/fixtures/norte');
const { evaluateConditionStep } = require('../packages/shared/dist/automations/evaluator');
const { projectScenario } = require('../api/dist/planning/projection');
const { AutomationsService } = require('../api/dist/automations/automations.service');
const { AiService } = require('../api/dist/ai/ai.service');

const { input, express } = norteFixture();
const current = { ...input.current, siteFixedDailyClp: input.siteFixedDailyClp, valuationDate: input.valuationDate, ufRate: null };
const steel = { id: 'steel', wbsCode: 'B', status: 'OPEN', planVersion: 1, slipDays: 3 };
const paint = { ...steel, id: 'paint', wbsCode: 'C', status: 'CONFIRMED', slipDays: 2 };
function project(constraints, intervention, plan = current) {
  return projectScenario('norte', input.baseline, plan, constraints,
    [{ id: 'previous', status: 'APPROVED', costClp: '750000' }], intervention);
}
const impactOf = (scenario, id) => scenario.constraintImpacts.find(row => row.constraintId === id);
const versions = () => [input.baseline, current].map(plan => ({
  startDate: plan.startDate, versionNumber: plan.version, createdAt: new Date(),
  siteFixedDailyClp: BigInt(input.siteFixedDailyClp), valuationDate: input.valuationDate,
  tasks: plan.tasks.map(t => ({ wbsCode: t.wbs, durationDays: t.durationDays, predecessorsJson: t.predecessors })),
}));

test('el impacto de cada traba usa el costo publicado y descuenta la holgura y los gastos aprobados', () => {
  const scenario = project([steel, paint]);
  assert.equal(scenario.totalClp, '4350000');
  assert.deepEqual(impactOf(scenario, 'steel'), {
    constraintId: 'steel', delayDays: 3, amountClp: '3600000', isCriticalPath: true,
  });
  assert.deepEqual(impactOf(scenario, 'paint'), {
    constraintId: 'paint', delayDays: 0, amountClp: '0', isCriticalPath: false,
  });
  const recovered = project([steel, paint], express);
  assert.equal(impactOf(recovered, 'steel').amountClp, '1200000');
  assert.equal(recovered.projectedBenefitClp, '2000000');
});

test('las trabas superpuestas se miden retirando una sola, incluso cuando empatan o cambia la ruta crítica', () => {
  for (const other of [paint, { ...paint, wbsCode: 'B' }]) {
    for (let slipDays = 1; slipDays <= 7; slipDays++) {
      const second = { ...other, slipDays };
      const scenario = project([steel, second]);
      for (const [id, retained] of [['steel', second], ['paint', steel]]) {
        const impact = impactOf(scenario, id);
        const without = project([retained]);
        assert.equal(impact.delayDays, scenario.delayDays - without.delayDays);
        assert.equal(impact.amountClp, String(BigInt(scenario.totalClp) - BigInt(without.totalClp)));
        assert.equal(impact.isCriticalPath, scenario.forecast.criticalWbs.includes(id === 'steel' ? 'B' : second.wbsCode));
      }
    }
  }
});

test('recibido deja de proyectarse y si falta el vínculo o el atraso no se informa un cero ficticio', () => {
  for (const extra of [{ slipKnown: false }, { wbsCode: 'SEM-1' }, { slipKnown: false, isHardGate: true }]) {
    const c = { ...steel, ...extra };
    const result = project([c]);
    assert.equal(result.delayDays, 0);
    assert.deepEqual(result.unmodeledConstraintIds, ['steel']);
    assert.deepEqual(impactOf(result, 'steel'), {
      constraintId: 'steel', delayDays: null, amountClp: null, isCriticalPath: null,
    });
    assert.throws(() => project([c], express), /no admite/);
  }
  const received = { ...steel, supplyState: 'RECEIVED' };
  assert.equal(project([received]).delayDays, 0);
  assert.equal(impactOf(project([received]), 'steel'), undefined);
  assert.throws(() => project([received], express), /no admite/);
  const blocked = { ...steel, isHardGate: true };
  assert.equal(project([blocked]).delayDays, 3);
  assert.throws(() => project([blocked], express), /no admite/);
});

test('las reglas diferencian cero, desconocido y montos exactos que exceden Number.MAX_SAFE_INTEGER', () => {
  const unknown = { amountClp: null, slipDays: null, isCriticalPath: null };
  const zero = { amountClp: '0', slipDays: 0, isCriticalPath: false };
  const large = project([{ ...steel, slipDays: 1 }], undefined, { ...current, siteFixedDailyClp: '9007199254740993' });
  const item = { ...impactOf(large, 'steel'), slipDays: 1 };
  const apply = (type, params) => evaluateConditionStep([unknown, zero, item], { type, params }).matched;
  assert.deepEqual(apply('MIN_FINANCIAL_IMPACT_CLP', { minAmountClp: 0 }), [zero, item]);
  assert.deepEqual(apply('MIN_FINANCIAL_IMPACT_CLP', { minAmountClp: '9007199254740993' }), [item]);
  assert.deepEqual(apply('MIN_FINANCIAL_IMPACT_CLP', { minAmountClp: '9007199254740994' }), []);
  const near = { ...item, amountClp: '9007199254740992' };
  assert.deepEqual(evaluateConditionStep([near, item], {
    type: 'MIN_FINANCIAL_IMPACT_CLP', params: { minAmountClp: '9007199254740993' },
  }).matched, [item]);
  assert.deepEqual(apply('MIN_SLIP_DAYS', { minDays: 0 }), [zero, item]);
  assert.deepEqual(apply('IS_CRITICAL_PATH', { mustBeCritical: 'false' }), [zero]);
});

test('las reglas no asignan una partida arbitraria a una OC ni inventan atrasos o costos a partir de reportes HSE', async () => {
  const project = {
    id: 'norte', name: 'Norte', planVersions: [], planningConstraints: [], planningDecisions: [],
    resources: [], budgetAccounts: [], hseAlerts: [], lookaheadState: null, siteFixedDailyClp: 1234,
    siteEvents: [{ id: 'ev1', rawText: 'Peligro', isHseCritical: true }],
    actionItems: [{ id: 'a1', title: 'Revisar', createdAt: new Date() }],
    purchaseOrders: [{
      id: 'oc1', poNumber: 'OC-X', orderedQty: 5, remainingQty: 1, dispatchRequested: false,
      createdAt: new Date(), resource: { name: 'Acero', sku: 'AC-01', unit: 'kg' },
    }],
  };
  const service = new AutomationsService({ project: { findMany: async () => [project] } },
    { resolveBestExternalContact: async () => null });
  const items = async () => (await service.buildWorkingItems({ tenantId: 't', projectId: 'norte' })).items;
  const initial = await items();
  assert.deepEqual(initial.map(i => i.entityType), ['PURCHASE_ORDER', 'SITE_EVENT', 'ACTION_ITEM']);
  for (const item of initial) {
    assert.equal(item.amountClp, null);
    assert.equal(item.slipDays, null);
    assert.equal(item.isCriticalPath, null);
    assert.doesNotMatch(item.vars.monto_riesgo, /\$/);
  }
  assert.equal(initial[0].poDelayDays, 0);
  assert.equal(initial[0].shortageQty, 0, 'el saldo de la OC por sí solo no representa el faltante');
  assert.equal(initial[1].isHseCritical, true);

  project.planVersions = versions();
  const traba = { ...steel, taskName: 'Losa', cause: 'Falta acero', erpPoNumber: 'OC-X', supplySku: 'AC-01', createdAt: new Date() };
  project.planningConstraints.push(traba, { ...paint, supplyState: 'RECEIVED' });
  project.hseAlerts.push({ constraintId: 'steel', status: 'OPEN', folio: 'HSE-01' });
  const linked = await items();
  assert.equal(linked.length, 4);
  for (const item of linked.slice(0, 2)) {
    assert.equal(item.amountClp, '3600000');
    assert.equal(item.slipDays, 3);
    assert.equal(item.isCriticalPath, true);
    assert.match(item.subtitle, /HSE/);
    assert.equal(item.isHseCritical, false);
  }
  project.planningConstraints.push({ ...traba, id: 'another', wbsCode: 'C' });
  assert.equal((await items())[0].amountClp, null, 'varias trabas vinculadas a una misma OC');
  project.planningConstraints = [{ ...traba, supplySku: 'OTRO' }];
  assert.equal((await items())[0].amountClp, null, 'la OC no corresponde al mismo insumo');
});

test('el asistente distingue costo total, marginal, bloqueo HSE y falta de cálculo en el mismo corte', async () => {
  const project = {
    id: 'norte', name: 'Obra Norte', code: 'NOR', planVersions: versions(),
    planningConstraints: [
      { ...steel, taskName: 'Losa', cause: 'Falta acero' },
      { ...paint, taskName: 'Pintura', cause: 'Faltan baldes', slipKnown: false },
    ],
    planningDecisions: [{ id: 'd', status: 'APPROVED', costClp: '750000' }], siteFixedDailyClp: 1234,
    hseAlerts: [{ constraintId: 'steel', status: 'OPEN', folio: 'HSE-01' }],
    actionItems: [], budgetAccounts: [], buildings: [], purchaseOrders: [], stocks: [], auditLogs: [],
  };
  const service = new AiService({ project: { findMany: async () => [project] }, planVersion: { findMany: async () => [] } },
    { appendAuditEntry: async () => {} });
  const response = await service.ask({ tenantRole: 'TENANT_ADMIN', projectRoles: [] }, { question: '¿Qué bloqueos hay?' });
  assert.match(response.answer, /\$4\.350\.000 CLP/);
  assert.match(response.answer, /\$3\.600\.000 CLP/);
  assert.match(response.answer, /CPM v2/);
  const detail = id => response.citations.find(c => c.path === '/trabas#traba-' + id)?.detail;
  assert.ok(!response.citations.some(c => c.path.endsWith('/decisiones/steel')));
  assert.match(detail('steel'), /HSE/);
  assert.match(detail('steel'), /\$3\.600\.000 CLP/);
  assert.match(detail('paint'), /pendiente de cálculo/);
  assert.doesNotMatch(detail('paint'), /\+2 días/);
});

test('después de recibir el material el asistente usa el saldo actual de la traba vinculada a esa carga', async () => {
  const c = {
    ...steel, sourceRef: 'B', taskName: 'Losa', cause: 'Acero', materialName: 'Acero',
    supplyState: 'PARTIAL', supplySku: 'AC', availableQty: 11, shortageQty: 9, erpPoNumber: 'OC-2',
  };
  const project = {
    id: 'norte', name: 'Obra Norte', code: 'NOR', planVersions: versions(), planningDecisions: [],
    planningConstraints: [c], hseAlerts: [], actionItems: [], budgetAccounts: [], buildings: [], stocks: [], auditLogs: [],
    purchaseOrders: [{poNumber: 'OC-2', resource: {sku: 'AC'}, remainingQty: 9}],
  };
  const weekly = {
    projectId: project.id, versionNumber: 3,
    weeklyUpload: {payload: {alerts: [{wbsCode: 'B', constraintId: c.id}]}},
    supplyJson: [{
      projectId: project.id, version: 3, wbs: 'B', task: 'Losa', material: 'Acero', sku: 'AC', unit: 'kg',
      poNumber: 'OC-2', supplier: 'Proveedor', remainingQty: 15, availableQty: 5, shortageQty: 15,
      requiredQty: 20, queriedAt: '2026-12-19T00:00:00Z', source: 'Bodega local',
    }],
  };
  const service = new AiService({ project: { findMany: async () => [project] }, planVersion: { findMany: async () => [weekly] } },
    { appendAuditEntry: async () => {} });
  const ask = () => service.ask({ tenantRole: 'TENANT_ADMIN', projectRoles: [] }, { question: '¿Qué faltantes hay?' });
  const partial = await ask();
  assert.match(partial.answer, /disponible 11, faltante 9/);
  assert.match(partial.answer, /saldo 9/);
  Object.assign(c, {supplyState: 'RECEIVED', availableQty: 20, shortageQty: 0});
  project.purchaseOrders[0].remainingQty = 0;
  const received = await ask();
  assert.match(received.answer, /disponible 20, faltante 0/);
  assert.match(received.answer, /Pendiente de verificación/);
  assert.doesNotMatch(received.answer, /faltante 15|saldo 15/);
});
