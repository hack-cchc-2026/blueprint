const assert = require('node:assert/strict');
const { test } = require('node:test');
const voicePrisma = require('./voice-prisma.cjs');
const { AutomationsService } = require('../api/dist/automations/automations.service');
const { VoiceHistory } = require('../api/dist/voice/voice-history');
const { RoleSimulatorService } = require('../api/dist/omnichannel/role-simulator.service');

const ctx = { tenantId: 'one', tenantRole: 'TENANT_ADMIN', userId: 'admin', email: 'qa@example.test', projectRoles: [] };
const recipient = { phone: '+56900000000', email: null };
const text = 'Confirmo que llegan 15 unidades mañana entre las 9 y las 11.';
const timestamp = '2026-12-20T01:00:00.000Z';

async function fixture({ fail = false, owner = ctx.userId } = {}) {
  const db = voicePrisma();
  const history = new VoiceHistory(db);
  const attempts = [], tasks = [], calls = [], messages = [];
  const mission = {
    id: 'mission', tenantId: ctx.tenantId, projectId: 'site', actorUserId: ctx.userId,
    currentChannel: 'CALL', channelLadderJson: ['CALL', 'WHATSAPP', 'ESCALATE_INTERNAL'], currentStepIndex: 0,
    contactId: 'provider', targetName: 'QA', targetPhone: recipient.phone, targetEmail: null,
    status: 'IN_PROGRESS', updatedAt: new Date(), slaMinutes: 5, simulated: false,
    expectedFieldsJson: ['fecha_despacho_iso', 'cantidad_confirmada', 'franja_horaria', 'compromiso'],
    objectivePrompt: 'Confirmar entrega', entityTitle: 'Orden QA',
  };
  function snapshot() {
    return structuredClone({ ...mission, project: { name: 'QA', status: 'ACTIVE', workingHoursJson: { timezone: 'America/Santiago' } },
      rule: { enabled: true, projectId: 'site' }, attempts: attempts.slice(-1) });
  }
  function update(data) {
    Object.assign(mission, data, { updatedAt: new Date(+mission.updatedAt + 1) });
    return snapshot();
  }
  db.agentMission = {
    findFirst: async () => snapshot(),
    findMany: async () => mission.status === 'WAITING_REPLY' && mission.nextRetryAt ? [snapshot()] : [],
    update: async ({ data }) => update(data),
    updateMany: async ({ where, data }) => {
      if (where.id !== mission.id || where.status !== mission.status || +where.updatedAt !== +mission.updatedAt) return { count: 0 };
      update(data);
      return { count: 1 };
    },
  };
  db.automationRun = { findMany: async () => [], updateMany: async () => ({ count: 0 }) };
  db.missionAttempt = {
    create: async ({ data }) => {
      const attempt = { id: 'step_' + attempts.length, createdAt: new Date(), ...data };
      attempts.push(attempt);
      return attempt;
    },
    update: async ({ where, data }) => Object.assign(attempts.find(a => a.id === where.id), data),
  };
  db.actionItem = { create: async ({ data }) => tasks.push(data) };
  const voice = {
    isConfigured: true,
    getTransportMode: () => 'real',
    createOutboundCall: async (_ctx, body) => {
      const call = {
        ...body, id: 'qa-call', requestedBy: owner, tenantId: ctx.tenantId,
        callSid: 'fixture', createdAt: timestamp, direction: 'outbound', status: 'in-progress', logs: [], transcript: [],
      };
      calls.push({ call, reservation: structuredClone(attempts[0]) });
      await history.create(call);
      if (fail) throw new Error('Lost provider acknowledgement');
      return call;
    },
  };
  const wa = {
    getTransportMode: () => 'real',
    sendMessage: async (_, body) => {
      messages.push(body);
      return { queued: true, jobId: 'fake' };
    },
    waitForSend: async () => ({ status: 'SENT' }),
  };
  const simulator = new RoleSimulatorService(db);
  simulator.getModel = () => null;
  const replica = () => {
    const service = new AutomationsService(db, { resolveBestExternalContact: async () => recipient },
      { appendAuditEntry: async () => {} }, { emit() {} }, {}, simulator, voice, wa);
    service.resolveSystemContext = async () => ctx;
    return service;
  };
  const service = replica();
  await service.executeMissionCurrentStep({ ctx, missionId: mission.id, autoSimulateReply: false });
  const end = (speech, status = 'completed') => history.save({
    ...calls[0].call, status, endedAt: timestamp, logs: [{ source: 'openai', event: 'session.closed', timestamp }],
    transcript: [{ role: 'assistant', text: 'Se podrían entregar 40 unidades.', timestamp },
      ...(speech ? [{ role: 'user', text: speech, timestamp }] : [])],
  });
  return { replica, service, end, mission, attempts, tasks, calls, messages };
}

test('a real mission reserves its stable call ID, waits for the stream and processes one result across two replicas', async () => {
  const f = await fixture();
  const [attempt] = f.attempts;
  assert.equal(attempt.status, 'PENDING');
  assert.equal(attempt.providerJobId, 'qa-call');
  assert.equal(f.calls[0].reservation.id, f.calls[0].call.requestId);
  await assert.rejects(f.service.advanceMission(ctx, 'mission', { action: 'RETRY_CURRENT_CHANNEL' }), { status: 409 });
  await f.service.processDueWork();
  assert.equal(f.mission.status, 'WAITING_REPLY');
  await f.end(text);
  await Promise.all([f.replica().processDueWork(), f.replica().processDueWork()]);
  assert.equal(f.mission.status, 'ACHIEVED');
  assert.equal(f.mission.extractedDataJson.fecha_despacho_iso, '2026-12-20');
  assert.equal(attempt.status, 'REPLIED_ACHIEVED');
  assert.equal(attempt.transcriptJson.at(-1).text, text);
  assert.equal(f.tasks.length, 1);
  assert.equal(f.messages.length, 0);
  assert.equal(f.calls.length, 1);
});

test('a different actor, silence, an ambiguous reply, opt-out or lost acknowledgement require review without another contact', async () => {
  for (const options of [
    { owner: 'other', speech: text }, { speech: '' }, { speech: 'Mañana te confirmo.' },
    { speech: 'No me llamen más.' }, { fail: true },
  ]) {
    const f = await fixture(options);
    if (!options.fail) await f.end(options.speech);
    f.attempts[0].createdAt = new Date(0);
    await f.service.processDueWork();
    await f.replica().processDueWork();
    assert.equal(f.mission.status, 'ESCALATED');
    assert.equal(f.tasks.length, 1);
    assert.equal(f.calls.length, 1);
    assert.equal(f.messages.length, 0);
    assert.equal(f.mission.nextRetryAt, null);
  }
});

test('only definitive no-answer advances to the next authorized channel', async () => {
  const f = await fixture();
  await f.end('', 'busy');
  await f.service.processDueWork();
  await f.replica().processDueWork();
  assert.equal(f.attempts[0].status, 'NO_ANSWER');
  assert.equal(f.calls.length, 1);
  assert.equal(f.messages.length, 1);
  assert.equal(f.mission.currentChannel, 'WHATSAPP');
});
