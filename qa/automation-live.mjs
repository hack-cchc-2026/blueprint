// Run from the repository root after building back. Makes six paid OpenAI
// requests with synthetic instructions, without a database, credentials for
// a tenant, or any path to save or execute an automation.
// node --env-file=.env qa/automation-live.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = process.cwd();
const require = createRequire(root + '/back/package.json');
const { AiService } = require('./api/dist/ai/ai.service.js');
const { AutomationsService } = require('./api/dist/automations/automations.service.js');
const ai = new AiService();
const catalog = new AutomationsService().getCatalog();
const { bundle } = await import(root + '/front/scripts/assistant-bundle.mjs');
process.chdir(root + '/front');
const { planAutomation } = await bundle('plan-automation');
const tests = [
  [
    'Para el plan semanal, si nos faltan al menos 25 unidades de acero en bodega, crea una tarea a Bodega para revisar el stock en un plazo de 2 días.',
    'WEEKLY_PLAN_SHORTAGE',
    { minShortageQty: 25 },
    [['MATERIAL_CONTAINS', { keyword: 'acero' }]],
    [['CREATE_ACTION_ITEM', { ownerRole: 'Bodega', dueInDays: 2 }]],
    true,
  ],
  [
    'En horario laboral quiero que se avise por WhatsApp al jefe de obra cuando una cuenta del presupuesto llegue al 92% de uso. Después deja constancia en la bitácora con prefijo PRE.',
    'BUDGET_THRESHOLD_EXCEEDED',
    { minUsagePct: 92 },
    [],
    [
      ['NOTIFY_INTERNAL_ROLE', { projectRole: 'SITE_CHIEF', channel: 'WHATSAPP' }],
      ['RECORD_AUDIT_FOLIO', { folioPrefix: 'PRE' }],
    ],
    true,
  ],
  [
    'Si una orden de compra de cemento lleva al menos 4 días de atraso respecto a la fecha comprometida, avisa a Adquisiciones por WhatsApp para que confirme la fecha de entrega.',
    'PO_DELAYED_OR_NO_DISPATCH',
    { minDelayDays: 4 },
    [
      ['MATERIAL_CONTAINS', { keyword: 'cemento' }],
      ['PO_WITHOUT_DISPATCH', { mode: 'PAST_PROMISED_DATE' }],
    ],
    [['NOTIFY_INTERNAL_ROLE', { projectRole: 'PROCUREMENT', channel: 'WHATSAPP' }]],
    true,
  ],
  [
    'Cuando llegue por WhatsApp un reporte de terreno con riesgo grave de seguridad, muestra una alerta urgente de seguridad en pantalla a cualquier hora, incluso fuera del horario laboral.',
    'INBOUND_FIELD_REPORT',
    { channelFilter: 'WHATSAPP' },
    [['IS_HSE_CRITICAL', { mustBeHse: 'true' }]],
    [['EMIT_LIVE_ALERT', { severity: 'HSE_URGENT' }]],
    false,
  ],
  [
    'Solo para trabas abiertas en la ruta crítica con un costo en riesgo de al menos $2.500.000, prepara una propuesta de destrabe para aprobación humana.',
    'OPEN_SCHEDULE_CONSTRAINT',
    { onlyOpen: true },
    [
      ['IS_CRITICAL_PATH', { mustBeCritical: 'true' }],
      ['MIN_FINANCIAL_IMPACT_CLP', { minAmountClp: 2500000 }],
    ],
    [['CREATE_HITL_PROPOSAL', {}]],
    true,
  ],
  ['Necesito una automatización para que me avisen cuando haya problemas.', 'clarify'],
];
console.log('model', ai.getStatus().model);
// Bridge only the app's plan route to its actual service. Reject accidental
// requests to other endpoints and verify that no example used local parsing.
const realFetch = globalThis.fetch;
let calls = 0,
  results = new Map();
globalThis.fetch = async (url, opts) => {
  if (url === '/api/v1/ai/automation-draft') {
    const body = JSON.parse(opts.body);
    const response = await ai.draftAutomation(body);
    results.set(body.message, response);
    return Response.json(response);
  }
  assert.equal(new URL(url).hostname, 'api.openai.com');
  calls++;
  const res = await realFetch(url, opts);
  assert.equal(res.status, 200);
  return res;
};
function check(block, [type, params]) {
  assert.equal(block?.type, type);
  for (const [k, v] of Object.entries(params)) assert.equal(block.params[k], v);
}
async function test(i) {
  const [prompt, type, params, filters, actions, hours] = tests[i];
  try {
    const draft = await planAutomation(
      prompt,
      'p1',
      [{ id: 'p1', name: 'Obra de prueba', code: 'QA-01' }],
      false,
      catalog,
      [],
      new AbortController().signal,
    );
    assert.equal(results.get(prompt)?.tool, 'create_automation');
    assert.equal(draft.projectId, 'p1');
    assert.equal(draft.enabled, false);
    assert.equal(draft.respectWorkingHours, hours);
    check(draft.trigger, [type, params]);
    assert.equal(draft.conditions.length, filters.length);
    for (const f of filters)
      check(
        draft.conditions.find((c) => c.type === f[0]),
        f,
      );
    assert.equal(draft.actions.length, actions.length);
    actions.forEach((a, j) => check(draft.actions[j], a));
    console.log(
      i + 1,
      'PASS',
      draft.name,
      draft.actions.map((a) => a.params),
    );
  } catch (e) {
    if (
      type === 'clarify' &&
      results.get(prompt)?.tool === 'clarify' &&
      results.get(prompt).question === e.message
    )
      return console.log(i + 1, 'PASS', e.message);
    console.log(i + 1, 'FAIL', e.message, JSON.stringify(results.get(prompt)));
    process.exitCode = 1;
  }
}
for (let i = 0; i < tests.length; i += 3) {
  await Promise.all(tests.slice(i, i + 3).map((_, j) => test(i + j)));
}
assert.equal(calls, tests.length);
