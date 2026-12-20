const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const voicePrisma = require('./voice-prisma.cjs');
const twilio = require('twilio');
const { AuthService } = require('../api/dist/auth/auth.service');
const { VoiceService } = require('../api/dist/voice/voice.service');
const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');
const { NotificationDispatcherService } = require('../api/dist/omnichannel/notification-dispatcher.service');
const { detectBlockerSignal, reportedDelay } = require('../api/dist/governance/realtime-events.service');

Object.assign(process.env, {
  WA_DEFAULT_TENANT_SLUG: 'andes', VOICE_DEFAULT_TENANT_SLUG: 'andes', WA_TRANSPORT: 'real',
  VOICE_TRANSPORT: 'real', TWILIO_ACCOUNT_SID: 'qa-account', TWILIO_AUTH_TOKEN: 'fixture',
  TWILIO_API_KEY_SID: '', TWILIO_API_KEY_SECRET: '', TWILIO_PHONE_NUMBER: '+56900000000',
  PUBLIC_BASE_URL: 'https://qa.example.test', OPENAI_API_KEY: 'test-only',
  OPENAI_LIVE_MODEL: '', OPENAI_LIVE_BACKEND_MODEL: '', OPENAI_REALTIME_MODEL: 'gpt-realtime',
});
const ctx = { tenantId: 'one', tenantSlug: 'andes', tenantRole: 'TENANT_ADMIN', userId: 'admin', projectRoles: [] };
const other = { ...ctx, tenantId: 'two', tenantSlug: 'litoral' };
const member = { ...ctx, tenantRole: 'MEMBER', projectRoles: [{ projectId: 'assigned', role: 'AUDITOR_ITO' }] };
const to = '+56900000000';

test('public registration cannot claim the configured inbound voice or WhatsApp tenant', async t => {
  const slug = process.env.VOICE_DEFAULT_TENANT_SLUG;
  t.after(() => { process.env.VOICE_DEFAULT_TENANT_SLUG = slug; });
  process.env.VOICE_DEFAULT_TENANT_SLUG = ' voice-qa ';
  const table = { findUnique: async () => null };
  const auth = new AuthService({ user: table, tenant: table });
  for (const companySlug of ['voice-qa', 'andes']) {
    await assert.rejects(auth.registerTenant({
      companyName: 'QA', companySlug, fullName: 'Tester', email: 'qa@example.test', password: 'QA-test-123',
    }), { status: 409 });
  }
});

function voiceFixture() {
  return new VoiceService(voicePrisma());
}

function readyVoice(t, values = {}) {
  const env = {
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32), TWILIO_API_KEY_SID: 'SK' + '2'.repeat(32),
    TWILIO_API_KEY_SECRET: 'fixture-api-key', TWILIO_AUTH_TOKEN: 'fixture-token',
    VOICE_ALLOWED_DESTINATION: '', VOICE_TRIAL_KEY: '', AUTO_SEED_DEMO: 'false',
    NODE_ENV: 'test', PUBLIC_BASE_URL: 'https://qa.example.test', ...values,
  };
  for (const [name, value] of Object.entries(env)) {
    const before = process.env[name];
    t.after(() => { if (before == null) delete process.env[name]; else process.env[name] = before; });
    process.env[name] = value;
  }
  const service = voiceFixture(t);
  const sent = [];
  service.getTwilioClient = () => ({ calls: { create: async options => {
    sent.push(options);
    return { sid: 'CA-fixture', status: 'queued' };
  } } });
  return { service, sent };
}

test('voice reports incomplete configuration to admins, records a rejected attempt and never dials', async t => {
  const { service, sent } = readyVoice(t, { TWILIO_AUTH_TOKEN: ' ', PUBLIC_BASE_URL: 'https://qa.example.test/api/v1' });
  const status = (await service.getStatus(ctx));
  assert.equal(status.configured, false);
  assert.deepEqual(status.missingFields.sort(), ['PUBLIC_BASE_URL', 'TWILIO_AUTH_TOKEN']);
  assert.match(status.blockedReason, /configura/i);
  assert.equal((await service.getStatus(member)).missingFields, undefined);
  await assert.rejects(service.createOutboundCall(ctx, { to }), { status: 503 });
  const [attempt] = (await service.getStatus(ctx)).recentCalls;
  assert.ok(attempt.id && attempt.createdAt && attempt.endedAt);
  assert.equal(attempt.status, 'rejected');
  assert.equal(attempt.callSid, undefined);
  assert.equal(sent.length, 0);
  assert.equal((await service.getStatus(other)).recentCalls.length, 0);
  service.setTransportMode(ctx.tenantId, 'sim');
  assert.equal((await service.getStatus(ctx)).configured, true);
  assert.equal((await service.getStatus(ctx)).blockedReason, null);
});

