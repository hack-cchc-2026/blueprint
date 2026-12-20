// In qa/compose.yaml, via exec -T api node --input-type=module.
// SUPPLY_PHASE=start and resume straddle an API restart. Omit for a single-process rehearsal.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const phase = process.env.SUPPLY_PHASE || 'all';
assert.ok(['start', 'resume', 'all'].includes(phase));
for (const [name, value] of Object.entries({
  NODE_ENV: 'test', WA_CLIENT_ID: 'isolated-qa', WA_DEFAULT_TENANT_SLUG: 'andes',
  DATABASE_URL: 'postgresql://qa:fixture@db:5432/qa', REDIS_URL: 'redis://redis:6379',
  PUBLIC_BASE_URL: 'https://qa.example.test', TWILIO_AUTH_TOKEN: 'qa-fixture-only',
  OPENAI_BASE_URL: 'http://model:3900/v1', OPENAI_API_KEY: 'fixture-not-valid',
  JWT_ACCESS_SECRET: 'isolated-qa-only',
})) assert.ok(process.env[name] === value, 'Expected the disposable fixture for ' + name);
for (const name of ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_API_KEY_SECRET', 'TWILIO_PHONE_NUMBER',
  'VOICE_ALLOWED_DESTINATION', 'VOICE_TRIAL_KEY', 'RESEND_API_KEY', 'SUPPLY_PILOT', 'SUPPLY_PROJECT_ID',
  'SUPPLY_PILOT_EXPIRES_AT',
  'SUPPLY_FIELD_WORKER_PHONE', 'SUPPLY_WAREHOUSE_KEEPER_PHONE', 'SUPPLY_SUPPLIER_PHONE', 'SUPPLY_SITE_CHIEF_PHONE']) assert.ok(!process.env[name], 'Unexpected ' + name);

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@destraba/database');
const { getWaConfig, evaluateWorkingHoursWindow } = require('@destraba/shared');
const { z } = require('zod');
const { redisUrl, statusKey } = getWaConfig();
const redis = new (require('ioredis'))(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 3000 });
try {
  for (let n = 0; ; n++) {
    const worker = JSON.parse(await redis.get(statusKey) || '{}');
    if (worker.status === 'CONNECTED') {
      assert.ok(worker.info?.pushname === 'QA Test' && worker.info.number === '56900000000' && worker.sessionId,
        'Expected qa/provider.cjs on the isolated queue');
      break;
    }
    assert.ok(n < 60, 'The isolated QA worker did not connect');
    await sleep(250);
  }
} finally { redis.disconnect(); }

