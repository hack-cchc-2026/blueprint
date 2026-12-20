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
  assert.equal(next({ ...sent('CHIEF_DECISION'), deadline: new Date(0) }).choice, 'NO_REPLY');
  assert.equal(next(sent('CHIEF_DECISION')), undefined);
});
test('all five decisions end with one receipt to the chief and no further action', () => {
  for (const [n, choice] of [
    ['1', 'STOCK'],
    ['2', 'FIELD'],
    ['3', 'BOTH'],
    ['4', 'DRAFT'],
    ['5', 'PAUSE'],
  ]) {
    const answer = reply('CHIEF_DECISION', n);
    const action = next(answer);
    assert.equal(action.choice, choice);
    const plan = { stage: action.stage, status: action.choice, detail: action.text };
    const ack = next(answer, plan);
    assert.equal(ack.stage, 'CHIEF_PLAN_ACK');
    assert.equal(ack.role, 'SITE_CHIEF');
    assert.equal(ack.ask, false);
    assert.match(ack.text, /Registramos tu decisión.*El ensayo terminó.*Gracias/);
    assert.doesNotMatch(ack.text, /Pediré|Consultaré|Preparé|¿/);
    assert.equal(next(answer, plan, sent(ack.stage)), undefined);
    assert.equal(next(answer, plan, sent(ack.stage), reply('WAREHOUSE_RECOUNT', '5')), undefined);
  }
});

const { readQuantity } = require('../api/dist/automations/supply-quantity');
test('chief receives the confirmed initial figures including explicit package units', () => {
  const steps = [
    reply('FIELD_WORKER', '22'),
    reply('FIELD_CLARIFY', 'Confirmo'),
    reply('WAREHOUSE_KEEPER', '4'),
    reply('WAREHOUSE_CLARIFY', 'Si'),
  ];
  assert.match(
    chiefBrief({ ...c, steps }, 42, 'En tres días'),
    /4 unidades.*4 unidades menos.*22 unidades.*El ensayo termina con tu decisión/s,
  );
  for (const text of ['2 cajas', '1 caja', '3 cajas', '0 cajas', '4 sacos', '2,5 m²']) {
    assert.ok(chiefBrief({ ...c, steps: [reply('FIELD_WORKER', text)] }, 42, 'En tres días').includes(text));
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
  const brief = chiefBrief({ ...c, steps: [reply('WAREHOUSE_KEEPER', 'Hay 2 cajas')] }, 42, 'En tres días');
  assert.match(brief, /2 cajas.*equivalencia/);
  assert.doesNotMatch(brief, / (?:menos|más)\b/);
});