test('voice validates callback origin, suppresses provider secrets and never redials a repeated request', async t => {
  const { service, sent } = readyVoice(t);
  assert.equal((await service.getStatus(ctx)).configured, true);
  assert.equal((await service.getStatus(ctx)).blockedReason, null);
  const request = { to, requestId: 'b6b29a51-6d30-42ef-bdd6-b7803134f977' };
  const first = await service.createOutboundCall(ctx, request);
  assert.equal(sent[0].timeLimit, undefined);
  assert.equal((await service.createOutboundCall(ctx, request)).id, first.id);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, process.env.PUBLIC_BASE_URL + '/api/v1/voice/incoming?contextId=' + first.id);
  assert.ok(sent[0].statusCallback.endsWith('/api/v1/voice/callback?contextId=' + first.id));
  await assert.rejects(service.acceptStatus({ AccountSid: service.accountSid, CallSid: 'other', CallStatus: 'completed' }, first.id));
  await service.acceptStatus({ AccountSid: service.accountSid, CallSid: 'CA-fixture', CallStatus: 'no-answer' }, first.id);
  const afterCallback = (await service.getStatus(ctx)).recentCalls[0];
  assert.equal(afterCallback.status, 'no-answer');
  assert.ok(afterCallback.endedAt);
  service.getTwilioClient = () => ({ calls: { create: async () => {
    throw Object.assign(Error('sensitive-provider-error secret'), { code: 21211, status: 400 });
  } } });
  await assert.rejects(service.createOutboundCall(ctx, { to }), e => e.status === 400 && !e.message.includes('secret'));
  const history = (await service.getStatus(ctx)).recentCalls;
  assert.equal(history[0].status, 'failed');
  assert.match(history[0].endedReason, /21211/);
  assert.doesNotMatch(JSON.stringify(history), /sensitive-provider-error|secret/);
  process.env.PUBLIC_BASE_URL = 'https://user:private@qa.example.test';
  assert.equal((await service.getStatus(ctx)).configured, false);
  assert.doesNotMatch(JSON.stringify((await service.getStatus(ctx))), /private/);
});

test('a callback on a second replica cannot truncate a live transcript or reopen a terminal call', async t => {
  const { service } = readyVoice(t);
  const replica = new VoiceService(service.prisma);
  const inbound = await service.createInboundContext({ id: 'one', name: 'QA' }, 'CA-fixture', to);
  const stream = await service.bindStream(inbound.id, inbound.callSid, 'stream-1');
  service.appendLiveTranscript(stream, 'user', 'Necesito ', 0, 100);
  await service.onModuleDestroy();
  const callback = await replica.getContext(inbound.id);
  service.appendLiveTranscript(stream, 'user', 'acero', 100, 200);
  await service.onModuleDestroy();
  replica.markStatus(callback, 'completed');
  await replica.history.save(callback);
  const stored = await replica.getContext(inbound.id);
  assert.equal(stored.transcript[0].text, 'Necesito acero');
  service.appendLog(stream, 'twilio', 'ws.close');
  await service.onModuleDestroy();
  assert.equal((await replica.getContext(inbound.id)).status, 'completed');
  await assert.rejects(replica.bindStream(inbound.id, inbound.callSid, 'stream-2'), { status: 404 });
});

