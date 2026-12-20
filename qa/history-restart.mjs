// Only on disposable qa/compose.yaml. Run HISTORY_PHASE=write, restart API, then read.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const { HISTORY_PHASE: phase } = process.env;
assert.ok(['write','read'].includes(phase));
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(process.env.DATABASE_URL).host, 'db:5432');
assert.equal(process.env.OPENAI_BASE_URL, 'http://model:3900/v1');
assert.ok(!process.env.TWILIO_ACCOUNT_SID && !process.env.TWILIO_API_KEY_SECRET);
let token;
async function api(path, body, expected = body ? 201 : 200) {
  const form = body instanceof FormData;
  const response = await fetch('http://api:3000/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(!form && { 'content-type':'application/json' }) },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  assert.ok([expected].flat().includes(response.status), path + ' ' + response.status + ' ' + data.message);
  return data;
}
const write = phase === 'write';
const identity = { email: 'qa-history@example.test', password: 'QA-history-2026' };
const admin = write ? await api('auth/register-tenant', {
  ...identity, companyName: 'Historial QA', companySlug: 'qa-history', fullName: 'Admin QA',
}) : await api('auth/login', identity);
token = admin.accessToken;
const projectId = admin.user.projectRoles[0].projectId;
const tenantId = admin.user.tenant.id;
const scope = { projectId, tenantId };
const call = { projectId, transportMode:'sim', objective: 'Ensayo 1', to:'+56900000000', requestId:'22222222-1111-4111-8111-000000000001' };
async function verifyDecisionOutbox() {
  const login = { email: 'qa-notice@example.test', password: 'QA-notice-2026' };
  const { accessToken, user } = write
    ? await api('auth/register-tenant', { ...login, companyName: 'QA avisos', companySlug: 'qa-notice', fullName: 'Responsable QA' })
    : await api('auth/login', login);
  token = accessToken;
  const tenantId = user.tenant.id;
  const projectId = user.projectRoles[0].projectId;
  const scope = { tenantId, projectId };
  if (write) {
    await api('planning/projects/' + projectId + '/plans', {
      expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate:'2026-12-14', valuationDate:'2026-12-14',
      siteFixedDailyClp:'1200000', ufRate:null, tasks:[{ wbs:'A', name:'Losa', durationDays:3, predecessors:[] }],
    });
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('autoDispatch', 'false');
    form.set('file', new Blob(['WBS,Partida,Material,Cantidad,Unidad,atraso_dias\nA,Losa,Acero,50,kg,3\n']), 'notice.csv');
    const upload = await api('planning/weekly/upload', form);
    const ctx = { ...user, tenantId, userId:user.id, tenantSlug:user.tenant.slug, tenantName:user.tenant.name };
    await db.user.update({ where:{ id:user.id }, data:{ phone:'+56900000000' } });
    await db.notificationRule.create({ data:{ tenantId, userId:user.id, channel:'CALL', eventType:'DECISION_APPROVED' } });
    const { PlanningApiService } = require('./api/dist/planning/planning-api.service');
    const { PlanRepository } = require('./api/dist/planning/plan-repository');
    const { ProjectGuard } = require('./api/dist/auth/project.guard');
    const { GovernanceService } = require('./api/dist/governance/governance.service');
    const governance = new GovernanceService(db);
    const plans = new PlanRepository(db, new ProjectGuard(db), governance);
    // Stop at the commit boundary. This process never wakes a dispatcher.
    const service = new PlanningApiService(db, plans, governance, {
      modes: () => ({ callMode:'sim', whatsappMode:'sim' }), wake() {},
    });
    const input = { constraintId:upload.alerts[0].constraintId, costClp:'123000', recoverDays:1 };
    const { revision } = await service.simulateDecision(ctx, projectId, input);
    const command = { ...input, status:'APPROVED', expectedRevision:revision, idempotencyKey:randomUUID() };
    const first = await service.resolveDecision(ctx, projectId, command);
    assert.deepEqual((await service.resolveDecision(ctx, projectId, command)).receipt, first.receipt);
    const rows = await db.decisionNotification.findMany({ where:scope });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].decisionId, first.receipt.id);
    assert.equal(rows[0].status, 'PENDING');
    console.log('Decisión aprobada dos veces con la misma clave conserva un único aviso al confirmar.');
  } else {
    for (let i = 0; i < 60; ++i) {
      if (await db.decisionNotification.count({ where:{...scope, status:'PROCESSED'} })) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    const rows = await db.decisionNotification.findMany({ where:scope });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'PROCESSED');
    assert.equal(rows[0].attempts, 1);
    assert.equal(await db.voiceCall.count({ where:{...scope, transportMode:'sim'} }), 1);
    assert.equal(await db.auditLog.count({ where:{...scope, action:'NOTIFICATIONS_DISPATCHED_DECISION_APPROVED'} }), 1);
    console.log('Decisión · tras reiniciar, el aviso pendiente solo generó una llamada simulada y un evento de auditoría.');
  }
}

