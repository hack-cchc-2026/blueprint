const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setImmediate } = require('node:timers/promises');
const { WhatsappSession } = require('../worker-wa/dist/session');

const sender = '12025550100';
const field = '12025550101';
const store = '12025550102';
const chief = '12025550103';
const projectId = 'pilot-project';
const notice = 'Prueba de coordinación, sin pedido real.';
const ref = '#D9BCDE021';
const stockRef = '#DAAAAAAAA';
const plainQuestion = 'Hola Participante, soy el asistente de Dextraba. ' + notice +
  ' Obra piloto.\n¿Puedes confirmar?';
const question = plainQuestion + '\nIncluye ' + ref + ' en tu respuesta.';

function configure(t, changes = {}) {
  const env = {
    SUPPLY_PILOT: 'true', SUPPLY_PROJECT_ID: projectId, SUPPLY_WHATSAPP_SENDER: '+' + sender,
    SUPPLY_FIELD_WORKER_PHONE: '+' + field, SUPPLY_WAREHOUSE_KEEPER_PHONE: '+' + store,
    SUPPLY_SITE_CHIEF_PHONE: '+' + chief, SUPPLY_SUPPLIER_PHONE: '+' + sender,
    SUPPLY_PILOT_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(), ...changes,
  };
  const previous = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(env)) {
      if (previous[name] == null) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  Object.assign(process.env, env);
}

function references() {
  const data = new Map();
  const read = key => {
    const entry = data.get(key);
    return entry && Date.now() < entry.expiry ? entry.value : null;
  };
  return {
    async set(key, value, mode, expiry, condition) {
      assert.equal(mode, 'PXAT');
      assert.ok(expiry > Date.now() && expiry <= Date.parse(process.env.SUPPLY_PILOT_EXPIRES_AT));
      if (condition === 'NX' && read(key) !== null) return null;
      data.set(key, { value, expiry });
      return 'OK';
    },
    async get(key) { return read(key); },
  };
}

async function setup(t, redis = references()) {
  const sent = [], received = [], states = [], lookups = [], chats = [], downloads = [];
  const client = Object.assign(new EventEmitter(), {
    initialize: async () => {}, destroy: async () => {},
    info: { wid: { user: sender } },
    getNumberId: async phone => { lookups.push(phone); return { _serialized: phone + '@c.us' }; },
    getContactLidAndPhone: async ([lid]) => [{ lid, pn: field + '@c.us' }],
    sendMessage: async (...args) => { sent.push(args); return { id: { _serialized: 'sent' }, ack: 2 }; },
  });
  const session = new WhatsappSession(() => client, async state => states.push(state),
    async msg => received.push(msg), redis);
  t.after(() => session.stop());
  await session.start();
  client.emit('ready');
  const job = { sessionId: states.at(-1).sessionId, to: field, projectId, message: question };
  const inbound = (patch = {}) => client.emit('message', {
    from: field + '@c.us', type: 'chat', id: { _serialized: 'incoming' },
    body: 'Confirmo ' + ref, timestamp: Math.floor(Date.now() / 1000),
    getChat: async () => { chats.push(1); }, downloadMedia: async () => { downloads.push(1); },
    ...patch,
  });
  return { session, client, sent, received, states, lookups, downloads, chats, job, inbound };
}

test('pilot refuses invalid settings before starting WhatsApp', t => {
  configure(t);
  for (const [key, value] of [
    ['SUPPLY_PROJECT_ID', ''], ['SUPPLY_WHATSAPP_SENDER', ''],
    ['SUPPLY_FIELD_WORKER_PHONE', '+' + store], ['SUPPLY_WAREHOUSE_KEEPER_PHONE', '+' + sender],
    ['SUPPLY_SUPPLIER_PHONE', '+' + field], ['SUPPLY_SITE_CHIEF_PHONE', '00'],
    ['SUPPLY_PILOT_EXPIRES_AT', ''], ['SUPPLY_PILOT_EXPIRES_AT', '2031-01-01T00:00:00'],
    ['SUPPLY_PILOT_EXPIRES_AT', '2025-02-30T10:00:00Z'],
  ]) {
    const previous = process.env[key];
    process.env[key] = value;
    assert.throws(() => new WhatsappSession(null, null, null, references()), /piloto/i);
    process.env[key] = previous;
  }
});