test('public demo allows just one authorized real trial, even after an HTTP retry or restart', async t => {
  const trialKey = 'a'.repeat(40);
  const { service, sent } = readyVoice(t, { NODE_ENV: 'demo', AUTO_SEED_DEMO: 'true' });
  assert.equal(service.trialRequired, true);
  assert.equal(service.isConfigured, false);
  process.env.VOICE_ALLOWED_DESTINATION = to;
  process.env.VOICE_TRIAL_KEY = trialKey;
  const claims = new Set();
  service.prisma.auditLog = {
    findUnique: async ({ where }) => claims.has(where.id) ? { id: where.id } : null,
    create: async ({ data }) => {
      assert.doesNotMatch(JSON.stringify(data), /a{40}/);
      if (claims.has(data.id)) throw Object.assign(Error(), { code: 'P2002' });
      claims.add(data.id);
    },
  };
  assert.equal(service.isConfigured, true);
  assert.equal((await service.getStatus(ctx)).requiresTrialKey, true);
  assert.equal((await service.getStatus(ctx, trialKey)).canCall, true);
  assert.equal((await service.getStatus(member, trialKey)).canCall, false);
  const attempt = (key, phone = to) => service.createOutboundCall(ctx, { to: phone }, { trialKey: key });
  await assert.rejects(attempt(), { status: 403 });
  await assert.rejects(attempt('incorrect'), { status: 403 });
  await assert.rejects(attempt(trialKey, '+56900000001'), { status: 403 });
  assert.equal(sent.length, 0);
  const results = await Promise.allSettled([attempt(trialKey), attempt(trialKey)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const trial = results.find(r => r.status === 'fulfilled').value;
  assert.equal(trial.trial, true);
  assert.match(trial.objective, /obra ficticia/);
  assert.equal(sent[0].timeLimit, 180);
  assert.equal(sent.length, 1);
  const restarted = new VoiceService(service.prisma);
  restarted.getTwilioClient = service.getTwilioClient;
  assert.equal((await restarted.getStatus(ctx, trialKey)).canCall, false);
  await assert.rejects(restarted.assertTrial(ctx, trialKey, to), { status: 409 });
  await assert.rejects(restarted.createOutboundCall(ctx, { to }, { trialKey }), { status: 409 });
  assert.equal(sent.length, 1);
  assert.equal((await service.getStatus(ctx)).canCall, false);
  assert.equal((await service.getStatus(ctx, trialKey)).canCall, false);
  assert.equal((await service.getStatus(ctx, trialKey)).recentCalls[0].callSid, 'CA-fixture');
  assert.doesNotMatch(JSON.stringify((await service.getStatus(ctx))), /56900000000|CA-fixture|a{40}/);
  assert.doesNotMatch(JSON.stringify(await service.getStatus(ctx, trialKey)), /a{40}/);
  service.setTransportMode(ctx.tenantId, 'sim');
  const simulated = await service.createOutboundCall(ctx, { to: '+56900000001' });
  assert.notEqual(simulated.from, process.env.TWILIO_PHONE_NUMBER);
  assert.doesNotMatch(JSON.stringify((await service.getStatus(ctx))), /56900000000|CA-fixture|a{40}/);
});

test('mission trial preflight validates actor, destination, key, mode and configuration without reserving', async t => {
  const key = 'X'.repeat(40);
  const { service, sent } = readyVoice(t, { VOICE_ALLOWED_DESTINATION: to, VOICE_TRIAL_KEY: key });
  service.prisma.auditLog = { findUnique: async () => null };
  await assert.rejects(service.assertTrial(member, key, to), { status: 403 });
  await assert.rejects(service.assertTrial(ctx, key, '+56900000001'), { status: 403 });
  await assert.rejects(service.assertTrial(ctx, 'invalid', to), { status: 403 });
  await service.assertTrial(ctx, key, to);
  await service.assertTrial(ctx, key, to);
  assert.equal((await service.getStatus(ctx, key)).canCall, true);
  service.setTransportMode(ctx.tenantId, 'sim');
  await assert.rejects(service.assertTrial(ctx, key, to), { status: 409 });
  service.setTransportMode(ctx.tenantId, 'real');
  process.env.TWILIO_AUTH_TOKEN = '';
  await assert.rejects(service.assertTrial(ctx, key, to), { status: 503 });
  assert.equal(sent.length, 0);
  assert.equal((await service.getStatus(ctx, key)).recentCalls.length, 0);
});

test('voice modes, history, read/write checks and invalid numbers', async t => {
  const service = voiceFixture(t);
  service.setTransportMode(ctx.tenantId, 'sim');
  assert.equal((await service.getStatus(other)).transportMode, 'real');
  assert.throws(() => service.setTransportMode(ctx.tenantId, 'typo'), { status: 400 });
  await assert.rejects(service.createOutboundCall(ctx, { to, transportMode: 'real' }), { status: 409 });
  await assert.rejects(service.createOutboundCall(ctx, { to: 'abcdef' }), { status: 400 });
  await assert.rejects(service.createOutboundCall(ctx, { to, projectId: 'missing' }), { status: 404 });
  await assert.rejects(service.createOutboundCall(member, { to, projectId: 'private' }), { status: 403 });
  await assert.rejects(service.createOutboundCall(member, { to, projectId: 'assigned' }), { status: 403 });
  const call = await service.createOutboundCall(ctx, { to: '900000000', projectId: 'private' });
  assert.equal(call.to, to);
  assert.equal(call.status, 'completed');
  assert.ok(call.transcript.length >= 2 && call.endedAt);
  assert.equal((await service.getStatus(ctx)).recentCalls.length, 1);
  assert.equal((await service.getStatus(member)).recentCalls.length, 0);
  await assert.rejects(service.hangupByContextId(member, call.id), { status: 404 });
  service.setTransportMode(ctx.tenantId, 'real');
  await service.createOutboundCall(ctx, { to }, { forceSim: true });
  assert.equal((await service.getStatus(ctx)).recentCalls.length, 0);
  await assert.rejects(service.createOutboundCall(ctx, { to }), { status: 503 });
});

test('failed or interrupted simulations leave terminal calls and cannot append late dialogue', async t => {
  const service = voiceFixture(t);
  service.setTransportMode(ctx.tenantId, 'sim');
  service.roleSimulator = { simulateVoiceDialogue: async () => { throw Error('offline'); } };
  await assert.rejects(service.createOutboundCall(ctx, { to }), { status: 503 });
  assert.equal((await service.getStatus(ctx)).recentCalls[0].status, 'failed');
  let finish;
  service.roleSimulator = { simulateVoiceDialogue: () => new Promise(resolve => { finish = resolve; }) };
  const pending = service.createOutboundCall(ctx, { to });
  await new Promise(resolve => setImmediate(resolve));
  await service.hangupByContextId(ctx, (await service.getStatus(ctx)).recentCalls[0].id);
  finish({ turns: [{ role: 'user', text: 'late' }] });
  const result = await pending;
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.transcript, []);
});

test('WA simulations are tenant- and request-scoped, isolated from live events and job ownership is checked', async () => {
  const events = [];
  const service = new WhatsappService({
    siteEvent: {
      createMany: async ({ data }) => events.push(...data),
      findMany: async () => events,
      findFirst: async ({ where }) => events.find(row => row.externalId === where.externalId &&
        row.extractedJson.requestedByUserId === where.extractedJson.equals),
    },
  });
  const result = await service.sendMessage(ctx, { to, message: 'Accidente en obra' }, { forceSim: true });
  assert.equal(service.getTransportMode(ctx.tenantId), 'real');
  assert.deepEqual(await service.listMessages(ctx), []);
  assert.deepEqual(await service.getSendStatus(ctx, result.jobId), { status: 'SENT' });
  await assert.rejects(service.getSendStatus({ ...ctx, userId: 'other' }, result.jobId), { status: 404 });
  await assert.rejects(service.getSendStatus(ctx, 'sim_unknown'), { status: 404 });
  service.setTransportMode(ctx.tenantId, 'sim');
  assert.equal(service.getTransportMode(other.tenantId), 'real');
  assert.equal((await service.listMessages(ctx)).length, 2);
  assert.equal((await service.getStatus(ctx)).status, 'CONNECTED');
  await assert.rejects(service.sendMessage(ctx, { to, message: 'hello', transportMode: 'real' }), { status: 409 });
  await assert.rejects(service.sendMessage(other, { to, message: 'hello' }), { status: 403 });
});

test('WA job polling waits for the worker and reports failure or pending without retrying delivery', async () => {
  const service = new WhatsappService({});
  let checks = 0;
  service.outboundQueue = {
    getJob: async () => ({
      data: { tenantId: 'one', requestedByUserId: 'admin' },
      failedReason: 'La sesión de WhatsApp cambió.',
      getState: async () => ++checks < 3 ? 'active' : 'failed',
    }),
  };
  assert.equal((await service.waitForSend(ctx, '1', 0)).status, 'PENDING');
  assert.equal((await service.waitForSend(ctx, '1')).status, 'FAILED');
});

test('only a direct message with a known project and a telephone reaches a waiting mission', async () => {
  const captured = [];
  const service = new WhatsappService({
    tenant: { findUnique: async () => ({ status: 'ACTIVE', id: 'one' }) },
    project: { findFirst: async () => ({ id: 'A' }) },
    user: { findFirst: async () => null },
    siteEvent: { upsert: async () => ({ id: 'event' }) },
  });
  service.automationsService = {
    triggerByEvent: async () => [],
    handleInboundWhatsappReply: async params => captured.push(params),
  };
  const from = '56900000000@c.us';
  const msg = { body: 'Confirmo', externalId: 'test', from, isGroup: false, projectCode: 'A' };
  await service.handleInbound({ ...msg, from: '123@g.us', author: from, isGroup: true });
  await service.handleInbound({ ...msg, from: '56900000000@lid' });
  await service.handleInbound({ ...msg, projectCode: undefined });
  await service.handleInbound(msg);
  assert.deepEqual(captured, [{ tenantId: 'one', projectId: 'A', chatId: from,
    fromPhone: '56900000000', isGroup: false, text: msg.body }]);
});

test('blocker evidence requires an unambiguous WBS and an actual positive delay', async () => {
  const tasks = ['A', 'B', 'G-01', 'G-04'].map(wbsCode => ({ wbsCode, name: 'Task ' + wbsCode }));
  const constraints = [], reviews = [];
  const service = new WhatsappService({
    project: { findFirst: async () => ({ id: 'A', planVersions: [{ tasks }] }) },
    planningConstraint: { create: async ({ data }) => constraints.push(data) },
    actionItem: { create: async ({ data }) => reviews.push(data) },
  });
  const report = text => service.evaluateOperationalSignal({ text, tenantId: 'one', projectId: 'A', senderName: 'QA', sourceRef: 'wa' });
  for (const text of ['Trabajo terminado a tiempo', 'Estamos trabajando según lo previsto.', 'G-01 sin retraso', 'Preparado']) {
    assert.equal(detectBlockerSignal(text), false);
    await report(text);
  }
  for (const text of ['G-01 y G-04 detenidas 3 días', 'G-100 retraso 5 días', 'G-01 retraso', 'G-01 atraso 0 días']) {
    assert.equal(reportedDelay(text, tasks), null);
    await report(text);
  }
  await report('Partida G-01 detenida, retraso de 3 días.');
  await report('Partida A bloqueada por 2 días.');
  assert.equal(reviews.length, 4);
  assert.deepEqual(constraints.map(c => [c.wbsCode, c.slipDays]), [['G-01', 3], ['A', 2]]);
});

test('dispatch covers all eligible HSE recipients, audits failures and explains opt-outs', async () => {
  const users = Array.from({ length: 6 }, (_, id) => ({
    id: '' + id, fullName: 'User ' + id, phone: '+5690000000' + id, isActive: true,
    membership: { role: 'MEMBER' }, projectRoles: [{ projectId: id === 5 ? 'other' : 'A' }],
  }));
  const rules = users.map(user => ({ user, channel: 'CALL', enabled: true }));
  rules.push({ user: { ...users[0], id: 'inactive', isActive: false }, channel: 'CALL', enabled: true });
  rules.push({ user: { ...users[0], id: 'unreachable', phone: null }, channel: 'CALL', enabled: true });
  rules.push({ user: users[0], channel: 'WHATSAPP', enabled: true });
  const audit = [];
  let receipt = { status: 'FAILED' };
  const dispatcher = new NotificationDispatcherService(
    { notificationRule: { findMany: async () => rules } },
    { appendAuditEntry: async (_, entry) => { audit.push(entry.payload); return { folio: 'QA' }; } },
    undefined,
    { getTransportMode: () => 'sim', createOutboundCall: async () => ({ callSid: 'test' }) },
    { getTransportMode: () => 'real', sendMessage: async () => ({ jobId: '1' }), waitForSend: async () => receipt },
  );
  const input = { ctx, tenantId: 'one', projectId: 'A', eventType: 'HSE_CRITICAL' };
  const preview = await dispatcher.preview(ctx, 'A', 'HSE_CRITICAL');
  assert.deepEqual(preview.map(row => [row.name, row.channel, row.mode]), [
    ...users.slice(0, 5).map(user => [user.fullName, 'CALL', 'sim']),
    [users[0].fullName, 'WHATSAPP', 'real'],
  ]);
  assert.equal(audit.length, 0);
  const deliveries = await dispatcher.dispatch(input);
  assert.equal(deliveries.filter(d => d.channel === 'CALL' && d.status === 'ok').length, 5);
  assert.equal(deliveries.find(d => d.channel === 'WHATSAPP').status, 'error');
  assert.equal(deliveries.find(d => d.channel === 'CALL').deliveryState, 'SIMULATED');
  for (const state of ['UNKNOWN', 'PENDING', 'SENT', 'DELIVERED']) {
    receipt = state === 'DELIVERED' ? { status: 'SENT', delivered: true } : { status: state };
    const items = await dispatcher.dispatch(input);
    assert.equal(items.find(d => d.channel === 'WHATSAPP').deliveryState, state);
  }
  assert.equal(audit[0].recipients.length, 6);
  assert.deepEqual(audit[0].suppressed.map(r => r.reason), ['unassigned', 'inactive', 'missing_phone']);
  for (const rule of rules) rule.enabled = false;
  assert.match(await dispatcher.noDeliveryReason(input), /desactivadas/);
  rules.length = 0;
  assert.match(await dispatcher.noDeliveryReason(input), /configuradas/);
});

test('Twilio webhook and media stream require a signed public URL and tenant-bound context', async t => {
  const service = voiceFixture(t);
  const body = { AccountSid: 'qa-account', CallSid: 'qa-call', To: to, From: '+56900000001' };
  const req = { originalUrl: '/api/v1/voice/incoming', method: 'POST', headers: {}, body };
  assert.equal(service.verifyTwilioWebhook(req), false);
  req.headers['x-twilio-signature'] = twilio.getExpectedTwilioSignature('fixture', process.env.PUBLIC_BASE_URL + req.originalUrl, body);
  assert.equal(service.verifyTwilioWebhook(req), true);
  const xml = await service.acceptWebhook(req);
  assert.match(xml, /wss:\/\/qa.example.test\/api\/v1\/voice\/media-stream/);
  assert.equal((await service.getStatus(ctx)).recentCalls[0].from, body.From);
  assert.equal((await service.getStatus(other)).recentCalls.length, 0);
  const stream = { url: '/api/v1/voice/media-stream', headers: {} };
  assert.equal(service.verifyMediaUpgrade(stream), false);
  stream.headers['x-twilio-signature'] = twilio.getExpectedTwilioSignature('fixture', process.env.PUBLIC_BASE_URL + stream.url, {});
  assert.equal(service.verifyMediaUpgrade(stream), true);
  process.env.TWILIO_AUTH_TOKEN = '';
  assert.equal(service.verifyMediaUpgrade(stream), false);
  assert.equal(service.verifyTwilioWebhook(req), false);
  process.env.TWILIO_AUTH_TOKEN = 'fixture';
});

// Replace only the bridge's ws import. No socket or provider is contacted by these tests.
class MockSocket extends EventEmitter {
  static OPEN = 1;
  static CONNECTING = 0;
  static created = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.options = options;
    this.readyState = 0;
    this.sent = [];
    MockSocket.created.push(this);
  }
  open() { this.readyState = 1; this.emit('open'); }
  send(data) { this.sent.push(JSON.parse(data)); }
  message(data) { this.emit('message', Buffer.from(JSON.stringify(data))); }
  close() { this.readyState = 3; this.emit('close'); }
}
let server;
MockSocket.WebSocketServer = class extends EventEmitter { constructor() { super(); server = this; } };
const wsPath = require.resolve('ws');
const original = require.cache[wsPath];
require.cache[wsPath] = { exports: MockSocket };
const { attachVoiceMediaStreamServer } = require('../api/dist/voice/voice-realtime.bridge');
if (original) require.cache[wsPath] = original;
else delete require.cache[wsPath];