try {
  await api('voice/mode', { mode:'sim' });
  if (write) {
    const attempts = await Promise.all([api('voice/call', call, [201, 409]), api('voice/call', call, [201, 409])]);
    assert.ok(attempts.some(attempt => attempt.status === 'completed'));
    assert.equal(new Set(attempts.flatMap(attempt => attempt.id ?? [])).size, 1);
    for (let i = 1; i < 52; ++i) {
      await api('voice/call', { ...call, requestId: randomUUID(), objective: 'Ensayo ' + (i + 1) });
    }
    for (let i = 1; i <= 32; ++i) {
      const form = new FormData();
      form.set('projectId', projectId);
      form.set('autoDispatch', 'false');
      form.set('file', new Blob(['WBS,Partida,Material,Cantidad,Unidad\nR-' + i + ',Losa,Acero,' + (100 + i) + ',kg\n']), 'week-' + i + '.csv');
      const row = await api('planning/weekly/upload', form);
      if (i === 1) await api('planning/weekly/alerts/' + row.alerts[0].id + '/action', { action:'dismiss' });
    }
    console.log('Historial · creadas 32 cargas y 52 llamadas simuladas en empresa aislada.');
  } else {
    const rows = await api('planning/weekly/alerts');
    assert.equal(rows.length, 32, 'Cada carga debe sobrevivir al reinicio, incluidas las anteriores a las últimas 30.');
    assert.equal(rows.at(-1).filename, 'week-1.csv');
    const firstAlert = rows.at(-1).alerts[0];
    assert.equal(firstAlert.resolutionStatus, 'DISMISSED');
    assert.equal(firstAlert.actions.length, 1);
    const calls = (await api('voice/status')).recentCalls;
    assert.equal(calls.length, 52, 'Las llamadas anteriores a las últimas 50 siguen accesibles.');
    assert.equal(calls.at(-1).objective, 'Ensayo 1');
    assert.ok(calls.at(-1).transcript.length && calls.at(-1).endedAt);
    assert.equal((await api('voice/call', call)).id, calls.at(-1).id);
    assert.equal((await api('voice/status')).recentCalls.length, 52);
    await api('voice/call', { ...call, objective:'Solicitud distinta' }, 409);
    console.log('Historial · reinicio conserva 32 planes, alerta, actividad, 52 diálogos y clave de reintento.');

    // Replay an old mounted volume twice and verify a stale copy cannot overwrite newer information.
    const dir = await mkdtemp(join(tmpdir(), 'history-qa-'));
    try {
      process.env.VOICE_LOG_PATH = join(dir,'calls.json');
      process.env.WEEKLY_PLAN_LOG_PATH = join(dir,'uploads.json');
      const legacyCall = { ...calls[0], id:'legacy-1', requestId:randomUUID(), objective:'Legado' };
      const legacyPlan = { ...rows[0], id:'old-upload', planVersionNumber:99, alerts:[], alertCount:0 };
      await db.planVersion.create({ data:{...scope, versionNumber:99, kind:'WEEKLY_UPLOAD', label:'Legacy',
        calendarJson:{}, siteFixedDailyClp:1000 } });
      await writeFile(process.env.VOICE_LOG_PATH,JSON.stringify([legacyCall, { ...calls[0], status:'failed' }, { ...legacyCall, id:'orphan', tenantId:'other' }]));
      await writeFile(process.env.WEEKLY_PLAN_LOG_PATH,JSON.stringify([legacyPlan, { ...rows[0], filename:'old.csv' }]));
      const { VoiceService } = require('./api/dist/voice/voice.service');
      const { WeeklyPlanningService } = require('./api/dist/planning/weekly-planning.service');
      for (let i = 0; i < 2; i++) {
        await new VoiceService(db).onModuleInit();
        await new WeeklyPlanningService(db).onModuleInit();
      }
      const reloaded = (await api('voice/status')).recentCalls;
      assert.equal(reloaded.length, 53);
      assert.equal(reloaded.find(c => c.id === calls[0].id).status,'completed');
      assert.equal(reloaded.find(c => c.id === 'legacy-1').objective,'Legado');
      const again = await api('planning/weekly/alerts');
      assert.equal(again.length, 33);
      assert.equal(again[0].id,'old-upload');
      assert.ok(!again.some(r => r.filename === 'old.csv'));

      // Two separate processes reporting deliveries must retain both actions.
      const original = rows[0].alerts[0];
      await Promise.all(['qa-action-1','qa-action-2'].map(id => new WeeklyPlanningService(db).persistAlert({
        ...original, shortageQty: 9999, actions:[{ ...firstAlert.actions[0], id }],
      })));
      const { payload } = await db.weeklyUpload.findUniqueOrThrow({ where:{ id:rows[0].id } });
      assert.equal(payload.alerts[0].shortageQty, original.shortageQty);
      assert.equal(payload.alerts[0].liveSupplyState, undefined);
      assert.deepEqual(payload.alerts[0].actions.map(a => a.id).sort(), ['qa-action-1','qa-action-2']);

      // Bind an inbound fixture without opening any connection to an external provider.
      const replicas = [new VoiceService(db), new VoiceService(db)];
      const incoming = await replicas[0].createInboundContext({ id:tenantId, name:'QA' }, 'CA-history');
      const streams = await Promise.allSettled(replicas.map((service, i) =>
        service.bindStream(incoming.id, incoming.callSid, 'stream-' + i)));
      assert.equal(streams.filter(r => r.status === 'fulfilled').length, 1);
      const owner = streams.findIndex(r => r.status === 'fulfilled');
      const stream = streams[owner].value;
      replicas[owner].appendLiveTranscript(stream, 'user', 'Acero', 0, 10);
      await replicas[owner].onModuleDestroy();
      assert.equal((await replicas[1 - owner].getContext(stream.id)).transcript[0].text, 'Acero');
      console.log('Historial · dos réplicas guardan ambas acciones sin alterar el registro original y solo una abre la llamada.');
    } finally { await rm(dir, { recursive:true, force:true }); }
    token = (await api('auth/login', { email:'admin@litoral.cl', password:'Destraba2026!' })).accessToken;
    assert.ok(!(await api('planning/weekly/alerts')).some(row => row.tenantId === tenantId));
    assert.ok(!(await api('voice/status')).recentCalls.some(row => row.tenantId === tenantId));
    await api('planning/weekly/alerts/' + firstAlert.id + '/action', { action:'dismiss' }, 404);
    console.log('Historial · recuperación idempotente de JSON previo, visibilidad entre réplicas y aislamiento entre empresas.');
  }
  await verifyDecisionOutbox();
} finally { await db.$disconnect(); }
