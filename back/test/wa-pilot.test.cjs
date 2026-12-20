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
const question = 'Hola Participante, soy el asistente de Dextraba. ' + notice +
  ' Obra piloto.\n¿Puedes confirmar?\nIncluye ' + ref + ' en tu respuesta.';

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
  return {
    async set(key, value, mode, expiry, condition) {
      assert.equal(mode, 'PXAT');
      assert.equal(expiry, Date.parse(process.env.SUPPLY_PILOT_EXPIRES_AT));
      assert.equal(condition, 'NX');
      if (data.has(key)) return null;
      data.set(key, value);
      return 'OK';
    },
    async get(key) { return data.get(key) ?? null; },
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
  await session.send({ ...job, to: store, message: question.replace(ref, '#DAAAAAAAA') });
  await session.send({ ...job, to: chief, message: question.split('\nIncluye')[0] });
  assert.deepEqual(sent.map(([to]) => to), ['123@lid', store + '@c.us', chief + '@c.us']);
  await assert.rejects(session.send({ ...job, to: store }));
  assert.equal(sent.length, 3);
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

test('pilot admits only direct text matching the issued reference and sender after restart', async t => {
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

test('pilot expiry is absolute and also checked after async resolution', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  configure(t);
  const { session, client, job, received, inbound, sent } = await setup(t);
  await session.send(job);
  client.getNumberId = async () => {
    t.mock.timers.tick(60_000);
    return { _serialized: store + '@c.us' };
  };
  const second = { ...job, to: store, message: question.replace(ref, '#DAAAAAAAA') };
  await assert.rejects(session.send(second));
  await assert.rejects(session.send(second));
  inbound();
  await setImmediate();
  assert.deepEqual(received, []);
  assert.equal(sent.length, 1);
});