async function bridge(t, sid = 'call') {
  const service = voiceFixture(t);
  let ctx = await service.createInboundContext({ id: 'one', name: 'QA' }, 'call', to);
  const bind = service.bindStream.bind(service);
  service.bindStream = async (...args) => ctx = await bind(...args);
  const phone = new MockSocket();
  phone.open();
  attachVoiceMediaStreamServer({ get: () => service, getHttpServer: () => new EventEmitter() });
  server.emit('connection', phone);
  assert.equal(MockSocket.created.at(-1), phone);
  phone.message({ event: 'start', start: { streamSid: 'stream', callSid: sid, customParameters: { contextId: ctx.id } } });
  await new Promise(resolve => setImmediate(resolve));
  return { phone, model: MockSocket.created.at(-1), ctx, service };
}

test('mismatched provider call never opens a model connection', async t => {
  const { phone, model } = await bridge(t, 'other-call');
  assert.equal(model, phone);
  assert.equal(phone.readyState, 3);
});

test('disconnects during connection and after model loss close both sides', async t => {
  const connecting = await bridge(t);
  connecting.phone.close();
  assert.equal(connecting.model.readyState, 3);
  assert.equal(connecting.ctx.status, 'completed');
  const active = await bridge(t);
  active.model.open();
  active.model.close();
  assert.equal(active.phone.readyState, 3);
  assert.equal(active.ctx.status, 'failed');
});

