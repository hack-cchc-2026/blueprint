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
