const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RoleSimulatorService } = require('../api/dist/omnichannel/role-simulator.service');
const { evaluateWorkingHoursWindow } = require('@destraba/shared');

const target = '+56900000000';
const start = new Date('2026-12-20T02:59:00Z');
const timestamp = '2026-12-20T02:59:50Z';
const endedAt = '2026-12-20T03:00:01Z';
const answer = 'Confirmo que llegan 15 unidades mañana entre las 9 y las 11';
const assistant = { role: 'assistant', timestamp, text: '¿Puede enviar 20 unidades el 22 de diciembre?' };
const closed = { source: 'openai', timestamp: '2026-12-20T03:00:02Z', event: 'session.closed' };
const call = {
  transportMode: 'real', direction: 'outbound', to: target, status: 'completed', callSid: 'fixture',
  createdAt: start.toISOString(), endedAt, logs: [closed], summary: 'Se acordó una entrega.',
  transcript: [assistant, { role: 'user', timestamp, text: answer }],
};

function result(snapshot, now = '2026-12-20T03:00:03Z') {
  const { voiceResult } = require('../api/dist/automations/voice-result');
  return voiceResult(snapshot, target, start, new Date(now));
}

test('waits through late fragments until Live closes or 20s elapse after the callback', () => {
  const first = { ...call, logs: [{ source: 'twilio', event: 'ws.close' }], transcript: [assistant] };
  assert.equal(result(first).kind, 'wait');
  const second = { ...first, transcript: call.transcript };
  assert.equal(result(second, '2026-12-20T03:00:20.999Z').kind, 'wait');
  const reply = { kind: 'reply', text: answer, at: new Date(timestamp) };
  assert.deepEqual(result(second, '2026-12-20T03:00:21Z'), reply);
  assert.deepEqual(result(call), reply);
  assert.deepEqual(result({ ...call, logs: [closed, closed] }), reply);
});

test('a missing or open call times out to review and never advances the ladder', () => {
  for (const snapshot of [undefined, { ...call, status: 'in-progress', endedAt: undefined }]) {
    assert.equal(result(snapshot).kind, 'wait');
    assert.equal(result(snapshot, '2026-12-20T03:14:00Z').kind, 'unknown');
  }
});

test('only a direct real contact transcript can be used to infer a commitment', () => {
  for (const change of [
    { transcript: [] }, { transcript: [assistant] }, { direction: 'inbound' }, { transportMode: 'sim' },
    { status: 'failed' }, { status: 'canceled' }, { to: '+56900000001' },
    { transcript: [{ role: 'user', timestamp, text: '    ' }] },
  ]) assert.equal(result({ ...call, ...change }).kind, 'unknown', JSON.stringify(change));
});

test('busy, no-answer and a voicemail greeting differ from a refusal to be contacted', () => {
  for (const status of ['busy', 'no-answer']) {
    assert.equal(result({ ...call, transcript: [], logs: [], status }).kind, 'no-answer');
  }
  const response = text => result({ ...call, transcript: [assistant, { role: 'user', timestamp, text }] });
  assert.equal(response('Buzón de voz, deje su mensaje después del tono.').kind, 'no-answer');
  assert.equal(response('Intenté llamarles y me salió el buzón de voz. Confírmame el dato.').kind, 'reply');
  assert.equal(response('No puedo despachar mañana.').kind, 'reply');
  for (const text of ['No me vuelvan a llamar', 'No quiero que me contacten más.', 'Borra mi número, por favor.',
    'No me llames de nuevo', 'No quiero recibir llamadas.', 'No me contacten por WhatsApp.']) {
    assert.equal(response(text).kind, 'opt-out', text);
  }
});

const simulator = new RoleSimulatorService({ user: { findMany: async () => [] } });
simulator.getModel = () => null;
const objective = 'Confirmar el despacho de insumos para la obra.';
const expected = ['fecha_despacho_iso', 'cantidad_confirmada', 'franja_horaria', 'compromiso'];
const evaluate = (interactionText, expectedFields = expected, referenceDate = '2026-12-19') =>
  simulator.evaluateMissionOutcome({
    interactionText, expectedFields, referenceDate, objective, channel: 'Llamada', contactName: 'Proveedor QA',
  });