const { SupplyMonitor } = require('./api/dist/automations/supply-monitor');
const { ContactsService } = require('./api/dist/contacts/contacts.service');
const { RoleSimulatorService } = require('./api/dist/omnichannel/role-simulator.service');
const { GovernanceService } = require('./api/dist/governance/governance.service');
const { VoiceHistory } = require('./api/dist/voice/voice-history');
const db = new PrismaClient();
const replica = new PrismaClient();
const started = Date.now();
const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const timezone = 'America/Santiago';
const day = (when, offset = 0) => {
  const local = evaluateWorkingHoursWindow(when, { timezone }).localDate;
  return new Date(Date.parse(local) + 86400000 * offset).toISOString().slice(0, 10);
};
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const code = z.string().trim().max(40).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const label = z.string().trim().min(2).max(120).regex(/^[^,;\r\n"]+$/);
const speech = z.string().trim().min(2).max(500);
const quantity = z.number().int().positive().max(999999);
const Scenario = z.object({
  project: label.default('Copia de Cordillera'), front: label.default('Piso 4'),
  material: label.default('WC Cerámico Completo'), sku: code.default('WC-01'),
  task: label.default('Instalación de WC en el piso 4'), wbs: code.default('B'),
  weeklyRef: code.default('SEM-01'), order: code.default('OC-412'),
  required: quantity.default(20), stock: z.number().int().min(0).max(999999).default(5),
  firstReceipt: quantity.optional(), firstGuide: code.default('GUIA-6'), secondGuide: code.default('GUIA-9'),
  fieldReply: speech.optional(), warehouseReply: speech.optional(), supplierReply: speech.optional(),
  hours: z.tuple([time, time]).default(['08:00', '18:00']),
  deliveryWindow: z.tuple([time, time]).default(['09:00', '11:00']),
  deliveryInDays: z.number().int().min(1).max(7).default(1),
}).strict().refine(s => s.required - s.stock > (s.firstReceipt || 1) &&
  s.firstGuide.toUpperCase() !== s.secondGuide.toUpperCase() &&
  minutes(s.hours[1]) - minutes(s.hours[0]) >= 60 && s.deliveryWindow[0] < s.deliveryWindow[1]);
let scenario = Scenario.parse({});
const mainSlug = 'qa-supply-' + (phase === 'all' ? randomUUID().slice(0, 8) : 'restart');
const phone = {
  FIELD_WORKER: '+12025550111', WAREHOUSE_KEEPER: '+12025550112',
  SITE_CHIEF: '+12025550113', SUPPLIER: '+12025550114',
};
// Optional private rehearsal in its own disposable stack. Run the script with
// node --input-type=module --eval so fd 0 is reserved for a JSON object keyed
// by the four roles above. Each value is {name, phone}. A fifth key, scenario,
// can override the defaults above. Never print this input.
const privateRun = process.env.SUPPLY_PRIVATE === '1';
const names = {};
if (privateRun) {
  assert.equal(phase, 'all', 'The private rehearsal runs in a single process');
  require('@nestjs/common').Logger.overrideLogger(false);
  try {
    const { scenario: options = {}, ...contacts } = JSON.parse(readFileSync(0, 'utf8'));
    scenario = Scenario.parse(options);
    assert.equal(Object.keys(contacts).length, 4);
    for (const role of Object.keys(phone)) {
      const person = contacts[role];
      assert.ok(typeof person.name === 'string' && /^[\p{L} .'-]{2,60}$/u.test(person.name.trim()));
      assert.ok(typeof person.phone === 'string' && /^\+?[0-9 ()-]+$/.test(person.phone));
      const digits = person.phone.replace(/\D/g, '');
      assert.match(digits, /^569\d{8}$/);
      phone[role] = '+' + digits;
      names[role] = person.name.trim();
    }
    assert.equal(new Set(Object.values(phone)).size, 4);
  } catch {
    throw new Error('Expected four distinct Chilean mobile contacts and a valid optional QA scenario');
  }
}
const missing = scenario.required - scenario.stock;
const firstQty = scenario.firstReceipt ?? Math.min(6, missing - 1);
const outstanding = missing - firstQty;
const fieldReply = scenario.fieldReply ?? 'Faltan ' + missing + ' unidades de ' + scenario.material +
  ' para la partida ' + scenario.wbs + ' (' + scenario.weeklyRef + ') en ' + scenario.front;
const warehouseReply = scenario.warehouseReply ?? 'Confirmo stock físico de ' + scenario.stock + ' unidades';
// Use the middle of the local shift, including after a change of UTC offset.
// Future dates keep the API wall-clock scheduler from claiming test work.
function workTime(date) {
  const anchor = new Date(date + 'T15:00:00Z');
  const at = minutes(evaluateWorkingHoursWindow(anchor, { timezone }).localTime);
  const middle = Math.floor((minutes(scenario.hours[0]) + minutes(scenario.hours[1])) / 2);
  return new Date(+anchor + (middle - at) * 60000);
}
let clock = workTime(day(new Date(), 2));
const fixtures = new Map();
const messages = [];
const calls = [];
const events = [];
const invalidEffects = [];

async function api(user, path, data, status, method = data ? 'POST' : 'GET') {
  const form = data instanceof FormData;
  const response = await fetch('http://localhost:3000/api/v1/' + path, {
    method, signal: AbortSignal.timeout(15000), redirect: 'error',
    headers: { ...(user && { authorization: 'Bearer ' + user.accessToken }),
      ...(!form && { 'content-type': 'application/json' }) },
    body: form ? data : JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.status, status ?? (method === 'POST' ? 201 : 200),
    method + ' ' + path + ' HTTP ' + response.status + ' ' + (result.message || ''));
  return result;
}

const login = (slug, role) => ({ email: role.toLowerCase() + '-' + slug + '@example.test', password: 'Supply-QA-only-2026' });
async function setup(slug, resume = false, orderOnly = false) {
  const credentials = login(slug, 'admin');
  const admin = resume ? await api(null, 'auth/login', credentials) : await api(null, 'auth/register-tenant', {
    ...credentials, companySlug: slug, companyName: 'Constructora QA', fullName: 'Admin QA',
    initialProjectName: scenario.project,
  });
  const projectId = admin.user.projectRoles[0].projectId;
  const scope = { tenantId: admin.user.tenant.id, projectId };
  const site = 'projects/' + projectId;
  const receive = (data, status) => api(admin, site + '/material-receipts', data, status);
  const hours = holidays => api(admin, site + '/working-hours',
    { timezone, days, start: scenario.hours[0], end: scenario.hours[1], holidays }, 200, 'PATCH');
  const date = day(clock, 4);
  const upload = async (autoDispatch, review = false) => {
    const form = new FormData();
    form.append('projectId', projectId);
    form.append('autoDispatch', String(autoDispatch));
    form.append('file', new Blob([
      'WBS,gantt_ref,Partida,Fecha_Inicio,Material,Cantidad_Requerida,Unidad,Atraso_Dias\n' +
      [scenario.weeklyRef, scenario.wbs, scenario.task, date, scenario.material, scenario.required, 'unidad', 3].join(',') + '\n',
    ], { type: 'text/csv' }), 'plan-semanal.csv');
    return api(admin, 'planning/weekly/' + (review ? 'review' : 'upload'), form);
  };
  if (!resume) {
    await hours([]);
    const assignees = {};
    for (const role of ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SITE_CHIEF', 'PROCUREMENT']) {
      await api(admin, 'users', { ...login(slug, role), fullName: names[role] || 'QA ' + role, phone: phone[role],
        projectAssignments: [{ projectId, role }] });
      if (role !== 'PROCUREMENT') {
        await api(admin, 'users', { ...login(slug, 'backup-' + role), fullName: 'Suplente ' + role,
          projectAssignments: [{ projectId, role }] });
        const user = await db.user.findFirstOrThrow({ where: { tenantId:scope.tenantId, email:login(slug, role).email } });
        assignees[role] = user.id;
      }
    }
    const supplierName = 'Insumos QA';
    await api(admin, 'contacts', { projectId, name: names.SUPPLIER || 'Proveedor QA', company: supplierName,
      contactType: 'SUPPLIER', phone: phone.SUPPLIER, erpSupplierMatch: supplierName });
    const material = { name: scenario.material, sku: scenario.sku, unit: 'unidad' };
    let resourceId;
    if (scenario.stock === 0) {
      // An empty warehouse has no initial receipt.
      const item = await db.resourceItem.create({ data: { ...scope, ...material, resourceType: 'MATERIAL' } });
      resourceId = item.id;
      await db.inventoryStock.create({ data: { ...scope, resourceId } });
    } else {
      const stock = await receive({ quantity: scenario.stock, idempotencyKey: randomUUID(),
        material: { kind: 'new', ...material } });
      resourceId = stock.resourceId;
    }
    await db.purchaseOrder.create({ data: { ...scope, resourceId, poNumber: scenario.order,
      supplierName, orderedQty: scenario.required, dispatchedQty: scenario.stock, remainingQty: missing } });
    if (!orderOnly) {
      await api(admin, 'planning/' + site + '/plans', {
        expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate: date, valuationDate: date,
        siteFixedDailyClp: '1200000', ufRate: null, tasks: [{ wbs: scenario.wbs, name: scenario.task, durationDays: 3, predecessors: [] }],
      });
      assert.equal((await upload(false, true))[0].shortage, missing);
      assert.equal(await db.planningConstraint.count({ where: scope }), 0);
      const silent = (await upload(false)).alerts[0];
      const alert = (await upload(true)).alerts[0];
      assert.equal(silent.constraintId, alert.constraintId);
      assert.deepEqual([alert.shortageQty, alert.erpCheck.poNumber, alert.actions.length], [missing, scenario.order, 0]);
    }
    assert.equal(await db.voiceCall.count({ where: scope }), 0);
    await db.automationRule.create({ data: {
      ...scope, name: 'QA suministro semanal', enabled: true, continuous: true, respectWorkingHours: true,
      armedByUserId: admin.user.id, armedModes: { CALL: 'real', WHATSAPP: 'real' }, nextScanAt: clock,
      triggerJson: { id: 'w', type: orderOnly ? 'PO_DELAYED_OR_NO_DISPATCH' : 'WEEKLY_PLAN_SHORTAGE', params: {} }, conditionsJson: [],
      actionsJson: [{ id: 's', type: 'AGENTIC_CONTACT_MISSION', params: {
        assignees, targetMode: 'PO_SUPPLIER_MATCH', notifyChief: true, channelLadder: ['CALL', 'ESCALATE_INTERNAL'],
      } }],
    } });
  }
  const rule = await db.automationRule.findFirstOrThrow({ where: { ...scope, continuous: true } });
  const order = await db.purchaseOrder.findFirstOrThrow({ where: scope });
  const alert = orderOnly ? null : (await api(admin, 'planning/weekly/alerts?projectId=' + projectId))[0].alerts[0];
  const fixture = {
    scope, admin, site, slug, rule, alert, order, hours, upload, receive,
    member: role => api(null, 'auth/login', login(slug, role)),
    setRule: data => db.automationRule.update({ where: { id: rule.id }, data }),
    delivery: (quantity, guide) => ({ quantity, guide, purchaseOrderId: order.id, idempotencyKey: randomUUID(),
      material: { kind: 'existing', resourceId: order.resourceId } }),
    state: () => db.supplyCase.findFirstOrThrow({ where: scope }),
    sent: role => messages.filter(m => m.projectId === projectId && m.to === phone[role]),
    dialed: () => calls.filter(c => c.projectId === projectId),
  };
  fixtures.set(projectId, fixture);
  return fixture;
}

// Only replace network transports. The history, permissions, calendar, reservations,
// supply records and role resolution all use the same PostgreSQL database as the API.
const history = new VoiceHistory(db);
function worker(client, trialVoice) {
  // An exception thrown by a test transport can be caught and treated as a delivery failure.
  // Record it separately so that a negative-path test cannot pass for the wrong reason.
  const verifyScope = (ctx, input, allowed) => {
    const fixture = fixtures.get(input.projectId);
    if (!fixture || ctx.userId !== fixture.admin.user.id || ctx.tenantId !== fixture.scope.tenantId ||
        input.transportMode !== 'real' || !allowed.includes(input.to)) {
      invalidEffects.push('Unexpected contact, actor or transport');
      throw new Error('Rejected unexpected contact');
    }
  };
  const voice = {
    isConfigured: true,
    trialRequired: false,
    getTransportMode: () => 'real',
    async createOutboundCall(ctx, input, options) {
      calls.push(input);
      verifyScope(ctx, input, [phone.SUPPLIER]);
      assert.ok(!options?.trialKey);
      assert.match(input.requestId, /^[a-f0-9-]{36}$/i);
      const createdAt = clock.toISOString();
      const call = { ...input, tenantId: ctx.tenantId, requestedBy: ctx.userId, tenantName: ctx.tenantName,
        id: 'call_' + randomUUID(), callSid: 'fixture_' + randomUUID(), voice: 'coral', direction: 'outbound',
        status: 'in-progress', from: '+12025550110', createdAt, transcript: [],
        logs: [{ timestamp: createdAt, source: 'twilio', event: 'call.created' }] };
      await new VoiceHistory(client).create(call);
      return call;
    },
  };
  const whatsapp = {
    // In the private trial the supplier owns the linked account. Only the other
    // three parties may receive WhatsApp. The supplier is reached by voice.
    async getStatus() { return { readyToSend: true, info: { number: phone.SUPPLIER.slice(1) } }; },
    getTransportMode: () => 'real',
    async sendMessage(ctx, input, options) {
      messages.push(input);
      verifyScope(ctx, input, [phone.FIELD_WORKER, phone.WAREHOUSE_KEEPER, phone.SITE_CHIEF]);
      if (process.env.SUPPLY_PILOT === 'true') {
        const { assertPilotReservation } = require('./api/dist/automations/supply-pilot');
        await assertPilotReservation(client, ctx, { channel: 'WHATSAPP', destination: input.to,
          projectId: input.projectId, stepId: options.supplyStepId, sender: options.expectedSender });
      }
      return { queued: true, jobId: 'qa_' + randomUUID() };
    },
    async waitForSend() { return { status: 'SENT' }; },
    async getSendStatus() { return { status: 'SENT' }; },
  };
  const governance = new GovernanceService(client);
  return new SupplyMonitor(client, new ContactsService(client, governance), trialVoice ?? voice, whatsapp,
    new RoleSimulatorService(client), { emit: event => events.push(event) }, governance);
}

let workers = [worker(db), worker(replica)];
async function scan(ms = 65_000, weeklyEvent) {
  clock = new Date(clock.getTime() + ms);
  assert.equal(await db.automationRule.count({ where: { continuous: true, enabled: true,
    NOT: { tenantId: { in: [...fixtures.values()].map(f => f.scope.tenantId) } },
  } }), 0, 'Refusing to scan rules outside this QA run');
  const scans = workers.map(w => w.scanDueSupply(clock));
  if (weeklyEvent) scans.push(workers[0].discover(weeklyEvent.rule, clock, [weeklyEvent.alert.constraintId]));
  await Promise.all(scans);
  assert.deepEqual(invalidEffects, []);
}
async function expectStage(fixture, stage, limit = 3) {
  let current = await fixture.state();
  for (let i = 0; current.stage !== stage && i < limit; ++i) {
    await scan();
    current = await fixture.state();
  }
  assert.equal(current.stage, stage, fixture.slug + ' · ' + current.stage + ' · ' + current.detail);
  return current;
}
function checkPrompt(fixture, role) {
  const outbound = fixture.sent(role);
  assert.equal(outbound.length, 1, 'One WhatsApp request to ' + role);
  assert.doesNotMatch(outbound[0].message, /#D[0-9A-F]{8}\b/i, 'The crew can answer in plain text');
}
// A question sent before the upgrade already has a stored reference. Exercise
// that compatibility path independently of the text visible to the crew today.
async function legacyReference(fixture, role) {
  const step = await db.supplyStep.findFirstOrThrow({
    where: { ...fixture.scope, stage: role, channel: 'WHATSAPP', destination: phone[role] },
  });
  assert.match(step.reference, /^#D[0-9A-F]{8}$/);
  return step.reference;
}
function reply(fixture, role, text, extra = {}) {
  const fromPhone = phone[role].slice(1);
  return workers[0].handleReply({ ...fixture.scope, fromPhone, chatId: fromPhone + '@c.us', text, ...extra }, clock);
}
async function checkStock(fixture, testCorrelation = false) {
  checkPrompt(fixture, 'FIELD_WORKER');
  checkPrompt(fixture, 'WAREHOUSE_KEEPER');
  if (testCorrelation) {
    assert.equal(await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply, { isGroup: true, chatId: '123@g.us' }), false);
    assert.equal(await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply, { projectId: randomUUID() }), false);
    assert.equal(await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply, { tenantId: randomUUID() }), false);
    assert.equal(await reply(fixture, 'SITE_CHIEF', warehouseReply), false);
    assert.equal(await reply(fixture, 'FIELD_WORKER', fieldReply, { chatId: phone.SITE_CHIEF.slice(1) + '@c.us' }), false);
    assert.equal(await reply(fixture, 'FIELD_WORKER', fieldReply, { capturedAt: new Date(+clock - 86400000) }), false);
    assert.equal(await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply, { capturedAt: new Date(+clock + 86400000) }), false);
    assert.equal(await db.supplyStep.count({ where: { ...fixture.scope, evidence: { not: null } } }), 0);
    assert.equal(fixture.dialed().length, 0);
  }
  assert.ok(await reply(fixture, 'FIELD_WORKER', fieldReply));
  if (testCorrelation) await reply(fixture, 'FIELD_WORKER', fieldReply);
  assert.ok(await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply));
  if (testCorrelation) await reply(fixture, 'WAREHOUSE_KEEPER', warehouseReply);
}
async function onlyCall(fixture) {
  const rows = await db.voiceCall.findMany({ where: fixture.scope });
  assert.equal(rows.length, 1, 'One persisted outbound call');
  const call = rows[0].payload;
  assert.equal(call.requestId, rows[0].requestId);
  assert.ok(call.requestId && call.callSid && call.to === phone.SUPPLIER);
  return call;
}
async function start() {
  const f = await setup(mainSlug);
  const chief = await f.member('SITE_CHIEF');
  const route = 'automations/' + f.rule.id;
  await api(f.admin, route + '/run', { dryRun: false }, 400);
  await api(chief, route, { enabled: false }, 403, 'PATCH');
  const dry = await api(f.admin, route + '/run', { dryRun: true });
  assert.equal(dry.mode, 'DRY_RUN');
  assert.equal(dry.supplyPreview.length, 1);
  assert.equal(dry.supplyPreview[0].remaining, missing);
  assert.deepEqual(dry.supplyPreview[0].participants.map(p => p.role).sort(), Object.keys(phone).sort());
  for (const number of Object.values(phone)) assert.ok(!JSON.stringify(dry).includes(number.slice(1)));
  if (privateRun) {
    for (const person of dry.supplyPreview[0].participants) {
      assert.ok(person.name === names[person.role] && person.phone.endsWith(phone[person.role].slice(-4)));
    }
  }
  assert.equal(await db.supplyCase.count({ where: f.scope }), 0);
  await f.hours([day(clock)]);
  await scan(65_000, f);
  assert.deepEqual([messages.length, calls.length], [0, 0], 'No contacts on a holiday');
  assert.equal(await db.automationRun.count({ where: { ...f.scope, ruleId: f.rule.id, mode: 'LIVE' } }), 1,
    'A weekly notification racing two discovery processes creates one execution');
  await f.hours([]);
  await f.setRule({ enabled: false });
  await scan();
  assert.deepEqual([messages.length, calls.length], [0, 0], 'Paused rules are inert');
  for (const change of [{ armedByUserId: chief.user.id }, { armedModes: { CALL: 'sim', WHATSAPP: 'real' } }]) {
    await f.setRule({ enabled: true, nextScanAt: clock, armedByUserId: f.admin.user.id, ...change });
    await scan();
    assert.equal((await db.automationRule.findUniqueOrThrow({ where: { id: f.rule.id } })).enabled, false);
    assert.deepEqual([messages.length, calls.length], [0, 0], 'A lost permission or changed transport must pause');
  }
  await f.setRule({ enabled: true, nextScanAt: clock, armedModes: f.rule.armedModes });
  await scan();
  const state = await expectStage(f, 'CHECK_STOCK');
  assert.deepEqual([state.remaining, state.available, state.orderId], [missing, scenario.stock, f.order.id]);
  assert.deepEqual(state.constraintIds, [f.alert.constraintId]);
  assert.equal((await f.upload(true)).alerts[0].constraintId, f.alert.constraintId);
  await scan();
  assert.equal(await db.supplyCase.count({ where: f.scope }), 1, 'No duplicate on reimport or concurrent scan');
  await checkStock(f, true);
  for (let i = 0; i < 3 && calls.length === 0; i++) await scan();
  assert.deepEqual([calls.length, messages.length], [1, 4]);
  for (const role of ['FIELD_WORKER','WAREHOUSE_KEEPER']) {
    assert.equal(f.sent(role).length,2);
    assert.match(f.sent(role)[1].message,/Recibimos tu respuesta.*Gracias/s);
  }
  const call = await onlyCall(f);
  assert.equal(call.status, 'in-progress');
  const { missionId } = await f.state();
  assert.ok(missionId);
  const attempt = await db.missionAttempt.findFirstOrThrow({ where: { missionId, channel: 'CALL' } });
  assert.deepEqual([attempt.providerJobId, attempt.status], [call.id, 'PENDING']);
  assert.equal(await db.actionItem.count({ where: f.scope }), 0);
  await api(f.admin, 'automations/missions/' + missionId + '/advance', { action: 'RETRY_CURRENT_CHANNEL' }, 409);
  await api(f.admin, 'automations/missions/' + missionId + '/trial-call', {}, 403);
  const visible = await api(chief, 'automations/supply?projectId=' + f.scope.projectId);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].id, state.id);
  assert.ok(visible[0].owner && visible[0].detail && visible[0].steps.length);
  for (const number of Object.values(phone)) assert.ok(!JSON.stringify(visible).includes(number.slice(1)));
  console.log('PASS supply · holiday, pause, deduplication, plain-text WhatsApp replies, one call in progress', state.id);
}

