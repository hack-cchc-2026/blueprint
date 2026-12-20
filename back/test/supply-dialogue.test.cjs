const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  crewDecision,
  relatedReply,
  stopRequested,
  questionStages,
} = require('../api/dist/automations/supply-dialogue');
const { supplyMessage } = require('../api/dist/automations/supply-message');
const { SupplyMonitor } = require('../api/dist/automations/supply-monitor');
const need = { title: 'REV-02', material: 'Cerámicos esmaltados', unit: 'unidad', remaining: 34, available: 8 };
const field = 'FIELD_WORKER';
const store = 'WAREHOUSE_KEEPER';
const related = (role, text) => relatedReply(text, role, need.material, need.unit);
function decide(role, ...texts) {
  const steps = texts.map((evidence, i) => ({ stage: questionStages[role][i], evidence, deadline: null }));
  return crewDecision(role, need, ['REV-02'], steps, new Date());
}

test('personal messages and unrelated quantities do not take a turn', () => {
  for (const role of [field, store, 'SUPPLIER_WHATSAPP']) {
    for (const text of [
      'Hola',
      'Faltan doritos',
      '¿Qué hora es?',
      '¿Cómo va el partido?',
      'Tengo 7 entradas',
      'Hoy juega Chile',
      'Dime un chiste',
      'Se rompió mi celular',
      '¿Tienes la guía turística?',
    ]) {
      assert.equal(related(role, text), false, text);
    }
    for (const text of ['No sé', 'Sí', 'Tal vez', '34', 'No me escribas más'])
      assert.equal(related(role, text), true, text);
  }
  assert.equal(stopRequested('Por favor no me contactes más'), true);
});

test('an affirmative only resolves a previously stated quantity in a closed question', () => {
  assert.equal(decide(field, 'sí').kind, 'ask');
  assert.equal(decide(field, 'No sé', 'sí').kind, 'ask');
  assert.match(decide(field, '34').detail, /34 unidades de Cerámicos/);
  assert.equal(decide(field, '34', 'sí').kind, 'confirmed');
  assert.ok(related(field, 'Sí, son 34 unidades'));
  assert.equal(decide(field, '34', 'Sí, son 34 unidades').kind, 'confirmed');
  assert.equal(decide(field, '34', 'no, son otros').kind, 'ask');
  assert.equal(decide(field, '34', 'Necesitamos 33 unidades').kind, 'review');
  assert.equal(decide(field, 'Faltan varios', 'En terreno faltan 34 unidades').kind, 'confirmed');
  assert.equal(decide(field, 'No falta nada').kind, 'review');
});

test('warehouse coverage is recorded without inventing a physical quantity', () => {
  for (const text of ['Si hay todo disponible', 'Sí, hay todo disponible.', 'Tenemos todo', 'Todo está disponible', 'Hay suficiente en bodega']) {
    assert.equal(related(store, text), true, text);
    const question = decide(store, text);
    assert.equal(question.stage, 'WAREHOUSE_CLARIFY');
    assert.match(question.detail, /cantidad.*físicamente en bodega/);
    assert.doesNotMatch(question.detail, /\d/);
    assert.equal(decide(store, text, 'Sí').stage, 'WAREHOUSE_CLARIFY_2');
    assert.equal(decide(store, text, '8 unidades').kind, 'confirmed');
    assert.equal(decide(store, text, 'Las 42').kind, 'review');
  }
  for (const text of ['Si hay todo disponible para el partido', 'Mañana estoy disponible', 'Tenemos todo para el asado'])
    assert.equal(related(store, text), false, text);
});

test('a stock discrepancy asks for physical confirmation before a review', () => {
  const clarification = decide(store, 'Hay 7 disponible');
  assert.equal(clarification.stage, 'WAREHOUSE_CLARIFY');
  assert.match(clarification.detail, /8 unidades.*7 unidades/);
  assert.equal(decide(store, 'Hay 7 disponible', 'Sí').kind, 'review');
  assert.ok(related(store, 'Sí, hay 7 disponibles'));
  assert.ok(related(store, 'Hay 7 u 8'));
  assert.ok(related(store, 'Se rompieron dos unidades'));
  assert.ok(related(store, 'Queda una guía por ingresar'));
  assert.equal(decide(store, 'Hay 7 disponible', 'Hay 8 unidades').kind, 'confirmed');
  assert.equal(decide(store, 'Hay 7 u 8').kind, 'ask');
  assert.equal(decide(store, 'No sé', 'Sí').kind, 'ask');
  assert.equal(decide(store, 'Confirmo stock físico de 8 unidades').kind, 'confirmed');
});

