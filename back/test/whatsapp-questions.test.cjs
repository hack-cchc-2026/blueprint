const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AutomationsService } = require('../api/dist/automations/automations.service');
const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');

const fromPhone = '12025550112';
const phone = '+' + fromPhone;
const chatId = fromPhone + '@c.us';
const tenantId = 'team';
const capturedAt = new Date(Date.now() - 50_000);
const text = 'Puedo entregar 4 unidades mañana a las 09:00';
const reply = { tenantId, chatId, fromPhone, capturedAt, text };

function fixture() {
  const saved = [], consumed = [], signals = [];
  const standard = [{
    id: 'mission', projectId: 'A', actorUserId: 'actor', targetPhone: phone, currentStepIndex: 1,
    nextRetryAt: new Date(+capturedAt + 120_000), updatedAt: new Date(+capturedAt - 5000),
    attempts: [{
      id: 'attempt', stepIndex: 1, status: 'WAITING_REPLY', providerJobId: 'job', channel: 'WHATSAPP',
      recipient: phone, createdAt: new Date(+capturedAt - 10000), outboundPayload: '¿Cuándo y cuánto puedes entregar?',
    }],
  }];
  const supply = [];
  const db = {
    tenant: { findUnique: async () => ({ id: tenantId, status: 'ACTIVE' }) },
    user: { findFirst: async () => null },
    project: { findFirst: async ({ where }) => ({ id: where.code }) },
    siteEvent: { upsert: async ({ create }) => {
      const item = { id: 'event-' + saved.length, ...create };
      saved.push(item);
      return item;
    } },
    agentMission: { findMany: async ({ where, select }) => {
      assert.equal(where.tenantId, tenantId);
      assert.equal(where.status, 'WAITING_REPLY');
      assert.equal(where.currentChannel, 'WHATSAPP');
      assert.equal(where.simulated, false);
      assert.equal(where.project.status, 'ACTIVE');
      assert.equal(where.OR[0].rule.enabled, true);
      assert.equal(where.OR[0].rule.continuous, false);
      assert.equal(where.OR[1].lookaheadPlan.tenantId, tenantId);
      assert.equal(where.OR[1].lookaheadPlan.status, 'ACTIVE');
      assert.equal(select.attempts.take, 1);
      assert.equal(select.attempts.orderBy[0].createdAt, 'desc');
      return standard.filter(m => typeof where.projectId !== 'string' || m.projectId === where.projectId);
    } },
    supplyStep: {
      findMany: async ({ where }) => supply.filter(s => (!where.projectId || s.projectId === where.projectId)
        && where.destination === s.destination),
      findFirst: async ({ where }) => supply.find(s => where.reference === s.reference &&
        (!where.projectId || s.projectId === where.projectId)),
    },
  };
  const api = new AutomationsService(db);
  api.resolveSystemContext = async () => ({ tenantId, userId: 'actor' });
  api.transition = async (_ctx, id, body, _version, evidence) => consumed.push({ id, body, evidence });
  api.supply = { handleReply: async input => { consumed.push({ id: input.supplyStepId, body: input.text }); return true; } };
  api.triggerByEvent = async () => [];
  const wa = new WhatsappService(db);
  wa.automationsService = api;
  const indexed = [];
  wa.vectorStore = { indexSafe: entry => indexed.push(entry) };
  wa.evaluateOperationalSignal = async data => { signals.push(data); };
  const receive = (change = {}) => wa.handleInbound({
    from: chatId, isGroup: false, timestampIso: capturedAt.toISOString(), body: text,
    externalId: 'wa-' + saved.length, ...change,
  });
  return { api, saved, consumed, signals, indexed, supply, standard, receive };
}

test('a shared inbox resolves a unique current standard question and keeps the original text and time', async () => {
  const { receive, saved, consumed, signals, indexed } = fixture();
  await receive();
  assert.equal(saved[0].projectId, 'A');
  assert.equal(indexed[0].projectId, 'A');
  assert.equal(indexed[0].sourceType, 'WHATSAPP');
  assert.ok(indexed[0].content.includes(text));
  assert.ok(!indexed[0].content.includes('missionAttemptId'));
  assert.equal(saved[0].rawText, text);
  assert.equal(saved[0].extractedJson.missionAttemptId, 'attempt');
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].id, 'mission');
  assert.equal(consumed[0].body.replyText, text);
  assert.equal(consumed[0].evidence.externalId, 'wa-0');
  assert.deepEqual(consumed[0].evidence.capturedAt, capturedAt);
  assert.deepEqual(signals, []);
});