// The callback can arrive before the final transcript. Start with the assistant's
// words only, then add the caller's evidence through the persisted VoiceHistory.
async function resume() {
  workers = [worker(db), worker(replica)];
  const f = await setup(mainSlug, true);
  const call = await onlyCall(f);
  const priorCalls = calls.length;
  const priorField = f.sent('FIELD_WORKER').length;
  const priorWarehouse = f.sent('WAREHOUSE_KEEPER').length;
  clock = new Date(call.createdAt);
  assert.equal(call.status, 'in-progress');
  const endedAt = new Date(clock.getTime() + 60_000).toISOString();
  const assistant = { role: 'assistant', text: '¿Llegan ' + scenario.required + ' unidades hoy a las 17?', timestamp: call.createdAt };
  const callback = { ...call, status: 'completed', endedAt, transcript: [assistant] };
  await history.save(callback);
  await scan();
  assert.equal((await f.state()).proposal, null, 'No commitment before the final voice fragment');
  assert.equal(f.sent('SITE_CHIEF').length, 0);
  const promisedDate = day(clock, scenario.deliveryInDays);
  const evidence = scenario.supplierReply ?? 'Confirmo que llegan ' + missing + ' unidades ' +
    (scenario.deliveryInDays === 1 ? 'mañana' : promisedDate) + ' entre las ' +
    scenario.deliveryWindow.map(t => t.endsWith(':00') ? String(Number(t.slice(0, 2))) : t).join(' y las ');
  const closed = { ...callback, transcript: [assistant, { role: 'user', text: evidence, timestamp: endedAt }],
    logs: [...call.logs, { timestamp: endedAt, source: 'openai', event: 'session.closed' }] };
  await history.save(closed);
  await history.save(closed);
  await scan();
  const proposed = await expectStage(f, 'VALIDATE_COMMITMENT');
  assert.equal(proposed.proposal.promisedDate, promisedDate);
  assert.equal(parseFloat(proposed.proposal.quantity), missing);
  assert.equal(proposed.proposal.time, scenario.deliveryWindow.join('–'));
  assert.ok(proposed.proposal.evidence.includes(evidence));
  assert.equal(proposed.remaining, missing);
  assert.equal(await db.actionItem.count({ where: f.scope }), 0, 'No unauthorized task');
  const balance = async () => (await db.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } })).remainingQty;
  assert.equal(await balance(), missing, 'A promise must not change stock or the open balance');
  await scan();
  assert.equal(f.sent('SITE_CHIEF').length, 1);
  assert.ok(f.sent('SITE_CHIEF')[0].message.includes(missing + ' unidad'));

  const chief = await f.member('SITE_CHIEF');
  const buyer = await f.member('PROCUREMENT');
  const store = await f.member('WAREHOUSE_KEEPER');
  const approve = 'planning/weekly/alerts/' + f.alert.id + '/action';
  await api(chief, approve, { action: 'approve' }, 403);
  await api(f.admin, approve, { action: 'approve' });
  const tasks = await db.actionItem.findMany({ where: f.scope });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].constraintId, f.alert.constraintId);
  const task = 'planning/' + f.site + '/tasks/' + tasks[0].id;
  const commit = { action: 'commit', promisedDate, evidence };
  await api(buyer, task, { ...commit, evidence: '' }, 400);
  assert.ok((await api(buyer, task, commit)).folio);
  await expectStage(f, 'TRACK_RECEIPT');
  const complete = { action: 'complete', evidence: 'Ambas guías registradas por bodega' };
  const receive = (data, status) => api(store, f.site + '/material-receipts', data, status);
  const first = f.delivery(firstQty, scenario.firstGuide);
  const receipt = await receive(first);
  assert.equal((await receive(first)).folio, receipt.folio);
  await receive({ ...first, idempotencyKey: randomUUID() }, 409);
  await api(buyer, task, complete, 409);
  await scan();
  assert.equal(await balance(), outstanding);
  assert.equal((await f.state()).remaining, outstanding);
  assert.equal((await f.state()).proposal.promisedDate, promisedDate);
  await scan(+workTime(day(clock, scenario.deliveryInDays + 1)) - +clock);
  await scan();
  assert.equal(f.sent('SITE_CHIEF').length, 2, 'Only one overdue reminder');
  assert.ok(f.sent('SITE_CHIEF')[1].message.includes(outstanding + ' unidad'));
  await receive(f.delivery(outstanding, scenario.secondGuide));
  assert.equal(await balance(), 0);
  const ready = await expectStage(f, 'VERIFY');
  assert.equal(ready.remaining, 0);
  const manual = 'automations/supply/' + ready.id + '/action';
  const signature = { action: 'VERIFY_RECEIPT', reason: 'Comprobación de guías de bodega' };
  await api(chief, manual, signature, 409);
  await api(buyer, task, complete);
  const hazard = await api(f.admin, 'events/hse', {
    projectId: f.scope.projectId, front: scenario.front, description: 'Baranda suelta en ' + scenario.front,
    assigneeId: chief.user.id, requestId: randomUUID(), constraintId: f.alert.constraintId,
  });
  const verify = { action: 'verify', evidence: 'Recepción verificada de ' + scenario.material + ' en ' + scenario.front };
  await api(chief, task, verify, 409);
  await scan();
  assert.notEqual((await f.state()).stage, 'CLOSED');
  assert.equal(f.sent('FIELD_WORKER').length, priorField, 'No final update while safety is unresolved');
  await api(chief, 'events/hse/' + hazard.id + '/ack', {});
  await api(f.admin, 'events/hse/' + hazard.id + '/resolve', { reason: 'Baranda reinstalada e inspeccionada' });
  assert.ok((await api(chief, task, verify)).folio);
  await api(chief, task, verify, 409);
  await api(chief, manual, signature, 409);
  const done = await expectStage(f, 'CLOSED');
  await scan();
  assert.equal(f.sent('FIELD_WORKER').length, priorField + 1, 'Exactly one verified update');
  assert.match(f.sent('FIELD_WORKER').at(-1).message, /verificad/i);
  assert.equal(f.sent('WAREHOUSE_KEEPER').length, priorWarehouse);
  assert.equal(calls.length, priorCalls, 'No repeat calls on restart, expiry or closure');
  await onlyCall(f);
  assert.equal(await db.actionItem.count({ where: { ...f.scope, status: 'VERIFIED' } }), 1);
  assert.equal(await db.supplyCase.count({ where: f.scope }), 1);
  const steps = await db.supplyStep.findMany({ where: { caseId: done.id } });
  assert.equal(steps.filter(s => s.channel === 'CALL').length, 1);
  assert.ok(events.some(e => e.type === 'mission_updated' && e.projectId === f.scope.projectId));
  const audit = await db.auditLog.findMany({ where: { ...f.scope, action: { startsWith: 'SUPPLY_' } },
    orderBy: { createdAt: 'asc' } });
  for (const stage of ['OPENED', 'CONTACT_SUPPLIER', 'VALIDATE_COMMITMENT', 'TRACK_RECEIPT', 'VERIFY', 'CLOSED']) {
    assert.ok(audit.some(row => row.action === 'SUPPLY_' + stage && row.folio && row.payloadJson.caseId === done.id),
      'Missing audit trail for ' + stage);
  }
  await f.setRule({ enabled: false, nextScanAt: null });
  console.log('PASS supply · restart, delayed voice, approval,', [missing, outstanding, 0].join(' → '),
    'overdue once, safety gate and verified closure', done.id);
}

