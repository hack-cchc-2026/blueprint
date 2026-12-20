const test = require('node:test');
const assert = require('node:assert/strict');
const { chiefBrief, chiefChoice, countOf, nextChiefStep } = require('../api/dist/automations/supply-chief');
const { relatedReply } = require('../api/dist/automations/supply-dialogue');
const c = { field: 'Tomás', keeper: 'Loreto', supplier: 'Daniel', material: 'Cerámicos', available: 8, unit: 'unidad' };
const reply = (stage, evidence) => ({ stage, status: 'REPLIED', evidence });
const sent = (stage) => ({ stage, status: 'SENT' });
const next = (...steps) => nextChiefStep({ ...c, steps }, new Date());
test('brief distinguishes schedule, field shortage and last physical count', () => {
  const info = {
    ...c,
    steps: [
      reply('FIELD_WORKER', '30 unidades'),
      reply('WAREHOUSE_KEEPER', 'hay todo'),
      reply('WAREHOUSE_CLARIFY', '6'),
    ],
  };
  assert.match(
    chiefBrief(info, 42, 'En tres días'),
    /Daniel.*tres días.*8 unidades.*6 unidades.*2 unidades menos.*30 unidades.*42 unidades/s,
  );
  assert.match(chiefBrief({ ...info, available: 5 }, 42, 'En dos días'), /1 unidad más/);
  assert.match(chiefBrief({ ...info, steps: info.steps.slice(0, 2) }, 42, 'En dos días'), /conteo por verificar/);
  assert.equal(countOf('6 o 7', 'unidad'), undefined);
  assert.equal(countOf('6 kg', 'unidad'), undefined);
  assert.equal(countOf('6', 'kg'), undefined);
});
test('chief intents are bounded and separate from unrelated replies', () => {
  for (const [input, choice] of [
    ['1', 'STOCK'],
    ['Opción 2', 'FIELD'],
    ['ambas', 'BOTH'],
    ['1 y 2', 'BOTH'],
    ['preparar propuesta', 'DRAFT'],
    ['Preparar una propuesta sin comprar', 'DRAFT'],
    ['Pausar', 'PAUSE'],
    ['Revisen el stock', 'STOCK'],
    ['Confirmar faltante en terreno', 'FIELD'],
    ['Sí', 'UNCLEAR'],
    ['No contacten a bodega', 'UNCLEAR'],
    ['¿Recuento o terreno?', 'UNCLEAR'],
    ['Compren 20 unidades', 'DRAFT'],
  ])
    assert.equal(chiefChoice(input), choice, input);
  for (const text of ['Faltan doritos', '¿Cómo va el partido?', 'Hola', 'Comprar pizza'])
    assert.equal(relatedReply(text, 'CHIEF_DECISION', c.material, c.unit), false);
});
test('the agent asks twice at most and never treats silence as a decision', () => {
  const first = reply('CHIEF_DECISION', 'Sí');
  assert.equal(next(first).stage, 'CHIEF_CLARIFY');
  const second = reply('CHIEF_CLARIFY', 'Dale');
  assert.equal(next(first, second).stage, 'CHIEF_CLARIFY_2');
  assert.equal(next(first, second, reply('CHIEF_CLARIFY_2', 'Sí')).choice, 'MANUAL');
  assert.equal(next({ ...sent('CHIEF_DECISION'), deadline: new Date(0) }).choice, 'MANUAL');
  assert.equal(next(sent('CHIEF_DECISION')), undefined);
});
test('after an acknowledged choice only the requested person is contacted and a draft or pause ends the cycle', () => {
  for (const [n, stage] of [
    ['1', 'WAREHOUSE_RECOUNT'],
    ['2', 'FIELD_RECHECK'],
    ['3', 'WAREHOUSE_RECOUNT'],
    ['4', undefined],
    ['5', undefined],
  ]) {
    const answer = reply('CHIEF_DECISION', n);
    const action = next(answer);
    const plan = { stage: action.stage, status: action.choice, detail: action.text };
    const ack = next(answer, plan);
    assert.equal(ack.stage, 'CHIEF_PLAN_ACK');
    assert.match(ack.text, /Gracias/);
    assert.equal(next(answer, plan, sent(ack.stage))?.stage, stage);
  }
  const asked = [reply('CHIEF_DECISION', '2'), { stage: 'CHIEF_PLAN', status: 'FIELD' }, sent('CHIEF_PLAN_ACK')];
  assert.equal(next(...asked, reply('FIELD_RECHECK', 'tal vez')).stage, 'FIELD_RECHECK_CLARIFY');
  const done = [...asked, reply('FIELD_RECHECK', '24 unidades'), sent('FIELD_RECHECK_ACK')];
  assert.match(next(...done).text, /faltante neto 24 unidades/);
  assert.equal(next(...done, reply('CHIEF_RESULT', '1')).stage, 'CHIEF_RESULT_CLARIFY');
  assert.equal(next(...done, reply('CHIEF_RESULT', '5')).choice, 'PAUSE');
});