test('pilot only sends trial text from the expected sender to the three site phones', async t => {
  configure(t);
  const { session, client, job, sent, lookups } = await setup(t);
  for (const override of [
    { to: sender }, { to: '12025550199' }, { projectId: 'different' }, { projectId: undefined },
    { message: question.replace(notice, '') }, { message: 'Otro asunto\n' + question },
    { chatId: field + '@c.us' },
    { chatId: 'group@g.us' }, { media: { kind: 'image' } }, { sessionId: 'stale' },
  ]) await assert.rejects(session.send({ ...job, ...override }));
  client.info.wid.user = '12025550199';
  await assert.rejects(session.send(job));
  assert.deepEqual(lookups, []);
  client.info.wid.user = sender;
  client.getNumberId = async () => ({ $1: '123@lid' });
  await session.send(job);
  client.getNumberId = async phone => ({ _serialized: phone + '@c.us' });
  await session.send({ ...job, to: store, message: question.replace(ref, stockRef) });
  await session.send({ ...job, to: chief, message: plainQuestion });
  assert.deepEqual(sent.map(([to]) => to), ['123@lid', store + '@c.us', chief + '@c.us']);
  await assert.rejects(session.send({ ...job, to: store }));
  assert.equal(sent.length, 3);
});

test('live demo blocks queued jobs for field before looking up the number', async t => {
  configure(t, { HOSTED_PILOT: 'true', SUPPLY_SKIP_FIELD: 'true', SUPPLY_CHIEF_FOLLOWUP: 'true' });
  const { session, job, sent, lookups } = await setup(t);
  const live = { ...job, supplyStepId: 'reserved-step', to: store,
    message: '👋 Hola Pancho, soy el asistente de Dextraba.\n\n*Edificio Alerce*\n¿Cuánto material hay?' };
  for (const to of [field, sender]) await assert.rejects(session.send({ ...live, to }));
  await assert.rejects(session.send({ ...live, supplyStepId: undefined }));
  await assert.rejects(session.send({ ...live, message: 'Otro mensaje' }));
  assert.deepEqual(lookups, []);
  await session.send(live);
  const intro = '👋 Hola Claudio, soy el asistente de Dextraba.\n\n';
  const alert = { ...live, to: chief, message: intro + '*⚠️ Alerta de abastecimiento · Edificio Alerce*\n\n• Plan · 42 unidades' };
  await assert.rejects(session.send(alert));
  await assert.rejects(session.send({ ...alert, supplyReference: ref }));
  await session.send({ ...live, to: chief, supplyReference: ref,
    message: intro + '*📋 Decisión de jefatura · Edificio Alerce*\n\n¿Qué decisión registramos?' });
  assert.deepEqual(sent.map(([to]) => to), [store + '@c.us', chief + '@c.us']);
});

test('live demo accepts reserved follow-ups without repeating the greeting', async t => {
  configure(t, { HOSTED_PILOT: 'true', SUPPLY_SKIP_FIELD: 'true', SUPPLY_CHIEF_FOLLOWUP: 'true' });
  const { session, job, sent } = await setup(t);
  const clarify = { ...job, supplyStepId: 'clarify', supplyFollowUp: true, to: store, supplyReference: stockRef,
    message: '*Obra*\n💬 ¿Cuánto hay en bodega?' };
  await assert.rejects(session.send({ ...clarify, supplyFollowUp: false }));
  await assert.rejects(session.send({ ...clarify, supplyStepId: undefined }));
  await assert.rejects(session.send({ ...clarify, to: chief }));
  await assert.rejects(session.send({ ...clarify, message: '*Obra*\nOtro mensaje' }));
  await session.send(clarify);
  await session.send({ ...clarify, to: chief, supplyStepId: 'decision', supplyReference: ref,
    message: '*📋 Decisión de jefatura · Obra*\n\n¿Qué decisión registramos?' });
  for (const to of [store, chief])
    await session.send({ ...clarify, to, supplyStepId: 'ack-'+to, supplyReference: undefined,
      message: '*Obra*\n✅ Recibimos tu respuesta.' });
  assert.equal(sent.length, 4);
});