test('legacy and mistaken model settings cannot switch the Twilio session away from Live 1.2', async t => {
  const previous = process.env.OPENAI_LIVE_MODEL;
  t.after(() => { process.env.OPENAI_LIVE_MODEL = previous; });
  process.env.OPENAI_LIVE_MODEL = 'gpt-realtime';
  const { phone, model, service } = await bridge(t);
  try {
    model.open();
    assert.equal(model.url, 'wss://api.openai.com/v1/live/sessions');
    assert.equal(model.sent[0].type, 'session.start');
    assert.equal(model.sent[0].session.model, 'gpt-live-1.2');
    assert.equal((await service.getStatus(ctx)).realtimeModel, model.sent[0].session.model);
  } finally {
    phone.close();
    model.close();
  }
});

test('Live starts with the configured call, then streams PCMU in both directions', async t => {
  const { phone, model, ctx: call, service } = await bridge(t);
  Object.assign(call, { voice: 'ash', projectName: 'Torre A', objective: 'Consultar avance' });
  assert.equal((await service.getStatus(ctx)).realtimeModel, 'gpt-live-1.2');
  assert.equal(model.url, 'wss://api.openai.com/v1/live/sessions');
  assert.equal(model.options.headers.Authorization, 'Bearer test-only');
  model.open();
  phone.message({ event: 'media', media: { payload: 'AA==' } });
  assert.equal(model.sent.length, 1);
  const [start] = model.sent;
  assert.equal(start.type, 'session.start');
  assert.equal(start.session.model, 'gpt-live-1.2');
  assert.deepEqual(start.session.audio, { format: { type: 'audio/pcmu', rate: 8000 }, output: { voice: 'ash' } });
  assert.match(start.session.instructions, /español natural de Chile/);
  assert.equal(start.session.input[0].role, 'developer');
  assert.match(start.session.input[0].content[0].text, /Torre A.*Consultar avance/);
  assert.equal(start.session.delegation.type, 'responses');
  assert.equal(start.session.delegation.responses.model, 'gpt-6-luna');
  assert.equal(start.session.delegation.responses.tools[0].name, 'end_call');
  model.message({ type: 'session.started' });
  phone.message({ event: 'media', media: { payload: '/w==' } });
  assert.deepEqual(model.sent.slice(1), [
    { type: 'session.input_audio.append', audio: 'AA==' },
    { type: 'session.input_audio.append', audio: '/w==' },
  ]);
  model.message({ type: 'session.output_audio.delta', delta: 'AQ==' });
  assert.deepEqual(phone.sent.at(-1), { event: 'media', streamSid: 'stream', media: { payload: 'AQ==' } });
  assert.ok(call.logs.some(l => l.event === 'audio.received'));
  assert.ok(call.logs.some(l => l.event === 'audio.sent'));
  phone.message({ event: 'stop' });
  assert.equal(model.sent.at(-1).type, 'session.close');
  assert.equal(model.readyState, 1);
  model.message({ type: 'session.closed', reason: 'close_requested', usage: { seconds: 3 } });
  assert.equal(model.readyState, 3);
  assert.equal(call.status, 'completed');
});