async function alternateOutcomes() {
  const [revoked, covered, unanswered, silent, partial] = await Promise.all(
    ['revoked', 'covered', 'unanswered', 'silent', 'partial'].map(name => setup('qa-' + name + '-' + randomUUID().slice(0, 8))),
  );
  await scan();
  const foreign = await api(unanswered.admin, 'automations/supply?projectId=' + covered.scope.projectId);
  assert.deepEqual(foreign, []);
  await checkStock(revoked);
  await checkStock(covered);
  const contact = await db.externalContact.findFirstOrThrow({ where: revoked.scope });
  await api(revoked.admin, 'contacts/' + contact.id, { isActive: false }, 200, 'PATCH');
  await covered.receive(covered.delivery(15, 'GUIA-TOTAL'));
  const reached = [unanswered, silent, partial];
  for (const f of reached) await checkStock(f);
  for (let i = 0; i < 3 && reached.some(f => !f.dialed().length); i++) await scan();
  assert.equal(revoked.dialed().length, 0);
  assert.equal(covered.dialed().length, 0);
  assert.equal((await covered.state()).remaining, 0);
  const partialReply = 'Sí, confirmo la entrega parcial de 6 unidades mañana entre las 10 y las 12';
  for (const f of reached) {
    const call = await onlyCall(f);
    const endedAt = new Date(clock.getTime() + 10000).toISOString();
    const transcript = [];
    if (f !== unanswered) transcript.push({
      role: 'assistant', timestamp: call.createdAt, text: 'Confirmo que llegan 15 unidades mañana entre las 9 y las 11',
    });
    if (f === partial) transcript.push({ role: 'user', timestamp: endedAt, text: partialReply });
    await history.save({ ...call, endedAt, status: f === unanswered ? 'no-answer' : 'completed', transcript,
      logs: [...call.logs, { timestamp: endedAt, source: 'openai', event: 'session.closed' }] });
  }
  await scan();
  await scan(16 * 60000);
  await scan();
  for (const f of [revoked, unanswered, silent]) {
    const item = await f.state();
    assert.equal(item.stage, 'REVIEW', f.slug + ' ' + item.detail);
    assert.equal(item.proposal, null);
    assert.ok(item.detail && item.owner);
  }
  const proposal = await expectStage(partial, 'VALIDATE_COMMITMENT');
  assert.equal(proposal.remaining, 15, 'A partial promise is not a physical receipt');
  assert.match(proposal.proposal.quantity, /^6\b/);
  assert.match(proposal.proposal.time, /10.*12/);
  assert.match(partial.sent('SITE_CHIEF')[0].message, /\b9\b/, 'The chief needs the uncommitted amount');
  for (const f of reached) {
    assert.equal(f.dialed().length, 1);
    assert.equal(f.sent('SITE_CHIEF').length, 1);
  }
  const review = 'automations/supply/' + (await revoked.state()).id + '/action';
  const cancel = { action: 'CANCEL', reason: 'Proveedor revocado en directorio de QA' };
  await api(revoked.admin, review, { ...cancel, reason: '' }, 400);
  await api(revoked.admin, review, cancel);
  await scan();
  assert.equal((await revoked.state()).stage, 'CANCELLED');
  assert.equal(revoked.dialed().length + covered.dialed().length, 0);
  await signReceipt(covered, await covered.member('SITE_CHIEF'));
  console.log('PASS supply · independent cases, revoked contact, early delivery, unanswered, assistant-only and partial commitments');
}