test('pilot checks the resolved number and rechecks the account after lookup', async t => {
  configure(t);
  const { session, client, job, sent } = await setup(t);
  for (const id of [store + '@c.us', 'group@g.us', 'status@broadcast']) {
    client.getNumberId = async () => ({ _serialized: id });
    await assert.rejects(session.send(job));
  }
  client.getNumberId = async () => {
    client.info.wid.user = '12025550199';
    return { _serialized: field + '@c.us' };
  };
  await assert.rejects(session.send(job));
  assert.deepEqual(sent, []);
});

test('legacy pilot accepts direct text with the correct visible reference and sender after restart', async t => {
  configure(t);
  const redis = references();
  const first = await setup(t, redis);
  await first.session.send(first.job);
  await first.session.stop();
  const { client, inbound, received, chats, downloads } = await setup(t, redis);
  for (const override of [
    { from: '12025550199@c.us' }, { from: store + '@c.us' }, { from: sender + '@c.us' },
    { from: '123@g.us', author: field + '@c.us' }, { from: 'status@broadcast' },
    { fromMe: true }, { isStatus: true }, { broadcast: true }, { isForwarded: true },
    { hasMedia: true }, { type: 'vcard' }, { body: 'conversación privada' },
    { body: 'Confirmo #DABCD1234' }, { body: ref + ' #D00000000' },
  ]) inbound(override);
  await setImmediate();
  assert.deepEqual(received, []);
  inbound();
  inbound({ from: '123@lid', body: 'Confirmo ' + ref.toLowerCase() });
  await setImmediate();
  assert.deepEqual(received.map(msg => msg.from), [field + '@c.us', field + '@c.us']);
  assert.ok(received.every(msg => msg.isGroup === false && !msg.media));
  client.info.wid.user = '12025550199';
  inbound();
  await setImmediate();
  assert.equal(received.length, 2);
  assert.deepEqual(downloads, []);
  assert.deepEqual(chats, []);
});

test('pilot accepts natural replies from each queried role after restart without exposing internal references', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Math.floor(Date.now() / 1000) * 1000 });
  configure(t, { SUPPLY_PILOT_EXPIRES_AT: new Date(Date.now() + 3_600_000).toISOString() });
  const redis = references();
  const first = await setup(t, redis);
  const job = { ...first.job, message: plainQuestion, supplyReference: ref };
  const fieldText = 'Faltan 34 unidades de cerámicos para la partida A-3';
  const stockText = 'Confirmo stock físico de 8 unidades';
  first.inbound({ body: fieldText });
  await setImmediate();
  assert.deepEqual(first.received, []);
  await first.session.send(job);
  await first.session.send({ ...job, to: store, supplyReference: stockRef });
  await first.session.send({ ...first.job, to: chief, message: plainQuestion });
  assert.deepEqual(first.sent.map(([, text]) => text), [plainQuestion, plainQuestion, plainQuestion]);
  await first.session.stop();
  const { inbound, received, downloads, chats } = await setup(t, redis);
  t.mock.timers.tick(3000);
  for (const patch of [
    { from: '12025550199@c.us' }, { from: chief + '@c.us' }, { from: sender + '@c.us' },
    { from: '123@g.us', author: field + '@c.us' }, { isForwarded: true },
    { fromMe: true }, { broadcast: true }, { hasMedia: true }, { type: 'vcard' },
    { body: fieldText + ' ' + stockRef }, { body: fieldText + ' #D1234ABCD' },
    { body: fieldText + ' ' + ref + ' ' + stockRef },
  ]) inbound({ body: fieldText, ...patch });
  await setImmediate();
  assert.deepEqual(received, []);
  inbound({ from: '123@lid', body: fieldText });
  await setImmediate();
  inbound({ from: store + '@c.us', body: stockText });
  await setImmediate();
  assert.deepEqual(received.map(({ from, body }) => [from, body]), [
    [field + '@c.us', fieldText], [store + '@c.us', stockText],
  ]);
  assert.deepEqual(downloads, []);
  assert.deepEqual(chats, []);
});