test('only two clarification questions per person, no invented quantity or approval', () => {
  for (const role of [field, store]) {
    assert.equal(decide(role, 'Tal vez').kind, 'ask');
    assert.equal(decide(role, 'Tal vez', null).kind, 'wait');
    assert.equal(decide(role, 'Tal vez', 'No sé').stage, questionStages[role][2]);
    const last = decide(role, 'Tal vez', 'No sé', 'Quizás');
    assert.equal(last.kind, 'review');
    assert.equal(last.unresolved, true);
    const receipt = supplyMessage(
      need,
      [],
      'Alerce',
      'Test',
      role,
      role + '_ACK',
      '✅ Recibimos tu respuesta. ¡Gracias!',
      false,
    );
    assert.match(receipt, /Recibimos tu respuesta.*Gracias/s);
    assert.doesNotMatch(receipt, /¿|#D|confirmado|aprobado/);
  }
});

test('supplier fallback asks for a clear delivery, then thanks without inferring a commitment', async () => {
  const service = new SupplyMonitor();
  const sent = [];
  service.message = async (_, role, stage, body, now, expectsReply) => sent.push({ stage, body, expectsReply });
  service.simulator = { evaluateMissionOutcome: async () => ({ achieved: false, extractedData: {} }) };
  service.move = async (_, ctx, stage) => stage;
  const c = {
    ...need,
    project: { workingHoursJson: null },
    audience: { SUPPLIER: { name: 'Test' } },
    steps: [{ stage: 'SUPPLIER_CALL', detail: 'Coordinar llegada' }, { stage: 'SUPPLIER_WHATSAPP' }],
  };
  const run = () => service.evaluate(c, {}, 'Creo que mañana', new Date(), new Date(), 'WhatsApp');
  for (const stage of ['SUPPLIER_CLARIFY', 'SUPPLIER_CLARIFY_2']) {
    await run();
    assert.equal(sent.at(-1).stage, stage);
    assert.equal(sent.at(-1).expectsReply, true);
    c.steps.push({ stage });
  }
  assert.equal(await run(), 'REVIEW');
  assert.equal(sent.at(-1).stage, 'SUPPLIER_ACK');
  assert.match(sent.at(-1).body, /Gracias/);
  c.steps.push({ stage: 'SUPPLIER_ACK' });
  await run();
  assert.equal(sent.length, 3);
});

test('only acknowledge timed-out clarifications when someone actually answered', async () => {
  const service = new SupplyMonitor();
  const sent = [];
  service.message = async (_, role, stage, body) => {
    sent.push({ stage, body });
    return 'SENT';
  };
  const now = new Date();
  const c = { ...need, stage: 'CHECK_STOCK', steps: [{ stage: field, status: 'SENT', deadline: now }] };
  const run = () => service.crewTurn(c, field, crewDecision(field, c, [], c.steps, now), now);
  await run();
  assert.equal(sent.length, 0);
  Object.assign(c.steps[0], { status: 'REPLIED', evidence: 'Faltan varios' });
  c.steps.push({ stage: 'FIELD_CLARIFY', status: 'SENT', deadline: now });
  await run();
  assert.equal(sent[0].stage, 'FIELD_WORKER_UNRESOLVED');
  assert.match(sent[0].body, /Recibimos tu respuesta.*Jefatura.*Gracias/s);
  c.steps.push({ stage: sent[0].stage, status: 'SENT' });
  await run();
  assert.equal(sent.length, 1);
});

test('package reports are understood on the first question without confirming the planned balance', () => {
  for (const role of [field, store]) {
    for (const text of ['2 cajas', '1 caja', '3 cajas', '4 rollos']) {
      assert.ok(related(role, text));
      const decision = decide(role, text);
      assert.equal(decision.kind, 'review');
      assert.ok(!decision.unresolved && decision.detail.includes(text));
    }
  }
});