test('Live keeps both speakers and trailing transcript fragments during close', async t => {
  const { phone, model, ctx } = await bridge(t);
  model.open();
  model.message({ type: 'session.started' });
  model.message({ type: 'session.output_transcript.delta', delta: 'Hola', start_ms: 0, end_ms: 250 });
  model.message({ type: 'session.input_transcript.delta', delta: 'Sí', start_ms: 150, end_ms: 350 });
  model.message({ type: 'session.output_transcript.delta', delta: ', ¿cómo estás?', start_ms: 250, end_ms: 850 });
  model.message({ type: 'session.input_transcript.delta', delta: ' sí', start_ms: 350, end_ms: 500 });
  phone.close();
  model.message({ type: 'session.input_transcript.delta', delta: 'Todo bien.', start_ms: 2500, end_ms: 2900 });
  model.message({ type: 'session.closed', reason: 'close_requested' });
  assert.deepEqual(ctx.transcript.map(t => [t.role, t.text]), [
    ['assistant', 'Hola, ¿cómo estás?'], ['user', 'Sí sí'], ['user', 'Todo bien.'],
  ]);
  assert.ok(!ctx.logs.some(log => log.event === 'transcript.input_missing'));
});

test('an informational supplier trial asks only about availability and lead times through the closing prompt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { phone, model, ctx } = await bridge(t);
  Object.assign(ctx, {
    trial: true,
    objective: 'Consulta informativa de disponibilidad y plazos. Consultar al proveedor por cerámicos esmaltados y plazo estimado de entrega.',
  });
  model.open();
  const { session } = model.sent[0];
  model.message({ type: 'session.started' });
  t.mock.timers.tick(150000);
  const greeting = session.input[0].content[0].text;
  const closing = model.sent.at(-1).content;
  phone.close();
  model.message({ type: 'session.closed', reason: 'close_requested' });
  assert.match(greeting, /asistente de IA de Dextraba.*prueba.*sin pedido real.*disponibilidad/);
  assert.match(session.instructions, /cerámicos esmaltados/);
  assert.match(session.instructions, /plazo estimado de entrega.*rango horario/);
  assert.match(session.instructions, /No (?:pidas|supongas).*cantidades/);
  assert.match(session.instructions, /alguna duda/);
  assert.match(closing, /alguna duda/);
  assert.match(session.delegation.responses.instructions, /disponibilidad.*plazos/);
  assert.doesNotMatch(JSON.stringify([session, closing]),
    /acuerdos|confirma[r]? (?:un |el )?despacho|cantidad con su unidad|salida de planta|corrija o confirme|simular la entrega|saldo|compra/i);
});

