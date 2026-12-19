const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { setImmediate } = require('node:timers/promises');
const { WhatsappSession } = require('../worker-wa/dist/session');

function fakeClient() {
  return Object.assign(new EventEmitter(), {
    initialize: async () => {},
    destroy: async () => {},
    info: { pushname: 'Obra', wid: { user: '56912345678' } },
    getNumberId: async phone => phone === '56912345678' ? { _serialized: 'resolved@c.us' } : null,
    sendMessage: async function (...args) { this.emit('sent', ...args); return { id: { _serialized: 'sent' } }; },
  });
}

async function setup(t) {
  const client = fakeClient();
  const states = [];
  const messages = [];
  const session = new WhatsappSession(
    () => client,
    async state => states.push(state),
    async msg => messages.push(msg),
  );
  t.after(() => session.stop());
  await session.start();
  return { session, client, states, messages };
}

test('a late QR render cannot overwrite a newer connection or expose a code', async t => {
  const { client, states } = await setup(t);
  let finishQr;
  t.mock.method(require('qrcode'), 'toDataURL', () => new Promise(resolve => { finishQr = resolve; }));
  client.emit('qr', 'pairing-code');
  client.emit('authenticated');
  client.emit('ready');
  finishQr('old qr');
  await setImmediate();
  assert.equal(states.at(-1).status, 'CONNECTED');
  assert.equal(states.at(-1).qrDataUrl, null);
});

test('disconnect and shutdown invalidate a ready sender immediately', async t => {
  const { session, client, states } = await setup(t);
  client.emit('ready');
  const { sessionId } = states.at(-1);
  assert.ok(sessionId);
  client.emit('disconnected', 'LOGOUT');
  assert.equal(states.at(-1).status, 'DISCONNECTED');
  await assert.rejects(session.send({ sessionId, to: '56912345678', message: 'aviso' }));
  await session.stop();
  assert.equal(states.at(-1).status, 'OFFLINE');
  assert.equal(states.at(-1).info, null);
});

test('the worker retries after authentication failure and ignores old client events', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const clients = [];
  const states = [];
  const session = new WhatsappSession(() => {
    const c = fakeClient();
    clients.push(c);
    return c;
  }, async state => states.push(state), async () => {});
  t.after(() => session.stop());
  await session.start();
  clients[0].emit('auth_failure', 'invalid');
  assert.equal(states.at(-1).status, 'AUTH_FAILURE');
  t.mock.timers.tick(15000);
  await setImmediate();
  assert.equal(clients.length, 2);
  clients[1].emit('ready');
  clients[0].emit('disconnected');
  assert.equal(states.at(-1).status, 'CONNECTED');
});

test('uses the resolved WhatsApp ID and fails on unknown, stale or unconfirmed sends', async t => {
  const { session, client, states } = await setup(t);
  client.emit('ready');
  const job = { sessionId: states.at(-1).sessionId, to: '56912345678', message: 'aviso' };
  const sent = once(client, 'sent');
  await session.send(job);
  assert.deepEqual(await sent, ['resolved@c.us', 'aviso', { sendSeen: false, waitUntilMsgSent: true }]);
  await assert.rejects(session.send({ ...job, to: '56900000000' }));
  await assert.rejects(session.send({ ...job, sessionId: 'previous' }));
  client.sendMessage = async () => undefined;
  await assert.rejects(session.send(job));
});

test('rejects status updates and echoes, resolves a group LID even if chat lookup fails', async t => {
  const { client, messages } = await setup(t);
  client.emit('ready');
  client.getContactLidAndPhone = async () => [{ pn: '56912345678@c.us', lid: '123@lid' }];
  const message = {
    from: '456@g.us', author: '123@lid', id: { _serialized: 'msg:device' }, body: 'aviso',
    timestamp: 1700000000, getChat: async () => { throw Error('chat not cached'); },
  };
  client.emit('message', { ...message, isStatus: true });
  client.emit('message', { ...message, fromMe: true });
  client.emit('message', { ...message, from: 'status@broadcast' });
  client.emit('message', { ...message, body: '  ' });
  client.emit('message', message);
  await setImmediate();
  assert.deepEqual(messages, [{
    from: '456@g.us', author: '56912345678@c.us', isGroup: true, chatName: '456@g.us',
    externalId: 'msg:device', body: 'aviso', timestampIso: '2023-11-14T22:13:20.000Z',
  }]);
});


