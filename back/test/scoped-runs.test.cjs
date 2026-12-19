const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AutomationsService } = require('../api/dist/automations/automations.service');

test('portfolio summary preserves each simulation and its own result', async () => {
  const projects = [{ id: 'a', name: 'Cordillera' }, { id: 'b', name: 'Poniente' }];
  const service = new AutomationsService({ project: { findMany: async () => projects } });
  service.executeRuleInternal = async ({ projectId }) => ({
    runId: projectId, mode: 'DRY_RUN', status: projectId === 'a' ? 'SUCCESS' : 'SKIPPED',
    itemsEvaluated: projectId === 'a' ? 3 : 0, itemsMatched: projectId === 'a' ? 1 : 0,
    missionsCreated: 0, traces: [], summary: projectId === 'a' ? 'Ejecución' : 'Descartada',
  });
  const result = await service.executeScoped({ tenantRole: 'TENANT_ADMIN' }, {}, { dryRun: true });
  assert.equal(result.projectRuns.length, 2);
  assert.deepEqual(result.projectRuns.map(r => [r.projectName, r.itemsEvaluated, r.itemsMatched]),
    [['Cordillera', 3, 1], ['Poniente', 0, 0]]);
  assert.doesNotMatch(result.summary, /Descartada/);
  assert.equal(result.status, 'PARTIAL');
});
