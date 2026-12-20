const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { VoiceService } = require('../api/dist/voice/voice.service');
const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');
const { SupplyMonitor } = require('../api/dist/automations/supply-monitor');
const voicePrisma = require('./voice-prisma.cjs');

const admin = { userId: 'owner', tenantId: 'company', tenantSlug: 'private', tenantRole: 'TENANT_ADMIN', projectRoles: [] };
const projectId = 'site';
const key = randomUUID();
const supplier = '+12025550110';
const crew = ['+12025550111', '+12025550112', '+12025550113'];
const send = { to: crew[0], projectId, message: 'Hola, soy el asistente de Dextraba. Prueba de coordinación, sin pedido real. Obra.\n¿Falta material?' };
const call = { to: supplier, projectId, requestId: randomUUID(), objective: 'Entrega de prueba' };
const options = { trialKey: key, supplyStepId: 'call-step' };
const waOptions = { supply: true, supplyStepId: 'message-step', expectedSender: supplier.slice(1) };

function fixture(t, overrides = {}) {
  const env = {
    NODE_ENV: 'test', SUPPLY_PILOT: 'true', SUPPLY_RULE_ID: 'rule',
    SUPPLY_PILOT_EXPIRES_AT: new Date(Date.now() + 60000).toISOString(),
    SUPPLY_PROJECT_ID: projectId, SUPPLY_CONSTRAINT_ID: 'need', SUPPLY_WHATSAPP_SENDER: supplier,
    SUPPLY_SUPPLIER_PHONE: supplier, SUPPLY_FIELD_WORKER_PHONE: crew[0],
    SUPPLY_WAREHOUSE_KEEPER_PHONE: crew[1], SUPPLY_SITE_CHIEF_PHONE: crew[2],
    WA_DEFAULT_TENANT_SLUG: admin.tenantSlug, WA_TRANSPORT: 'real', WA_ECHO_AI_TEST: 'true',
    VOICE_TRANSPORT: 'real', VOICE_ALLOWED_DESTINATION: supplier, VOICE_TRIAL_KEY: key,
    VOICE_DEFAULT_TENANT_SLUG: admin.tenantSlug, TWILIO_PHONE_NUMBER: '+12025550100',
    TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_API_KEY_SID: 'SK' + '1'.repeat(32),
    TWILIO_AUTH_TOKEN: 'fixture', TWILIO_API_KEY_SECRET: 'fixture', OPENAI_API_KEY: 'fixture',
    PUBLIC_BASE_URL: 'https://qa.example.test', ...overrides,
  };
  for (const [k, value] of Object.entries(env)) {
    const original = process.env[k];
    t.after(() => { if (original === undefined) delete process.env[k]; else process.env[k] = original; });
    process.env[k] = value;
  }
  const db = voicePrisma();
  const calls = [], jobs = [], claims = [], inbox = [];
  db.auditLog = {
    findUnique: async ({ where }) => claims.find(item => item.id === where.id),
    create: async ({ data }) => claims.push(data),
  };
  db.supplyStep = { findFirst: async ({ where }) => {
    assert.equal(where.tenantId, admin.tenantId);
    assert.equal(where.projectId, projectId);
    assert.deepEqual(where.coordination.constraintIds, { equals: ['need'] });
    assert.equal(where.coordination.rule.armedByUserId, admin.userId);
    assert.equal(where.coordination.ruleId, 'rule');
    assert.equal(where.coordination.rule.enabled, true);
    assert.equal(where.status, 'SENDING');
    if (where.channel === 'CALL' && where.id === options.supplyStepId &&
        where.destination === supplier && where.coordination.mission.attempts.some.id === call.requestId) {
      return { id: where.id };
    }
    if (where.channel === 'WHATSAPP' && where.id === waOptions.supplyStepId &&
        crew.includes(where.destination)) return { id: where.id };
    return null;
  } };
  db.tenant.findUnique = async () => ({ id: admin.tenantId, status: 'ACTIVE' });
  db.user = { findFirst: async () => null };
  db.siteEvent = { upsert: async ({ create }) => inbox.push(create) };
  const voice = new VoiceService(db);
  voice.getTwilioClient = () => ({ calls: { create: async input => {
    calls.push(input);
    return { sid: 'CA-fixture', status: 'queued' };
  } } });
  const wa = new WhatsappService(db);
  wa.readStatus = async () => ({ status: 'CONNECTED', sessionId: 'worker', info: { number: supplier.slice(1) } });
  wa.outboundQueue = { add: async (_, input) => { jobs.push(input); return { id: String(jobs.length) }; } };
  return { db, voice, wa, jobs, calls, claims, inbox };
}