test('pilot only opens a 15 minute reply window following a private question to the same number', async t => {
  const start = Math.floor(Date.now() / 1000);
  t.mock.timers.enable({ apis: ['Date'], now: start * 1000 });
  configure(t, { SUPPLY_PILOT_EXPIRES_AT: new Date(Date.now() + 3_600_000).toISOString() });
  const { session, job, received, inbound } = await setup(t);
  const body = 'Faltan 34 unidades de cerámicos en A-3';
  await session.send({ ...job, message: plainQuestion, supplyReference: ref });
  inbound({ body, timestamp: start - 60 });
  inbound({ body, from: store + '@c.us' });
  await setImmediate();
  assert.deepEqual(received, []);
  t.mock.timers.tick(899_000);
  inbound({ body });
  await setImmediate();
  assert.deepEqual(received.map(m => m.body), [body]);
  t.mock.timers.tick(2000);
  inbound({ body: 'Después del plazo' });
  inbound({ body: 'Después del plazo ' + ref });
  await setImmediate();
  assert.equal(received.length, 1);
});

test('pilot rejects invalid, conflicting or replayed internal references before delivery', async t => {
  configure(t);
  const { session, job, sent } = await setup(t);
  const hidden = { ...job, message: plainQuestion, supplyReference: ref };
  await assert.rejects(session.send({ ...hidden, supplyReference: 'malformed' }));
  await assert.rejects(session.send({ ...hidden, to: chief }));
  await assert.rejects(session.send({ ...hidden, message: question.replace(ref, stockRef) }));
  await session.send(hidden);
  await assert.rejects(session.send(hidden));
  await assert.rejects(session.send({ ...hidden, to: store }));
  assert.equal(sent.length, 1);
});

test('an unacknowledged question never opens a private conversation', async t => {
  configure(t);
  const { session, client, job, received, inbound } = await setup(t);
  client.sendMessage = async () => ({ id: { _serialized: 'failed' }, ack: -1 });
  const hidden = { ...job, message: plainQuestion, supplyReference: ref };
  await assert.rejects(session.send(hidden));
  inbound({ body: 'Mensaje sin relación con la obra' });
  inbound({ body: 'Mensaje con referencia interna ' + ref });
  await setImmediate();
  assert.deepEqual(received, []);
  await assert.rejects(session.send(hidden), /piloto/i);
});

test('a clarification replaces the previous window for that recipient only', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Math.floor(Date.now() / 1000) * 1000 });
  configure(t);
  const { session, job, received, inbound } = await setup(t);
  const hidden = { ...job, message: plainQuestion, supplyReference: ref };
  await session.send(hidden);
  await session.send({ ...hidden, to: store, supplyReference: stockRef });
  const oldTimestamp = Date.now() / 1000;
  t.mock.timers.tick(10_000);
  await session.send({ ...hidden, supplyReference: '#DCCCC1234' });
  inbound({ body: 'Respuesta de la primera consulta', timestamp: oldTimestamp });
  inbound({ body: 'Respuesta de la primera consulta ' + ref });
  await setImmediate();
  assert.deepEqual(received, []);
  inbound({ body: 'Se necesitan 34 unidades' });
  inbound({ body: 'Tengo 8 unidades', from: store + '@c.us', timestamp: oldTimestamp });
  await setImmediate();
  assert.deepEqual(received.map(m => m.body).sort(), ['Se necesitan 34 unidades', 'Tengo 8 unidades']);
});

test('pilot expiry is absolute and also checked after async resolution', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  configure(t);
  const { session, client, job, received, inbound, sent } = await setup(t);
  await session.send(job);
  client.getNumberId = async () => {
    t.mock.timers.tick(60_000);
    return { _serialized: store + '@c.us' };
  };
  const second = { ...job, to: store, message: question.replace(ref, stockRef) };
  await assert.rejects(session.send(second));
  await assert.rejects(session.send(second));
  inbound();
  await setImmediate();
  assert.deepEqual(received, []);
  assert.equal(sent.length, 1);
});