test('a plain-language trial objective keeps a supplier inquiry free of quantity and dispatch requests', async t => {
  const { phone, model, ctx } = await bridge(t);
  Object.assign(ctx, { trial: true, objective: 'Preguntar al proveedor por disponibilidad y plazos, sin asumir cantidades.' });
  model.open();
  const { session } = model.sent[0];
  phone.close();
  model.close();
  assert.match(session.instructions, /No pidas, supongas ni menciones cantidades/);
  assert.match(session.input[0].content[0].text, /prueba sin pedido real/);
  assert.doesNotMatch(JSON.stringify(session), /cantidad con su unidad|simular la entrega|Explora qué avanzó/);
});

test('supplier trial asks for delivery evidence and flags missing caller speech at session close', async t => {
  const { phone, model, ctx } = await bridge(t);
  Object.assign(ctx, { trial: true, objective: 'Consultar el despacho de 15 unidades de prueba.' });
  model.open();
  const { session } = model.sent[0];
  model.message({ type: 'session.started' });
  model.message({ type: 'session.output_transcript.delta', delta: '¿Llegan mañana?', start_ms: 0, end_ms: 450 });
  phone.close();
  model.message({ type: 'session.closed', reason: 'close_requested' });
  assert.match(session.input[0].content[0].text, /simular/);
  assert.match(session.input[0].content[0].text, /pedido real/);
  assert.doesNotMatch(session.instructions, /Explora qué avanzó/);
  assert.match(session.instructions, /cantidad.*fecha.*horari/);
  assert.match(session.instructions, /salida de planta.*llegada a obra/);
  assert.ok(ctx.logs.some(log => log.event === 'transcript.input_missing'));
  assert.deepEqual(ctx.transcript.map(turn => turn.role), ['assistant']);
});