test('two simultaneous questions cannot take an ambiguous reply or suppress a safety report', async () => {
  const { api, receive, saved, consumed, signals, standard } = fixture();
  standard.push({ ...standard[0], id: 'second', attempts: [{...standard[0].attempts[0], id: 'second-attempt', outboundPayload: 'Incluye #DABCDEF01'}] });
  await receive({ projectCode: 'A' });
  await receive();
  assert.ok(saved.every(item => item.extractedJson.replyNeedsReview));
  assert.equal(saved[1].projectId, undefined);
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, missionAttemptId: 'attempt' }), false);
  assert.deepEqual(consumed, []);
  assert.deepEqual(signals, []);
  await receive({ body: 'Accidente en obra', projectCode: 'A' });
  assert.equal(signals[0].projectId, 'A');
  assert.equal(signals[0].text, 'Accidente en obra');
  assert.deepEqual(consumed, []);
});

test('a standard question cannot take the answer to a concurrent supply question', async () => {
  const { api, receive, saved, consumed, signals, supply } = fixture();
  supply.push({ projectId: 'A', id: 'stock', destination: phone, reference: '#DABCDEF01' });
  await receive({ projectCode: 'A' });
  await receive();
  assert.ok(saved.every(item => item.extractedJson.replyNeedsReview));
  assert.equal(saved[1].projectId, undefined);
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, projectId: 'A', supplyStepId: 'stock' }), false);
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, missionAttemptId: 'attempt' }), false);
  assert.deepEqual(consumed, []);
  assert.deepEqual(signals, []);
  await receive({ body: 'Accidente en obra', projectCode: 'A' });
  assert.equal(signals[0].projectId, 'A');
  assert.equal(signals[0].text, 'Accidente en obra');
  assert.deepEqual(consumed, []);
});

test('question selection never guesses a site, a workflow or an older attempt', async () => {
  const { receive, saved, standard, supply, consumed, api } = fixture();
  supply.push({ projectId: 'B', id: 'stock', destination: phone });
  await receive();
  assert.equal(saved[0].projectId, undefined);
  assert.deepEqual(consumed, []);
  await receive({ projectCode: 'B' });
  await receive({ projectCode: 'A' });
  assert.deepEqual(consumed.map(x => x.id), ['stock', 'mission']);
  standard.push({ ...standard[0], id: 'other' });
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, projectId: 'A' }), false);
  standard.pop();
  const attempt = standard[0].attempts[0];
  for (const change of [
    { recipient: '+12025550199' }, { channel: 'EMAIL' }, { stepIndex: 0 }, { providerJobId: null },
    { createdAt: new Date(+capturedAt + 2000) }, { status: 'NO_ANSWER' }, { status: 'UNKNOWN' },
  ]) {
    standard[0].attempts = [{ ...attempt, ...change }];
    assert.equal(await api.handleInboundWhatsappReply({ ...reply, projectId: 'A' }), false);
  }
});

test('old references still disambiguate uniquely, never fall back to a different question', async () => {
  const { api, standard, supply, consumed } = fixture();
  standard[0].attempts[0].outboundPayload += '\nIncluye #DABCDEF09 al responder a esta solicitud.';
  supply.push({ projectId: 'A', id: 'stock', destination: phone, reference: '#DABCDEF01' });
  for (const code of ['#DABCDEF99', '#DABCDEF09 #DABCDEF01']) {
    assert.equal(await api.handleInboundWhatsappReply({ ...reply, text: text + ' ' + code }), false);
  }
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, text: text + ' #dabcdef09' }), true);
  assert.equal(await api.handleInboundWhatsappReply({ ...reply, text: text + ' #DABCDEF01' }), true);
  assert.deepEqual(consumed.map(x => x.id), ['mission', 'stock']);
});