test('the worker distinguishes a device receipt from acceptance by WhatsApp', async t => {
  const { session, client, states } = await setup(t);
  client.emit('ready');
  const job = { sessionId: states.at(-1).sessionId, to: '56912345678', message: 'aviso' };
  for (const [ack, delivered] of [[1, false], [2, true], [3, true], [4, true]]) {
    client.sendMessage = async () => ({ id: { _serialized: 'sent' }, ack });
    assert.deepEqual(await session.send(job), { delivered });
  }
});

test('a provider error acknowledgment is not a successful send', async t => {
  const { session, client, states } = await setup(t);
  client.emit('ready');
  client.sendMessage = async () => ({ id: { _serialized: 'sent' }, ack: -1 });
  await assert.rejects(session.send({
    sessionId: states.at(-1).sessionId, to: '56912345678', message: 'aviso',
  }));
});

test('stale QR data is cleared even when the browser stops emitting events', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  const { client, states } = await setup(t);
  t.mock.method(require('qrcode'), 'toDataURL', async () => 'data:image/png;base64,AA==');
  client.emit('qr', 'pairing-code');
  await setImmediate();
  assert.equal(states.at(-1).status, 'QR_READY');
  t.mock.timers.tick(70000);
  assert.equal(states.at(-1).status, 'DISCONNECTED');
  assert.equal(states.at(-1).qrDataUrl, null);
});

test('browser startup removes only the cookie that routes WhatsApp Web to /login/', async t => {
  const { createClient } = require('../worker-wa/dist/client');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'wa-test-'));
  t.after(() => fs.rmdirSync(dir));
  const client = createClient('test', dir);
  const removed = [];
  const route = { name: 'wa_ul', domain: '.whatsapp.com', path: '/' };
  client.pupPage = {
    cookies: async url => url === 'https://web.whatsapp.com/' ? [
      route, { ...route, name: 'wa_lang_pref' }, { ...route, name: 'session' },
    ] : [],
    deleteCookie: async cookie => removed.push(cookie),
  };
  await client.authStrategy.afterBrowserInitialized();
  assert.deepEqual(removed, [route]);
});

test('downloads supported image, audio PTT and PDF attachments even without text body', async t => {
  const { client, messages } = await setup(t);
  client.emit('ready');
  const sample = Buffer.from('contenido-prueba').toString('base64');
  const base = {
    from: '56912345678@c.us',
    body: '',
    hasMedia: true,
    timestamp: 1700000000,
    getChat: async () => ({ name: 'Terreno' }),
  };

  client.emit('message', {
    ...base,
    id: { _serialized: 'media:img' },
    downloadMedia: async () => ({ mimetype: 'image/jpeg', data: sample, filename: 'foto.jpg' }),
  });
  client.emit('message', {
    ...base,
    id: { _serialized: 'media:ptt' },
    downloadMedia: async () => ({ mimetype: 'audio/ogg; codecs=opus', data: sample }),
  });
  client.emit('message', {
    ...base,
    id: { _serialized: 'media:pdf' },
    body: 'Guía de despacho',
    downloadMedia: async () => ({ mimetype: 'application/pdf', data: sample, filename: 'guia-412.pdf' }),
  });
  client.emit('message', {
    ...base,
    id: { _serialized: 'media:video' },
    downloadMedia: async () => ({ mimetype: 'video/mp4', data: sample }),
  });
  await setImmediate();

  assert.equal(messages.length, 3);
  assert.equal(messages[0].media.kind, 'image');
  assert.equal(messages[0].media.mimetype, 'image/jpeg');
  assert.equal(messages[1].media.kind, 'audio');
  assert.equal(messages[1].media.mimetype, 'audio/ogg');
  assert.equal(messages[2].media.kind, 'document');
  assert.equal(messages[2].media.filename, 'guia-412.pdf');
  assert.equal(messages[2].body, 'Guía de despacho');
});