test('a trial keeps listening after an audio check and a thank you, then accepts a clear goodbye', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { phone, model, ctx } = await bridge(t);
  ctx.trial = true;
  model.open();
  const { session } = model.sent[0];
  assert.match(session.input[0].content[0].text, /¿Cómo les fue hoy en la obra\?/);
  assert.match(session.instructions, /una sola pregunta por turno/);
  model.message({ type: 'session.started' });
  function requestEnd(id) {
    model.message({ type: 'response.event', event: { type: 'response.output_item.done', item: {
      type: 'function_call', name: 'end_call', call_id: id,
      arguments: JSON.stringify({ reason: 'Despedida', summary: 'Se revisó la entrega de marcos.' }),
    } } });
    return JSON.parse(model.sent.at(-2).item.output).status;
  }
  assert.equal(requestEnd('premature'), 'continue');
  for (const [start, delta] of [[0, 'Sí, te escucho bien.'], [3000, 'Listo, gracias.']]) {
    model.message({ type: 'session.input_transcript.delta', delta, start_ms: start, end_ms: start + 500 });
    assert.equal(requestEnd(String(start)), 'continue');
  }
  t.mock.timers.tick(61000);
  assert.equal(phone.readyState, 1);
  assert.equal(ctx.summary, undefined);
  phone.message({ event: 'media', media: { payload: 'AQ==' } });
  assert.equal(model.sent.at(-1).type, 'session.input_audio.append');
  t.mock.timers.tick(89000);
  assert.equal(model.sent.at(-1).type, 'session.instructions.append');
  model.message({ type: 'session.input_transcript.delta', delta: 'Gracias, chao.', start_ms: 151000, end_ms: 152000 });
  assert.equal(requestEnd('bye'), 'hanging_up');
  assert.match(ctx.summary, /marcos/);
  t.mock.timers.tick(10000);
  assert.equal(phone.readyState, 1);
  phone.close();
  model.message({ type: 'session.closed', reason: 'close_requested' });
});

test('Live startup rejection and timeout terminate the call without exposing provider details', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const reject of [true, false]) {
    const { phone, model, ctx } = await bridge(t);
    model.open();
    if (reject) model.message({ type: 'error', error: { message: 'private details' } });
    else t.mock.timers.tick(11000);
    assert.equal(ctx.status, 'failed');
    assert.equal(phone.readyState, 3);
    assert.equal(model.readyState, 3);
    assert.doesNotMatch(JSON.stringify(ctx.logs), /private details/);
  }
});

test('Live releases the socket if final usage never arrives', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { phone, model, ctx } = await bridge(t);
  model.open();
  model.message({ type: 'session.started' });
  phone.close();
  t.mock.timers.tick(16000);
  assert.equal(model.readyState, 3);
  assert.equal(ctx.status, 'completed');
});

test('delegated end_call waits for the farewell and Twilio playback acknowledgement', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, phone, model, ctx } = await bridge(t);
  const ended = [];
  service.hangupCall = async sid => { ended.push(sid); service.markStatus(ctx, 'completed'); };
  model.open();
  model.message({ type: 'session.started' });
  const end = { type: 'response.event', event: { type: 'response.output_item.done', item: {
    type: 'function_call', name: 'end_call', call_id: 'end',
    arguments: JSON.stringify({ reason: 'fin', summary: 'Conforme' }),
  } } };
  model.message(end);
  model.message(end);
  assert.equal(model.sent.filter(e => e.type === 'response.item.create').length, 1);
  assert.equal(model.sent.at(-2).item.call_id, 'end');
  assert.equal(model.sent.at(-1).type, 'response.create');
  model.message({ type: 'response.event', event: { type: 'response.completed' } });
  model.message({ type: 'session.output_audio.delta', delta: '/w==' });
  t.mock.timers.tick(1200);
  assert.equal(phone.sent.at(-1).event, 'media');
  model.message({ type: 'session.output_audio.delta', delta: 'AQ==' });
  t.mock.timers.tick(400);
  model.message({ type: 'session.output_audio.delta', delta: 'Ag==' });
  t.mock.timers.tick(400);
  assert.equal(phone.sent.at(-1).event, 'media');
  model.message({ type: 'session.output_audio.delta', delta: '/w==' });
  t.mock.timers.tick(700);
  assert.deepEqual(ended, []);
  const firstMark = phone.sent.at(-1).mark;
  assert.ok(firstMark.name);
  model.message({ type: 'session.output_audio.delta', delta: 'AQ==' });
  phone.message({ event: 'mark', mark: firstMark });
  assert.deepEqual(ended, []);
  t.mock.timers.tick(900);
  const finalMark = phone.sent.at(-1).mark;
  assert.notEqual(finalMark.name, firstMark.name);
  phone.message({ event: 'mark', mark: finalMark });
  await Promise.resolve();
  assert.deepEqual(ended, ['call']);
  assert.equal(ctx.status, 'completed');
  assert.equal(ctx.summary, 'Conforme');
  model.message({ type: 'session.closed', reason: 'close_requested' });
});

test('a missing farewell acknowledgement cannot leave a phone call running', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { service, phone, model } = await bridge(t);
  let hangups = 0;
  service.hangupCall = async () => { hangups++; };
  model.open();
  model.message({ type: 'session.started' });
  model.message({ type: 'response.event', event: { type: 'response.output_item.done', item: {
    type: 'function_call', name: 'end_call', call_id: 'end',
    arguments: JSON.stringify({ reason: 'fin', summary: 'Conforme' }),
  } } });
  model.message({ type: 'session.output_audio.delta', delta: 'AQ==' });
  t.mock.timers.tick(9000);
  await Promise.resolve();
  assert.equal(hangups, 1);
  assert.equal(phone.readyState, 3);
  assert.equal(model.sent.at(-1).type, 'session.close');
  model.message({ type: 'session.closed', reason: 'close_requested' });
});
