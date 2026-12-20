import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundle } from '../scripts/assistant-bundle.mjs';

const { planAutomation } = await bundle('plan-automation');
const projects = [
  { id: 'local-a', code: 'A-1', name: 'Norte' },
  { id: 'local-b', code: 'B-2', name: 'Sur' },
];
const catalog = {
  triggers: [
    {
      type: 'BUDGET_THRESHOLD_EXCEEDED',
      title: 'Uso del presupuesto',
      defaultParams: { minUsagePct: 85 },
      tokens: [{ kind: 'param', key: 'minUsagePct', label: 'Porcentaje utilizado', min: 50, max: 150 }],
    },
  ],
  conditions: [],
  actions: [
    {
      type: 'EMIT_LIVE_ALERT',
      title: 'Alerta',
      defaultParams: { severity: 'NORMAL' },
      tokens: [{ kind: 'param', key: 'severity', label: 'Nivel', options: [{ value: 'NORMAL' }] }],
    },
  ],
};
const proposal = {
  tool: 'create_automation',
  args: { trigger: { type: 'BUDGET_THRESHOLD_EXCEEDED' }, actions: [{ type: 'EMIT_LIVE_ALERT' }] },
};
const plan = (message = 'Alerta por presupuesto', controller = new AbortController()) =>
  planAutomation(message, projects[0].id, projects, false, catalog, [], controller.signal);

test('simple thresholds produce editable, independent drafts without contacting the server', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network request'));
  const message = 'Cuando el presupuesto supere el 97 %, genera una alerta.';
  const first = await plan(message);
  assert.equal(first.trigger.params.minUsagePct, 97);
  first.actions[0].params.severity = 'changed';
  const second = await plan(message);
  assert.notEqual(first.trigger.id, second.trigger.id);
  assert.equal(second.actions[0].params.severity, 'NORMAL');
  await assert.rejects(plan(message.replace('97', '170')), /Porcentaje utilizado/);
  await assert.rejects(plan('mi contraseña es secreta'), /sin claves/);
});

test('the editor only asks for a plan and ignores activation and simulation flags', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({ ...proposal, args: { ...proposal.args, enabled: true, preview: true } });
  });
  const draft = await plan();
  assert.equal(draft.enabled, false);
  assert.equal(draft.projectId, 'local-a');
  assert.equal(draft.name, 'Uso del presupuesto');
  assert.deepEqual(calls, [
    [
      '/api/v1/ai/automation-draft',
      { message: 'Alerta por presupuesto' },
    ],
  ]);
});

test('clarifications, other tools, invalid blocks, and scope changes cannot become drafts', async (t) => {
  let response;
  t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  response = { tool: 'clarify', question: '¿A quién aviso?' };
  await assert.rejects(plan(), /A quién aviso/);
  response = { tool: 'run_automation', args: proposal.args };
  await assert.rejects(plan(), /Indica/);
  for (const [changes, error] of [
    [{ project: null }, /obra/],
    [{ project: 'B-2' }, /obra/],
    [{ project: 'inexistente' }, /No encontré/],
    [{ projectId: 'local-a' }, /Indica/],
    [{ actions: [{ type: 'NOTIFY_INTERNAL_ROLE' }] }, /a quién/],
    [{ actions: [{ type: 'EMIT_LIVE_ALERT', params: { severity: 'unknown' } }] }, /Nivel/],
    [{ actions: [{ type: 'EMIT_LIVE_ALERT', params: { extra: true } }] }, /extra/],
  ]) {
    response = { ...proposal, args: { ...proposal.args, ...changes } };
    await assert.rejects(plan(), error);
  }
});

test('dismissing the prompt invalidates a late response', async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => {
    controller.abort();
    return Response.json(proposal);
  });
  await assert.rejects(plan('Aviso de presupuesto', controller), /abort/i);
});

test('a weekly notice for an obrero targets the field worker, never the machine operator', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  const rule = await planAutomation('Si faltan materiales, avisa al obrero por WhatsApp.', 'local-a',
    projects, false, {
      triggers:[{type:'WEEKLY_PLAN_SHORTAGE',tokens:[],defaultParams:{minShortageQty:1}}],
      actions:[{type:'NOTIFY_INTERNAL_ROLE',tokens:[],defaultParams:{projectRole:'OPERATOR',channel:'CALL',messageTemplate:''}}],
      templates:[],conditions:[],
    }, [], new AbortController().signal);
  assert.equal(rule.actions[0].params.projectRole,'FIELD_WORKER');
  assert.equal(rule.actions[0].params.channel,'WHATSAPP');
  assert.equal(rule.enabled,false);
});