// With no approved task, only site leadership can sign the recorded receipt.
// Check both a linked weekly constraint and a purchase order without a plan.
async function signReceipt(f, signer) {
  const item = await expectStage(f, 'VERIFY');
  assert.equal(item.remaining, 0);
  assert.equal(await db.actionItem.count({ where: f.scope }), 0);
  const action = 'automations/supply/' + item.id + '/action';
  const pending = async () => (await api(signer, 'automations/supply?projectId=' + f.scope.projectId))[0].needsReceiptVerification;
  const body = { action: 'VERIFY_RECEIPT', reason: 'Conteo físico y guías comprobados por jefatura.' };
  assert.equal(await pending(), true);
  await api(await f.member('WAREHOUSE_KEEPER'), action, body, 403);
  await api(signer, action, { ...body, reason: '  ' }, 400);
  if (f.alert) {
    const hazard = await api(f.admin, 'events/hse', {
      projectId: f.scope.projectId, front: scenario.front, description: 'Baranda sin anclaje',
      assigneeId: signer.user.id, requestId: randomUUID(), constraintId: f.alert.constraintId,
    });
    await api(signer, action, body, 409);
    await api(signer, 'events/hse/' + hazard.id + '/ack', {});
    await api(f.admin, 'events/hse/' + hazard.id + '/resolve', { reason: 'Anclaje asegurado e inspeccionado' });
  }
  await scan();
  assert.equal(f.sent('FIELD_WORKER').length, 1, 'No closure before signed receipt');
  assert.equal(await pending(), true);
  // API actions wake the case on wall time. Keep the background worker out
  // while the simulated clock takes over for the final field update.
  await f.setRule({ enabled: false });
  assert.ok((await api(signer, action, body)).ok);
  await api(signer, action, body, 409);
  assert.equal(await pending(), false);
  const audit = await db.auditLog.findMany({ where: { ...f.scope, action: 'SUPPLY_RECEIPT_SIGNED' } });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actorUserId, signer.user.id);
  assert.equal(audit[0].payloadJson.reason, body.reason);
  await db.supplyCase.update({ where: { id: item.id }, data: { nextCheckAt: clock } });
  await f.setRule({ enabled: true });
  await expectStage(f, 'CLOSED');
  await scan();
  assert.equal(f.sent('FIELD_WORKER').length, 2);
  assert.equal(f.dialed().length, 0);
}

