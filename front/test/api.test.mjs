import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

const output = await build({
  configFile: false,
  logLevel: 'silent',
  build: { ssr: 'src/lib/api.ts', write: false },
});
const tokens = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => tokens.get(key) ?? null,
    setItem: (key, value) => tokens.set(key, value),
    removeItem: (key) => tokens.delete(key),
  },
});

const openTab = (name) =>
  import('data:text/javascript,' + encodeURIComponent(output.output[0].code) + '#' + name);
const { api, setTokens, getAccessToken, clearTokens } = await openTab('first');

test('parallel WhatsApp polls renew an expired token only once', async (t) => {
  setTokens('expired', 'refresh');
  let refreshes = 0;
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    if (url.endsWith('/auth/refresh')) {
      refreshes++;
      return Response.json({ accessToken: 'new', refreshToken: 'rotated' });
    }
    return headers.Authorization === 'Bearer new'
      ? Response.json({ ok: true })
      : Response.json({}, { status: 401 });
  });
  const results = await Promise.all([api.waStatus(), api.waMessages()]);
  assert.equal(refreshes, 1);
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
});

test('an in-flight refresh cannot restore a session after logout', async (t) => {
  setTokens('expired', 'refresh');
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/auth/refresh')) {
      clearTokens();
      return Response.json({ accessToken: 'old', refreshToken: 'old' });
    }
    return Response.json({}, { status: 401 });
  });
  await assert.rejects(api.waStatus());
  assert.equal(getAccessToken(), null);
});

test('two tabs share one refresh when browser locks are available', async (t) => {
  // Provide a FIFO lock on Node versions without the Web Locks API.
  let wait = Promise.resolve();
  const locks = { request: (_name, fn) => (wait = wait.then(fn)) };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  setTokens('expired', 'shared');
  const second = await openTab('second');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    if (url.endsWith('/auth/refresh')) {
      calls++;
      return Response.json({ accessToken: 'renewed', refreshToken: 'next' });
    }
    return Response.json({}, { status: headers.Authorization === 'Bearer renewed' ? 200 : 401 });
  });
  await Promise.all([api.listUsers(), second.api.listProjects()]);
  assert.equal(calls, 1);
  assert.equal(second.getAccessToken(), 'renewed');
});

test('a stale tab cannot post, consume a late inbox response or clear another login', async (t) => {
  setTokens('litoral', 'refresh1');
  let requests = 0;
  let finish;
  t.mock.method(globalThis, 'fetch', () => {
    requests++;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const pending = api.waMessages();
  // A second window shares storage, but runs a separate module instance.
  const other = await openTab('other');
  other.setTokens('andes', 'refresh2');
  finish(Response.json([{ rawText: 'private' }]));
  await assert.rejects(pending);
  await assert.rejects(api.createProject({ code: 'OLD', name: 'Old draft' }));
  assert.equal(requests, 1);
  clearTokens();
  assert.equal(other.getAccessToken(), 'andes');
});

test('authenticated media download renews expired access token and returns blob', async (t) => {
  const mediaTab = await openTab('media');
  mediaTab.setTokens('expired', 'refresh-media');
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    if (url.endsWith('/auth/refresh')) {
      return Response.json({ accessToken: 'fresh', refreshToken: 'rotated-media' });
    }
    if (headers.Authorization !== 'Bearer fresh') {
      return Response.json({}, { status: 401 });
    }
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg' },
    });
  });
  const blob = await mediaTab.api.waMediaBlob('evt-1');
  assert.equal(blob.size, 3);
  assert.equal(blob.type, 'image/jpeg');
});

test('event stream rotates bearer credentials, decodes split frames and stops on logout', async (t) => {
  const tab = await openTab('events');
  tab.setTokens('expired', 'refresh');
  let signal;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.headers.Authorization]);
    if (url.endsWith('/auth/refresh')) return Response.json({ accessToken: 'new', refreshToken: 'rotated' });
    if (options.headers.Authorization === 'Bearer expired') return Response.json({}, { status: 401 });
    signal = options.signal;
    const bytes = new TextEncoder().encode(': keepalive\r\n\r\nid: 1\r\ndata: á\r\ndata: b\r\n\r\ndata: c\n\n');
    const body = new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        signal.addEventListener('abort', () => controller.close());
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  const messages = [];
  let synchronizations = 0;
  const stop = tab.subscribeToEvents(data => messages.push(data), () => synchronizations++);
  t.after(stop);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(messages, ['á\nb', 'c']);
  assert.deepEqual(calls.map(([url]) => url), ['/api/v1/events/stream', '/api/v1/auth/refresh', '/api/v1/events/stream']);
  assert.equal(calls.at(-1)[1], 'Bearer new');
  assert.equal(synchronizations, 1, 'synchronize pending alerts after stream renewal');
  tab.clearTokens();
  assert.equal(signal.aborted, true);
});

test('project writes carry the version the operator viewed and preserve conflict status', async t => {
  const tab = await openTab('editor');
  tab.setTokens('operator', 'refresh');
  const version = '2026-12-19T10:02:12.345Z';
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    writes.push({ url, method, body: body && JSON.parse(body) });
    return Response.json({ message: 'Actualiza los datos.' }, { status: 409 });
  });
  const conflict = { status: 409, message: 'Actualiza los datos.' };
  await assert.rejects(tab.api.updateProject('p', { name: 'Obra', siteFixedDailyClp: 0 }, version), conflict);
  await assert.rejects(tab.api.updateWorkingHours('p', { days: ['TUE'] }, version), conflict);
  await assert.rejects(tab.api.updateBuilding('p', 'b', { floors: 2 }, version), conflict);
  await assert.rejects(tab.api.deleteBuilding('p', 'b', version), conflict);
  assert.deepEqual(writes.map(w => w.method), ['PATCH', 'PATCH', 'PATCH', 'DELETE']);
  for (const w of writes.slice(0, 3)) assert.equal(w.body.expectedUpdatedAt, version);
  assert.equal(writes[3].url, '/api/v1/projects/p/buildings/b?expectedUpdatedAt=' + encodeURIComponent(version));
  tab.clearTokens();
});

test('receipt retries keep their key and only an explicit dispatch carries the reviewed WhatsApp preview', async t => {
  const tab = await openTab('dispatch');
  tab.setTokens('operator', 'refresh');
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    writes.push(JSON.parse(body));
    return Response.json({ ok: true });
  });
  const key = crypto.randomUUID();
  const receipt = { material: { kind: 'existing', resourceId: 'r' }, quantity: 2.5 };
  await tab.api.receiveMaterial('p', receipt, key);
  await tab.api.receiveMaterial('p', receipt, key);
  assert.deepEqual(writes[0], { ...receipt, idempotencyKey: key });
  assert.deepEqual(writes[0], writes[1]);
  const whatsapp = { phone: '56900000000', contactId: 'c', message: 'Compra', transportMode: 'sim', previewVersion: 'version' };
  await tab.api.requestDispatch('p', 'o', 7);
  await tab.api.requestDispatch('p', 'o', 7, { ...whatsapp, name: 'Proveedor' });
  assert.deepEqual(writes[2], { expectedRemainingQty: 7 });
  assert.deepEqual(writes[3], { expectedRemainingQty: 7, whatsapp });
  tab.clearTokens();
});