const { readQuantity } = require('../api/dist/automations/supply-quantity');
const { draftForReview } = require('../api/dist/automations/supply-chief');
test('the first net quantity is acknowledged once in its own unit and passed to the chief', () => {
  for (const text of ['2 cajas', '1 caja', '3 cajas', '0 cajas', '4 sacos', '2,5 m²']) {
    const steps = [
      reply('CHIEF_DECISION', '3'),
      { stage: 'CHIEF_PLAN', status: 'BOTH' },
      sent('CHIEF_PLAN_ACK'),
      reply('WAREHOUSE_RECOUNT', 'si hay 5'),
      sent('WAREHOUSE_RECOUNT_ACK'),
      reply('FIELD_RECHECK', text),
    ];
    const ack = next(...steps);
    assert.equal(ack.stage, 'FIELD_RECHECK_ACK');
    assert.ok(!ack.ask && ack.text.includes(text) && ack.text.includes('Gracias'));
    const result = next(...steps, sent(ack.stage));
    assert.equal(result.stage, 'CHIEF_RESULT');
    assert.match(result.text, /5 unidades \(3 unidades menos que el registro\)/);
    assert.ok(result.text.includes('faltante neto ' + text + ' (equivalencia en unidades pendiente)'));
    assert.ok(draftForReview({ ...c, steps }).includes('Faltante neto informado · ' + text));
    const decision = next(...steps, sent(ack.stage), reply('CHIEF_RESULT', '4'));
    assert.equal(decision.choice, 'DRAFT');
    assert.doesNotMatch(decision.text, /Adquisiciones/i);
  }
});

test('stock comparisons require the same unit and a single clear quantity', () => {
  assert.equal(countOf('1 caja', 'cajas'), 1);
  assert.equal(countOf('2 cajas', 'unidad'), undefined);
  assert.equal(countOf('1,5 m2', 'm²'), 1.5);
  assert.equal(countOf('5 kilos', 'kg'), 5);
  assert.equal(readQuantity('Sí, hay 5', 'unidad').label, '5 unidades');
  for (const text of [
    '2 o 3 cajas',
    '2 cajas de 8',
    '3 cajas?',
    '2 entradas',
    '1,5 cajas',
    '2 kilos de pizza',
    '-2 cajas',
    '4 a 5',
  ])
    assert.equal(readQuantity(text, 'unidad'), undefined, text);
  const steps = [
    reply('CHIEF_DECISION', '1'),
    { stage: 'CHIEF_PLAN', status: 'STOCK' },
    sent('CHIEF_PLAN_ACK'),
    reply('WAREHOUSE_RECOUNT', 'Hay 2 cajas'),
    sent('WAREHOUSE_RECOUNT_ACK'),
  ];
  const result = next(...steps);
  assert.match(result.text, /stock físico 2 cajas.*equivalencia/);
  assert.doesNotMatch(result.text, /menos|más/);
});