test('the provider, not the assistant or scan time, determines the confirmed arrival in Chile', async () => {
  const reply = result({ ...call, transcript: [
    { role: 'user', timestamp: start.toISOString(), text: 'Sí, lo escucho.' },
    ...call.transcript, { role: 'user', timestamp: endedAt, text: '¡Chao!' },
  ] });
  const local = evaluateWorkingHoursWindow(reply.at, { timezone: 'America/Santiago' }).localDate;
  const outcome = await evaluate(reply.text, expected, local);
  assert.equal(outcome.achieved, true);
  assert.equal(outcome.extractedData.fecha_despacho_iso, '2026-12-20');
  assert.equal(outcome.extractedData.fecha_llegada_iso, '2026-12-20');
  assert.equal(outcome.extractedData.tipo_entrega, 'llegada');
  assert.equal(outcome.extractedData.franja_horaria, '09:00–11:00');
  assert.equal(outcome.extractedData.cantidad_confirmada, '15 unidades');
  assert.equal(outcome.extractedData.unidad, 'unidades');
  assert.equal(outcome.extractedData.compromiso, 'Sí, lo escucho. ' + answer + ' ¡Chao!');
  assert.equal(outcome.usedLlm, false);
});

test('keeps the source phrase for dispatch and converts only explicit local dates and times', async () => {
  for (const [phrase, iso, window] of [
    ['hoy a las 15:30', '2026-12-19', '15:30'],
    ['mañana 08:30 hrs', '2026-12-20', '08:30'],
    ['pasado mañana de 10:00 a 11:30', '2026-12-21', '10:00–11:30'],
    ['21/12 a las 11:15', '2026-12-21', '11:15'],
    ['22/12/2026 entre 9 y 10', '2026-12-22', '09:00–10:00'],
    ['23 de diciembre de 2026 a las 14', '2026-12-23', '14:00'],
    ['2027-01-02 a las 2:00 pm', '2027-01-02', '14:00'],
  ]) {
    const text = 'Confirmo despacho parcial de 6 unidades desde planta para ' + phrase + '.';
    const outcome = await evaluate(text);
    assert.equal(outcome.achieved, true, phrase);
    assert.equal(outcome.extractedData.fecha_despacho_iso, iso);
    assert.equal(outcome.extractedData.tipo_entrega, 'despacho');
    assert.equal(outcome.extractedData.fecha_llegada_iso, undefined);
    assert.equal(outcome.extractedData.franja_horaria, window);
    assert.equal(outcome.extractedData.despacho_parcial, '6 unidades');
    assert.equal(outcome.extractedData.compromiso, text);
  }
  const rollover = await evaluate('Confirmamos la entrega mañana de 15 WC a las 09:00.', expected, '2026-12-31');
  assert.equal(rollover.extractedData.fecha_despacho_iso, '2027-01-01');
});

test('rejects missing evidence, invalid dates or times, conflicting quantities and ambiguous answers offline', async () => {
  for (const text of [
    '', 'Sí, te escucho.', 'Gracias, chao.', 'Me llegó tu mensaje, mañana te confirmo.',
    'Puede que lleguen 15 unidades mañana entre las 9 y las 11.',
    'No puedo confirmar el despacho de 15 unidades mañana a las 09:00.',
    'Confirmo despacho de 15 unidades si consigo camión mañana a las 09:00.',
    'Confirmo despacho mañana, sujeto a que se apruebe, 15 unidades a las 9.',
    'Confirmo que llegan 15 unidades mañana.', 'Confirmo que llegan mañana a las 09:00.',
    'Confirmo despacho de 15 unidades el jueves a las 09:00.',
    'Confirmo despacho de 15 unidades mañana o pasado mañana a las 09:00.',
    'Confirmo despacho de 15 unidades mañana a las 29:70.',
    'Confirmo despacho de 15 unidades mañana entre las 11 y las 9.',
    'Confirmo despacho de 15 unidades mañana a las 9 o a las 10.',
    'Confirmo despacho de 15 unidades en la mañana a las 9.',
    'Confirmo despacho mañana de 0 unidades a las 9.',
    'Confirmo despacho de 15 unidades mañana entre las 9 y las 11. Mejor 8 unidades.',
    'Confirmo despacho de 15 unidades el 2026-02-31 a las 09:00.',
    'Confirmo despacho de 15 unidades el 2025-06-10 a las 09:00.',
  ]) {
    assert.equal((await evaluate(text)).achieved, false, text);
  }
  for (const text of [
    'Podemos despachar mañana.', 'Confirmo despacho mañana si consigo el camión.',
    'Confirmo la recepción del correo de despacho para mañana.',
    'Confirmo stock hoy. El camión está en revisión.',
    'Confirmo que el despacho se postergó para mañana.',
  ]) assert.equal((await evaluate(text, ['fecha_despacho', 'compromiso'])).achieved, false, text);
});