async function crewDialogue() {
  const f = await setup('qa-dialogue-' + randomUUID().slice(0,8));
  await scan();
  for (const text of ['¿Quién ganó el partido?', 'Faltan doritos', 'Tengo 8 entradas para el partido']) {
    await reply(f,'FIELD_WORKER',text);
    await reply(f,'WAREHOUSE_KEEPER',text);
  }
  await scan();
  assert.equal(await db.supplyStep.count({where:{...f.scope,evidence:{not:null}}}),0);
  checkPrompt(f,'FIELD_WORKER');
  checkPrompt(f,'WAREHOUSE_KEEPER');
  await reply(f,'FIELD_WORKER','Faltan varios');
  await reply(f,'WAREHOUSE_KEEPER','Hay 7 disponible');
  await scan();
  assert.match(f.sent('FIELD_WORKER')[1].message,/cantidad y su unidad/);
  assert.match(f.sent('WAREHOUSE_KEEPER')[1].message,/Confirmas que hay 7 unidades/);
  assert.equal(f.dialed().length,0);
  await reply(f,'FIELD_WORKER','¿Cuánto?');
  await reply(f,'WAREHOUSE_KEEPER','Sí');
  await scan();
  assert.equal(f.sent('FIELD_WORKER').length,3);
  assert.match(f.sent('WAREHOUSE_KEEPER')[2].message,/Gracias/);
  await reply(f,'FIELD_WORKER',fieldReply);
  await scan();
  await scan();
  assert.equal((await f.state()).stage,'REVIEW');
  assert.equal(f.sent('SITE_CHIEF').length,1);
  for(const role of ['FIELD_WORKER','WAREHOUSE_KEEPER'])
    assert.equal(f.sent(role).filter(m=>m.message.includes('Recibimos tu respuesta')).length,1);
  assert.equal(f.dialed().length,0);
  await f.setRule({enabled:false});
  const unresolved=await setup('qa-unclear-' + randomUUID().slice(0,8));
  await scan();
  await reply(unresolved,'WAREHOUSE_KEEPER',warehouseReply);
  for(const text of ['No sé','Tal vez','No estoy seguro']) {
    await reply(unresolved,'FIELD_WORKER',text);
    await scan();
  }
  await scan();
  assert.equal(unresolved.sent('FIELD_WORKER').length,4);
  assert.match(unresolved.sent('FIELD_WORKER')[3].message,/Jefatura.*\n¡Gracias/);
  assert.equal((await unresolved.state()).stage,'REVIEW');
  assert.equal(unresolved.dialed().length,0);
  await unresolved.setRule({enabled:false});
  console.log('PASS supply · unrelated text ignored, scoped clarifications, late answer, one receipt per person, no premature call');
}