test('live demo accepts only keeper and chief for WhatsApp even with the full directory', async t => {
  const { wa, jobs } = fixture(t, { HOSTED_PILOT: 'true', SUPPLY_SKIP_FIELD: 'true' });
  for (const to of [crew[0],supplier])
    await assert.rejects(wa.sendMessage(admin, { ...send, to }, waOptions), { status: 403 });
  await wa.sendMessage(admin, { ...send, to: crew[1] }, waOptions);
  await wa.sendMessage(admin, { ...send, to: crew[2] }, waOptions);
  assert.deepEqual(jobs.map(j => j.to), [crew[1].slice(1),crew[2].slice(1)]);
});

test('pilot allows a key preflight but rejects direct and fabricated calls, even from the administrator', async t => {
  const { voice, calls, claims } = fixture(t);
  assert.equal((await voice.getStatus(admin)).requiresTrialKey, true);
  assert.equal((await voice.getStatus(admin, key)).canCall, true);
  await assert.rejects(voice.createOutboundCall(admin, { ...call, ...options }, { trialKey: key }), { status: 403 });
  await assert.rejects(voice.createOutboundCall(admin, call, { ...options, supplyStepId: 'other' }), { status: 403 });
  for (const change of [{ projectId: 'other' }, { to: crew[0] }, { requestId: randomUUID() }, { requestId: undefined }]) {
    await assert.rejects(voice.createOutboundCall(admin, { ...call, ...change }, options), { status: 403 });
  }
  await assert.rejects(voice.acceptWebhook({ method: 'POST', body: {
    AccountSid: voice.accountSid, To: voice.phoneNumber, CallSid: 'incoming',
  } }), { status: 403 });
  assert.deepEqual(claims, []);
  assert.deepEqual(calls, []);
  await voice.createOutboundCall(admin, call, options);
  assert.deepEqual(calls.map(c => c.to), [supplier]);
  assert.equal((await voice.getStatus(admin, key)).canCall, false);
});

test('pilot WhatsApp requires a reserved supply step and one of three crew recipients', async t => {
  const { wa, jobs } = fixture(t);
  assert.equal(await wa.getDispatchTransport(admin), null);
  await assert.rejects(wa.sendMessage(admin, { ...send, ...waOptions }), { status: 403 });
  for (const opts of [{}, { supply: true }, { ...waOptions, supplyStepId: 'missing' },
    { ...waOptions, expectedSender: undefined }, { ...waOptions, dispatchJobId: 'dispatch-x' }]) {
    await assert.rejects(wa.sendMessage(admin, send, opts), { status: 403 });
  }
  for (const change of [{ to: supplier }, { projectId: 'other' }, { to: '+12025550199' }]) {
    await assert.rejects(wa.sendMessage(admin, { ...send, ...change }, waOptions), { status: 403 });
  }
  assert.deepEqual(jobs, []);
  for (const to of crew) await wa.sendMessage(admin, { ...send, to }, waOptions);
  assert.deepEqual(jobs.map(job => '+' + job.to), crew);
});

test('pilot fails closed on missing, non-UTC, invalid and elapsed deadlines before arming or sending', async t => {
  const { voice, wa, jobs, calls, claims } = fixture(t);
  const monitor = new SupplyMonitor({}, null, voice, wa);
  for (const expires of ['', '2099-01-01T10:00:00', '2099-02-30T10:00:00Z', '2001-01-01T00:00:00Z']) {
    process.env.SUPPLY_PILOT_EXPIRES_AT = expires;
    assert.equal((await voice.getStatus(admin, key)).canCall, false);
    await assert.rejects(monitor.arm(admin, { projectId }), { status: 403 });
    await assert.rejects(voice.assertTrial(admin, key, supplier), { status: 403 });
    await assert.rejects(voice.createOutboundCall(admin, call, options), { status: 403 });
    await assert.rejects(wa.sendMessage(admin, send, waOptions), { status: 403 });
  }
  assert.deepEqual([jobs, calls, claims], [[], [], []]);
});

test('pilot checks the deadline again after asynchronous provider preparation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { voice, wa, jobs, calls, db } = fixture(t);
  const read = wa.readStatus;
  wa.readStatus = async () => { t.mock.timers.tick(60000); return read(); };
  await assert.rejects(wa.sendMessage(admin, send, waOptions), { status: 403 });
  process.env.SUPPLY_PILOT_EXPIRES_AT = new Date(Date.now() + 60000).toISOString();
  const create = db.voiceCall.create;
  db.voiceCall.create = async args => { t.mock.timers.tick(60000); return create(args); };
  await assert.rejects(voice.createOutboundCall(admin, call, options), { status: 403 });
  assert.deepEqual([jobs, calls], [[], []]);
});