test('the offline simulator supplies one explicit date without inventing the requested quantity', async () => {
  const dialogue = await simulator.simulateVoiceDialogue({
    tenantId: 'qa', tenantName: 'QA', toPhone: 'fixture', objective,
  });
  const reply = dialogue.turns.filter(turn => turn.role === 'user').map(turn => turn.text).join(' ');
  assert.equal((await evaluate(reply, ['fecha_despacho_iso', 'compromiso'])).achieved, true);
  assert.equal((await evaluate(reply)).achieved, false);
});

test('offline field, stock and supplier simulations answer their own questions using the scenario quantities', async () => {
  const { fieldReply, stockReply } = require('../api/dist/automations/supply-policy');
  const input = { tenantId: 'qa', tenantName: 'QA', toPhone: 'fixture' };
  const field = await simulator.simulateWhatsappReply({
    ...input, outboundMessage: '¿Qué falta en SEM-01 y cuánto necesitan? El plan indica 15 unidad pendientes de sanitarios. Cuéntame si cambió la necesidad.',
  });
  assert.ok(fieldReply(field.replyText, 'sanitarios', ['SEM-01']));
  assert.match(field.replyText, /15/);
  const store = await simulator.simulateWhatsappReply({
    ...input, outboundMessage: '¿Cuánto stock físico de sanitarios hay disponible? El registro indica 5 unidad. Confirma la cantidad o indica si hay alguna guía sin ingresar.',
  });
  assert.equal(stockReply(store.replyText, 5, 'unidad'), 'confirmed');
  const call = await simulator.simulateVoiceDialogue({
    ...input, objective: 'Pregunta por sanitarios. Faltan 15 unidad. Averigua cuánto puede entregar, la fecha y franja de llegada a obra.',
  });
  const commitment = await evaluate(call.turns.filter(turn => turn.role === 'user').map(turn => turn.text).join(' '));
  assert.equal(commitment.achieved, true);
  assert.match(commitment.extractedData.cantidad_confirmada, /^15 unidades/);
  assert.match(call.summary, /simulaci/i);
});

test('handles spoken quantities and hours without treating ranges or uncertainty as fixed commitments', async () => {
  const spoken = 'Confirmo que mañana llegan quince unidades entre las nueve y las once.';
  const { achieved, extractedData } = await evaluate(spoken);
  assert.equal(achieved, true);
  assert.equal(extractedData.cantidad_confirmada, '15 unidades');
  assert.equal(extractedData.franja_horaria, '09:00–11:00');
  assert.equal(extractedData.compromiso, spoken);
  assert.equal((await evaluate('Confirmo entrega de 15 unidades mañana de 2 a 4 de la tarde.'))
    .extractedData.franja_horaria, '14:00–16:00');
  const explicit = await evaluate('Confirmo entrega de quince unidades el veinte de diciembre a las nueve y media.');
  assert.equal(explicit.extractedData.fecha_despacho_iso, '2026-12-20');
  assert.equal(explicit.extractedData.franja_horaria, '09:30');
  for (const text of [
    'Confirmo despacho de 5 o 15 unidades mañana a las 9.',
    'Confirmo despacho de entre 5 y 15 unidades mañana a las 9.',
    'Confirmo despacho de 10 a 15 unidades mañana a las 9.',
    'Confirmo despacho de unas 15 unidades mañana a las 9.',
    'Confirmo despacho de 15 unidades mañana a las 9, pero podría cambiar.',
    'Confirmo despacho de 15 unidades mañana o el jueves a las 9.',
    'Confirmo despacho de 15 unidades mañana a las 9 menos diez.',
    'Confirmo que llegan 15 unidades mañana a las 9 y treinta y cinco.',
    'Confirmo que llegan 15 unidades mañana entre 9 y 10, salvo que falte el camión.',
    'Confirmo despacho de ciento quince unidades mañana a las 9.',
    'Confirmo el despacho de 15 unidades mañana a las 9 y la llegada a las 15.',
    'Confirmo que llegan 15 unidades mañana a las 9. Me equivoqué.',
    'Confirmo que llegan 15 unidades mañana entre las 9 y las 31.',
  ]) assert.equal((await evaluate(text)).achieved, false, text);
});