async function changedRepliesAndBalance() {
  const [correction, safety, late, standalone] = await Promise.all(
    ['correction', 'safety', 'late', 'standalone'].map(name =>
      setup('qa-' + name + '-' + randomUUID().slice(0, 8), false, name === 'standalone')),
  );
  await scan();
  for (const f of [late, standalone]) await checkStock(f);
  const fieldCode = await legacyReference(correction, 'FIELD_WORKER');
  const sameCode = await legacyReference(correction, 'WAREHOUSE_KEEPER');
  assert.notEqual(fieldCode, sameCode);
  assert.equal(await reply(correction, 'FIELD_WORKER', warehouseReply + ' ' + sameCode), false);
  assert.equal(await reply(correction, 'WAREHOUSE_KEEPER', warehouseReply + ' ' + fieldCode), false);
  assert.ok(await reply(correction, 'FIELD_WORKER', fieldReply + ' ' + fieldCode));
  assert.ok(await reply(correction, 'WAREHOUSE_KEEPER', warehouseReply + ' ' + sameCode));
  const replacement = 'Corrijo el stock físico, contamos con 7 unidades';
  assert.ok(await reply(correction, 'WAREHOUSE_KEEPER', replacement + ' ' + sameCode));
  assert.ok(await reply(correction, 'WAREHOUSE_KEEPER', replacement + ' ' + sameCode));
  const accident = 'Hubo un accidente en el piso 4, necesitamos ayuda urgente';
  assert.ok(await reply(safety, 'FIELD_WORKER', accident));
  assert.ok(await reply(safety, 'WAREHOUSE_KEEPER', warehouseReply));
  const order = await standalone.state();
  assert.deepEqual(order.constraintIds, []);
  await api(standalone.admin, 'automations/supply/' + order.id + '/action',
    { action: 'VERIFY_RECEIPT', reason: 'Intento antes de recepción' }, 409);
  await standalone.receive(standalone.delivery(missing, 'ORDEN-SIN-PLAN'));
  await scan();
  assert.equal((await late.state()).stage, 'CONTACT_SUPPLIER');
  for (const [f, status, text] of [[correction, 'CORRECTION', replacement], [safety, 'SAFETY', accident]]) {
    const item = await f.state();
    assert.equal(item.stage, 'REVIEW');
    const rows = await db.supplyStep.findMany({ where: { caseId: item.id, status } });
    assert.deepEqual(rows.map(row => row.evidence), [text]);
  }
  const hazard = await api(safety.admin, 'events/hse', {
    projectId: safety.scope.projectId, front: scenario.front, description: accident,
    assigneeId: (await safety.member('SITE_CHIEF')).user.id, requestId: randomUUID(), constraintId: safety.alert.constraintId,
  });
  assert.ok(hazard.id);
  await api(safety.admin, 'automations/supply/' + (await safety.state()).id + '/action',
    { action: 'RESUME', reason: 'Intento con accidente pendiente' }, 409);

  const night = new Date(+workTime(day(clock)) + 9 * 3600000);
  await scan(+night - +clock);
  assert.equal((await late.state()).stage, 'CONTACT_SUPPLIER');
  await late.receive(late.delivery(firstQty, 'GUIA-NOCHE'));
  await scan();
  const changed = await late.state();
  assert.equal(changed.stage, 'REVIEW');
  assert.equal(changed.remaining, outstanding);
  assert.equal(late.sent('SITE_CHIEF').length, 0);
  await scan(+workTime(day(clock, 1)) - +clock);
  await scan();
  assert.equal(late.sent('SITE_CHIEF').length, 1, 'Defer notification until the shift opens');
  await signReceipt(standalone, standalone.admin);
  for (const f of [correction, safety, late]) {
    assert.equal(f.dialed().length, 0);
    assert.equal((await f.state()).stage, 'REVIEW');
  }
  console.log('PASS supply · receipt signatures, corrected answer, accident, overnight balance change');
}

