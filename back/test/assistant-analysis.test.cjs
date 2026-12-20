const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planCommand } = require('../api/dist/ai/assistant-plan');

test('priority answers retain active site safety blocks even without a matching Gantt constraint', async () => {
  const { AiService } = require('../api/dist/ai/ai.service');
  const empty = { findMany: async () => [] };
  const ctx = { tenantId: 'north', tenantRole: 'MEMBER', projectRoles: [{projectId:'a',role:'AUDITOR_ITO'}] };
  const project = { id:'a', name:'Test', code:'QA-1', siteFixedDailyClp:0, planningDecisions:[], planVersions:[],
    buildings:[], budgetAccounts:[], stocks:[], purchaseOrders:[], actionItems:[], auditLogs:[],
    planningConstraints:[{id:'c', wbsCode:'T1', status:'OPEN', cause:'Despacho'}],
    lookaheadStates:[{version:1,payload:{tasks:[]}},{version:2, payload:{projectId:'a',tenantId:'north', erpSummary:{},tasks:[
      {wbsCode:'QA-4',ganttRef:'T2',constraints:[{id:'r'}]},
    ]}}],
    hseAlerts:[
      {folio:'HSE-101',status:'OPEN',constraintId:'c'},
      {folio:'HSE-102',status:'ACKNOWLEDGED',lookaheadConstraintId:'r'},
      {folio:'HSE-103',status:'RESOLVED',constraintId:'c'},
      {folio:'HSE-104',status:'OPEN'},
    ],
  };
  const service = new AiService({project:{findMany:async ({where})=>{
    assert.equal(where.tenantId, 'north');
    assert.deepEqual(where.id, {in:['a']});
    return [project];
  }}, planVersion:empty, siteEvent:empty}, {appendAuditEntry:async()=>{}});
  const response = await service.ask(ctx,{question:'¿Qué prioridad tienen los bloqueos de la obra?'});
  assert.match(response.answer,/HSE-101.*T1/);
  assert.match(response.answer,/HSE-102.*T2/);
  assert.doesNotMatch(response.answer,/HSE-10[34]/);
  assert.ok(!response.citations.some(c => c.path.includes('/decisiones/c')));
});

function plan(message, tool, args) {
  return planCommand({ message, section: 'projects', scoped: !args.project, attached: false }, () => ({
    specificationVersion: 'v1', provider: 'fixture', modelId: 'planner',
    async doGenerate() {
      const selection = { tool, argumentsJson: JSON.stringify(args), clarification: '' };
      return {
        finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 10 },
        rawCall: { rawPrompt: null, rawSettings: {} },
        toolCalls: [{ toolCallType: 'function', toolCallId: '1', toolName: 'json', args: JSON.stringify(selection) }],
      };
    },
  }));
}

test('derived answers override a project lookup and retain only its project scope', async () => {
  for (const message of [
    'Analiza el impacto económico hipotético de tres días adicionales en CORD-01 considerando únicamente el costo fijo diario. Explica el cálculo en CLP en una frase.',
    '¿Cuánto dinero extra costaría un atraso de 3 días en CORD-01? Multiplica el costo fijo diario por tres y dime el total en pesos.',
    '¿Cuánto costaría un retraso de dos días en CORD-01?',
    'Compara el impacto económico de 2 versus 5 días de demora en CORD-01.',
    '¿Cómo se relacionan el atraso y el sobrecosto en CORD-01?',
  ]) {
    assert.deepEqual(await plan(message, 'inspect_project', { project: 'CORD-01', topic: 'summary' }),
      { tool: 'ask', args: { project: 'CORD-01' } }, message);
  }
  assert.deepEqual(await plan('Calcula la diferencia entre ambos plazos', 'planning_detail', { view: 'gantt' }),
    { tool: 'ask', args: {} });
});

test('lookups, dedicated simulations and previews keep their own tools', async () => {
  for (const [message, tool, args] of [
    ['¿Cuál es el costo fijo diario?', 'inspect_project', { topic: 'summary' }],
    ['¿Cuántos pisos tiene el edificio Norte?', 'inspect_project', { topic: 'buildings' }],
    ['¿Cuánto atraso tiene la obra?', 'planning_detail', { view: 'resumen' }],
    ['Enséñame la ruta crítica', 'planning_detail', { view: 'ruta_critica' }],
    ['Compara los costos de todas mis obras', 'planning_portfolio', {}],
    ['Simula recuperar 3 días por $50000 en la traba A', 'planning_simulate', { constraint: 'A', recoverDays: 3, costClp: '50000' }],
    ['Cambia el costo diario a la suma de 500 y 300', 'edit_project', { dailyClp: 800 }],
  ]) assert.deepEqual(await plan(message, tool, args), { tool, args });
});

test('a stock calculation reaches the answer model while a simple stock query stays local', async () => {
  const { AiService } = require('../api/dist/ai/ai.service');
  const empty = { findMany: async () => [] };
  const service = new AiService({ project: empty, planVersion: empty, siteEvent: empty }, { appendAuditEntry: async () => {} });
  const ctx = { tenantRole: 'TENANT_ADMIN', projectRoles: [] };
  service.getModel = () => ({
    modelName: 'fixture',
    model: {
      specificationVersion: 'v1', provider: 'fixture', modelId: 'analysis',
      async doGenerate({ prompt }) {
        assert.match(prompt.at(-1).content[0].text, /Calcula el stock/);
        return { text: 'Sin datos', finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 2 },
          rawCall: { rawPrompt: null, rawSettings: {} } };
      },
    },
  });
  assert.equal((await service.ask(ctx, { question: '¿Hay stock?' })).model, 'Datos verificados de obra');
  assert.equal((await service.ask(ctx, { question: 'Calcula el stock restante si uso 5 unidades' })).model, 'fixture');
});