async function duringSend(receipt, bodies = [text]) {
  const { api, standard, saved, signals, receive } = fixture();
  delete api.transition;
  const db = api.prisma;
  const actor = { tenantId, userId: 'actor', tenantRole: 'TENANT_ADMIN', projectRoles: [] };
  const mission = Object.assign(standard[0], {
    tenantId, attempts: [], status: 'IN_PROGRESS', currentStepIndex: 0,
    project: { status: 'ACTIVE', name: 'Site' }, rule: { enabled: true }, simulated: false,
    targetName: 'Proveedor', channelLadderJson: ['WHATSAPP'], slaMinutes: 10,
  });
  db.$transaction = async fn => fn(db);
  db.agentMission.findFirst = async () => structuredClone(mission);
  db.agentMission.update = async ({ data }) => {
    Object.assign(mission, data, { updatedAt: new Date() });
    return structuredClone(mission);
  };
  db.agentMission.updateMany = async ({ where, data }) => {
    if (mission.status !== where.status || +mission.updatedAt !== +where.updatedAt ||
        (where.attempts && mission.attempts[0]?.status !== where.attempts.some.status)) return { count: 0 };
    await db.agentMission.update({ data });
    return { count: 1 };
  };
  db.missionAttempt = {
    create: async ({ data }) => {
      const row = { ...data, createdAt: new Date(), id: 'attempt' };
      mission.attempts.push(row);
      return structuredClone(row);
    },
    update: async ({ data }) => Object.assign(mission.attempts[0], data, { updatedAt: new Date() }),
  };
  const queries = [], evaluations = [], sent = [];
  db.siteEvent.findMany = async ({ where, take }) => {
    queries.push(where);
    return saved.slice(0, take);
  };
  api.recipientStillActive = async () => true;
  api.resolveSystemContext = async () => actor;
  api.realtimeEvents = { emit() {} };
  api.evaluateReply = async (_, channel, value) => {
    evaluations.push({ channel, value });
    return { achieved: false, summary: 'Faltan detalles' };
  };
  api.whatsappService = {
    getTransportMode: () => 'real',
    sendMessage: async (_, input) => { sent.push(input); return { queued: true, jobId: 'job' }; },
    waitForSend: async () => {
      assert.equal(mission.attempts[0].status, 'PENDING');
      for (const body of bodies) await receive({ body, timestampIso: new Date().toISOString() });
      assert.equal(evaluations.length, 0);
      return { status: receipt };
    },
    getSendStatus: async () => ({ status: 'SENT' }),
  };
  await api.executeMissionCurrentStep({ ctx: actor, missionId: mission.id, autoSimulateReply: false });
  assert.equal(sent.length, 1);
  assert.equal(saved.length, bodies.length);
  assert.ok(saved.every(event => event.extractedJson.missionAttemptId === 'attempt'));
  assert.deepEqual(signals, []);
  const reconcile = () => api.reconcileWhatsapp(actor, structuredClone(mission), mission.attempts[0], new Date());
  return { queries, mission, evaluations, reconcile };
}

test('standard WhatsApp retains a reply while waiting for the queue receipt and releases it once after SENT', async () => {
  for (const receipt of ['SENT', 'PENDING']) {
    const { queries, mission, evaluations, reconcile } = await duringSend(receipt);
    if (receipt === 'PENDING') {
      assert.deepEqual(queries, []);
      assert.deepEqual(evaluations, []);
      await reconcile();
    }
    await reconcile();
    assert.equal(queries.length, 1);
    const { createdAt, ...scope } = queries[0];
    assert.deepEqual(scope, {
      tenantId, projectId: 'A', channel: 'WHATSAPP_DM', senderRef: chatId, isHseCritical: false,
      externalId: { not: null }, extractedJson: { path: ['missionAttemptId'], equals: 'attempt' },
    });
    assert.deepEqual(createdAt.gte, mission.attempts[0].createdAt);
    assert.ok(createdAt.lte >= createdAt.gte);
    assert.deepEqual(evaluations, [{ channel: 'WHATSAPP', value: text }]);
    assert.equal(mission.attempts[0].transcriptJson.at(-1).externalId, 'wa-0');
  }
});

test('a failed send or conflicting immediate replies cannot confirm a commitment', async () => {
  const rejected = await duringSend('FAILED');
  assert.deepEqual(rejected.queries, []);
  assert.deepEqual(rejected.evaluations, []);
  assert.equal(rejected.mission.attempts[0].status, 'FAILED');
  const correction = await duringSend('SENT', [text, 'Me equivoqué']);
  assert.deepEqual(correction.evaluations, []);
  assert.equal(correction.mission.attempts[0].status, 'WAITING_REPLY');
});