// Exercise the same one-use reservation as VoiceService in a separate QA tenant.
// The synthetic environment exists only in this test process. No Twilio client is constructed.
async function trialGate(informational = false) {
  const { VoiceService } = require('./api/dist/voice/voice.service');
  const key = randomUUID();
  const fake = {
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32), TWILIO_API_KEY_SID: 'SK' + '2'.repeat(32),
    TWILIO_API_KEY_SECRET: 'fixture-only', TWILIO_PHONE_NUMBER: '+12025550110',
    VOICE_ALLOWED_DESTINATION: phone.SUPPLIER, VOICE_TRIAL_KEY: key,
  };
  const requests = [];
  function voice(client) {
    const service = new VoiceService(client);
    service.getTwilioClient = () => ({ calls: { create: async request => {
      requests.push(request);
      return { sid: 'qa-call-' + randomUUID(), status: 'queued' };
    } } });
    return service;
  }
  const f = await setup('qa-trial-' + randomUUID().slice(0, 8));
  const { user } = f.admin;
  const ctx = { ...user, userId: user.id, tenantId: user.tenant.id, tenantSlug: user.tenant.slug,
    tenantName: user.tenant.name, rolesVersion: 1 };
  await api(f.admin, f.site + '/working-hours',
    { timezone: 'UTC', start: '00:00', end: '23:59' }, 200, 'PATCH');
  Object.assign(fake, {
    SUPPLY_PILOT: 'true', SUPPLY_RULE_ID: f.rule.id, SUPPLY_PROJECT_ID: f.scope.projectId, SUPPLY_CONSTRAINT_ID: f.alert.constraintId,
    SUPPLY_PILOT_EXPIRES_AT: new Date(Date.now() + 600_000).toISOString(),
    SUPPLY_WHATSAPP_SENDER: phone.SUPPLIER,
    ...Object.fromEntries(Object.entries(phone).map(([role, number]) => ['SUPPLY_' + role + '_PHONE', number])),
  });
  Object.assign(process.env, fake);
  try {
    workers = [worker(db, voice(db)), worker(replica, voice(replica))];
    const rule = require('./api/dist/automations/supply-source').definition(f.rule);
    await assert.rejects(workers[0].arm(ctx, { ...rule, id: 'other' }), {status: 403});
    await assert.rejects(workers[0].arm(ctx, { ...rule, projectId: 'other' }), {status: 403});
    process.env.SUPPLY_FIELD_WORKER_PHONE = phone.SITE_CHIEF;
    await assert.rejects(workers[0].arm(ctx, rule), {status: 409});
    process.env.SUPPLY_FIELD_WORKER_PHONE = phone.FIELD_WORKER;
    process.env.SUPPLY_WHATSAPP_SENDER = phone.SITE_CHIEF;
    await assert.rejects(workers[0].arm(ctx, rule), {status: 403});
    process.env.SUPPLY_WHATSAPP_SENDER = fake.SUPPLY_WHATSAPP_SENDER;
    const armedModes = await workers[0].arm(ctx, rule);
    assert.equal(armedModes.pilot, true);
    assert.equal(armedModes.trial, true);
    await f.setRule({ armedModes });
    await scan();
    if (informational) {
      assert.ok(await reply(f, 'FIELD_WORKER', 'No necesitamos más material'));
      assert.ok(await reply(f, 'WAREHOUSE_KEEPER', 'Una pieza se rompió'));
      await scan();
      await scan();
      const review = await f.state();
      assert.equal(review.stage, 'REVIEW');
      assert.equal(review.missionId, null);
      assert.equal(f.sent('SITE_CHIEF').length, 1);
      const authorize = (user, auth, data) => workers[0].requestAvailability(user, review.id, auth, data);
      await assert.rejects(authorize({ ...ctx, tenantRole: 'MEMBER' }, key, {}), { status: 403 });
      await assert.rejects(authorize(ctx, key, { quantity: 100 }), { status: 400 });
      await assert.rejects(authorize(ctx, randomUUID(), {}), { status: 403 });
      await authorize(ctx, key, {});
      await assert.rejects(authorize(ctx, key, {}), { status: 409 });
    } else await checkStock(f);
    await scan();
    await scan();
    await scan();
    const { missionId } = await f.state();
    assert.ok(missionId);
    const [pending] = await workers[0].list(ctx, f.scope.projectId);
    assert.equal(pending.trialReady, true);
    assert.ok(pending.trialDestination.endsWith(phone.SUPPLIER.slice(-4)));
    assert.ok(!JSON.stringify(pending).includes(phone.SUPPLIER));
    const trial = (actor, token, body = {}) => workers[0].trial(actor, missionId, token, body);
    await assert.rejects(trial({ ...ctx, tenantRole: 'MEMBER' }, key), { status: 403 });
    await assert.rejects(trial(ctx, key, { to: phone.SITE_CHIEF }), { status: 400 });
    await assert.rejects(trial(ctx, randomUUID()), { status: 403 });
    process.env.VOICE_ALLOWED_DESTINATION = phone.SITE_CHIEF;
    await assert.rejects(trial(ctx, key), { status: 403 });
    process.env.VOICE_ALLOWED_DESTINATION = phone.SUPPLIER;
    assert.equal(requests.length, 0, 'The timer and rejected authorizations cannot dial');
    assert.equal((await trial(ctx, key)).status, 'PENDING');
    const restarted = voice(replica);
    assert.equal((await restarted.getStatus(ctx, key)).canCall, false);
    await assert.rejects(restarted.assertTrial(ctx, key, phone.SUPPLIER), { status: 409 });
    await assert.rejects(worker(replica, restarted).trial(ctx, missionId, key, {}), { status: 409 });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].to, phone.SUPPLIER);
    assert.equal(requests[0].timeLimit, 180);
    assert.ok(!JSON.stringify(requests).includes(key));
    assert.equal(await db.auditLog.count({ where: { tenantId: ctx.tenantId, action: 'VOICE_TRIAL_CLAIMED' } }), 1);
    assert.equal((await onlyCall(f)).trial, true);
    if (informational) {
      const call = await onlyCall(f);
      assert.match(call.objective, /^Consulta informativa de disponibilidad y plazos\./);
      assert.doesNotMatch(call.objective, /faltan|\d+ unidades/i);
      const end = new Date().toISOString();
      await history.save({ ...call, status:'completed', endedAt:end, summary:'Plazo orientativo de dos días.',
        transcript:[{ role:'user', text:'Tenemos stock, en dos días sería posible.', timestamp:end }],
        logs:[...call.logs, {source:'openai',event:'session.closed',timestamp:end}] });
      await scan();
      await scan();
      const after = await f.state();
      assert.equal(after.stage, 'REVIEW');
      assert.equal(after.proposal, null);
      assert.equal(f.sent('SITE_CHIEF').length, 1);
      assert.equal(await db.actionItem.count({where:f.scope}),0);
      console.log('PASS supply · informational call after a discrepancy, no order, balance change or duplicate notice');
    }
    console.log('PASS supply · one authorized fixture call, refused wrong role, key, target and replay');
  } finally {
    for (const field of Object.keys(fake)) delete process.env[field];
    workers = [worker(db), worker(replica)];
    await f.setRule({ enabled: false, nextScanAt: null });
  }
}

let waitingForRestart = false;
try {
  if (phase !== 'resume') await start();
  if (phase === 'start') waitingForRestart = true;
  else {
    await resume();
    if (!privateRun) {
      await trialGate();
      await trialGate(true);
      await crewDialogue();
      await alternateOutcomes();
      await changedRepliesAndBalance();
    } else {
      assert.equal(calls.length, 1);
      assert.equal(messages.length, 7);
      console.log('PASS private QA · four role matches, seven simulated messages and one simulated call');
    }
  }
  console.log('Continuous supply', phase, Date.now() - started, 'ms');
} catch (error) {
  if (!privateRun) throw error;
  // Assertions and provider exceptions can contain full contact data.
  console.error('Private QA failed. Discard this isolated stack and repeat with synthetic fixtures for diagnostics.');
  process.exitCode = 1;
} finally {
  try {
    if (!waitingForRestart) {
      for (const f of fixtures.values()) await f.setRule({ enabled: false, nextScanAt: null });
    }
  } finally {
    await Promise.all([db.$disconnect(), replica.$disconnect()]);
  }
}