test('pilot stores plain crew replies to one active question and suppresses the optional echo', async t => {
  const { wa, db, jobs, inbox } = fixture(t);
  const direct = {
    externalId: 'incoming', from: crew[0].slice(1) + '@c.us', body: 'Confirmo stock de 8 unidades',
    isGroup: false, timestampIso: new Date().toISOString(),
  };
  const issued = Date.now() - 120000;
  const deadline = Date.now() - 10000;
  direct.timestampIso = new Date(issued + 10000).toISOString();
  const forwarded = [];
  wa.automationsService = { handleInboundWhatsappReply: async reply => { forwarded.push(reply); return true; } };
  let active = 1;
  db.supplyStep.findMany = async ({ where, take }) => {
    assert.equal(take, 2);
    assert.equal(where.coordination.ruleId, 'rule');
    assert.equal(where.projectId, projectId);
    assert.deepEqual(where.coordination.constraintIds, { equals: ['need'] });
    assert.equal(where.coordination.rule.enabled, true);
    assert.ok(!where.status.in.includes('REPLIED'));
    if (where.destination !== crew[0] || where.createdAt.lte < issued || where.deadline.gte > deadline ||
        (typeof where.reference === 'string' && where.reference !== '#D12345678')) return [];
    return Array.from({ length: active }, (_, i) => ({ projectId, id: 'request-' + i, stage:'WAREHOUSE_KEEPER', coordination:{material:'Cerámicos esmaltados',unit:'unidad'} }));
  };
  db.project.findFirst = async ({ where }) => ({ id: where.code });
  for (const change of [
    { from: supplier.slice(1) + '@c.us' }, { from: crew[1].slice(1) + '@c.us' }, { isGroup: true },
    { media: {} }, { projectCode: 'different' }, { body: 'Otro #DAAAAAAAA' },
    { timestampIso: new Date(issued - 1000).toISOString() }, { timestampIso: new Date(deadline + 1000).toISOString() },
    { body: '#D12345678 #D12345678' }, {body:'Faltan doritos'}, {body:'¿Cómo va el partido?'},
  ]) await wa.handleInbound({ ...direct, ...change });
  for (active of [0, 2]) await wa.handleInbound(direct);
  active = 1;
  assert.deepEqual(inbox, []);
  await wa.handleInbound(direct);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].projectId, projectId);
  assert.equal(inbox[0].rawText, direct.body);
  assert.equal(forwarded[0].text, direct.body);
  assert.equal(forwarded[0].supplyStepId, 'request-0');
  assert.equal(forwarded[0].capturedAt.toISOString(), direct.timestampIso);
  await wa.handleInbound({ ...direct, externalId: 'legacy', body: direct.body + ' #D12345678' });
  assert.equal(inbox.length, 2);
  await wa.handleInbound({ ...direct, externalId: 'stock', body: 'Si hay todo disponible' });
  assert.equal(inbox[2].rawText, 'Si hay todo disponible');
  assert.equal(forwarded[2].text, inbox[2].rawText);
  process.env.SUPPLY_PILOT_EXPIRES_AT = new Date(Date.now() - 1000).toISOString();
  await wa.handleInbound(direct);
  assert.equal(inbox.length, 3);
  assert.deepEqual(jobs, []);
});

test('the supply reference is passed to the queue only as internal metadata', async t => {
  const { wa, jobs } = fixture(t);
  const supplyReference = '#DABC12345';
  await wa.sendMessage(admin, send, { ...waOptions, supplyReference });
  assert.equal(jobs[0].message, send.message);
  assert.equal(jobs[0].supplyReference, supplyReference);
  assert.ok(!jobs[0].message.includes(supplyReference));
});

test('pilot keeps late provider outcomes for a call initiated within the window', async t => {
  const { voice } = fixture(t);
  const request = await voice.createOutboundCall(admin, call, options);
  process.env.SUPPLY_PILOT_EXPIRES_AT = '2001-01-01T00:00:00Z';
  await voice.acceptStatus({
    AccountSid: voice.accountSid, CallSid: request.callSid, CallStatus: 'completed',
  }, request.id);
  const status = await voice.getStatus(admin, key);
  assert.equal(status.canCall, false);
  assert.equal(status.recentCalls[0].status, 'completed');
  assert.equal(status.recentCalls[0].id, request.id);
});

test('non-pilot real channels keep regular authenticated access without a pilot clock', async t => {
  const { voice, wa, jobs, calls } = fixture(t);
  process.env.SUPPLY_PILOT = 'false';
  process.env.SUPPLY_PILOT_EXPIRES_AT = '';
  process.env.VOICE_TRIAL_KEY = '';
  process.env.VOICE_ALLOWED_DESTINATION = '';
  await wa.sendMessage(admin, send);
  await voice.createOutboundCall(admin, call);
  assert.deepEqual(jobs.map(job => '+' + job.to), [send.to]);
  assert.deepEqual(calls.map(item => item.to), [supplier]);
});