test('reconnection recovers only the latest reply from the scoped open question', async t => {
  configure(t);
  const pilot = require('../worker-wa/dist/pilot').supplyPilot(references());
  const address = field+'@c.us';
  const message = {type:'chat',body:'Recibido',from:address,timestamp:Math.floor(Date.now()/1000),id:{_serialized:'qa'}};
  let reads = 0;
  const client = {info:{wid:{user:sender}},async getChatById(id) {
    reads++;
    assert.equal(id,address);
    return {fetchMessages:async opts=>{assert.deepEqual(opts,{limit:1,fromMe:false});return [message]}};
  }};
  assert.equal(await pilot.recover(client,field),null);
  await pilot.authorize(client,address,field,plainQuestion,ref);
  await pilot.sent(field,ref);
  for(const to of [chief,store,sender])assert.equal(await pilot.recover(client,to),null);
  assert.equal(reads,0);
  message.timestamp=Math.floor(Date.now()/1000);
  assert.equal((await pilot.recover(client,field)).body,'Recibido');
  message.timestamp-=60;
  assert.equal(await pilot.recover(client,field),null);
  message.timestamp+=60;
  message.from=store+'@c.us';
  assert.equal(await pilot.recover(client,field),null);
  message.from=address;message.hasMedia=true;
  assert.equal(await pilot.recover(client,field),null);
});

test('only a new post-call decision opens a private chief reply window', async t=>{
  configure(t,{HOSTED_PILOT:'true',SUPPLY_CHIEF_FOLLOWUP:'true'});
  const {session,inbound,received,job}=await setup(t);
  const from=chief+'@c.us';
  const notice={...job,to:chief,message:plainQuestion};
  await session.send(notice);
  inbound({from,body:'1'});
  await setImmediate();
  assert.equal(received.length,0);
  await assert.rejects(session.send({...notice,supplyReference:ref}));
  await session.send({...notice,message:plainQuestion+'\n📋 Decisión de jefatura',supplyReference:ref});
  inbound({from,body:'1',timestamp:Math.floor(Date.now()/1000)-20});
  inbound({from,body:'1 '+ref});
  inbound({from,body:'2',isGroup:true,fromMe:true});
  inbound({from,body:'3'});
  await setImmediate();
  assert.deepEqual(received.map(m=>m.body),['3']);
});

test('hosted round stops traffic without logging out the linked device', async t => {
  configure(t, { HOSTED_PILOT:'true', WA_ROUND_IDLE:'false' });
  const { session, client, job, received, inbound, states } = await setup(t);
  let logouts = 0, destroyed = 0;
  client.logout = async () => { logouts++; };
  client.destroy = async () => { destroyed++; };
  await session.send(job);
  session.pauseRound();
  inbound();
  await setImmediate();
  assert.deepEqual(received, []);
  await assert.rejects(session.send({...job, message:plainQuestion}));
  assert.equal(states.at(-1).status, 'CONNECTED');
  assert.equal(destroyed, 0);
  process.env.SUPPLY_PROJECT_ID = 'next-project';
  await session.switchRound();
  const nextId = states.at(-1).sessionId;
  assert.notEqual(nextId, job.sessionId);
  assert.equal(states.at(-1).status, 'CONNECTED');
  assert.equal(destroyed, 0);
  inbound();
  await setImmediate();
  assert.deepEqual(received, []);
  await assert.rejects(session.send(job));
  await assert.rejects(session.send({...job, sessionId:nextId}));
  await session.send({...job, sessionId:nextId, projectId:'next-project'});
  await session.stop();
  assert.equal(destroyed, 1);
  assert.equal(logouts, 0);
});

test('hosted standby can restore an expired device without reopening its round', async t => {
  configure(t, { HOSTED_PILOT:'true', WA_ROUND_IDLE:'true', SUPPLY_PILOT_EXPIRES_AT:new Date(0).toISOString() });
  const { session, job, states } = await setup(t);
  assert.equal(states.at(-1).status, 'CONNECTED');
  await assert.rejects(session.send(job));
});
