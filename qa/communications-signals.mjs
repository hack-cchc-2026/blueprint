// Run on a fresh isolated QA stack via compose exec -T api node --input-type=module < qa/communications-signals.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(process.env.OPENAI_BASE_URL, 'http://model:3900/v1');
assert.equal(process.env.TWILIO_AUTH_TOKEN, 'qa-fixture-only');
assert.ok(!process.env.TWILIO_ACCOUNT_SID);
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { getWaConfig, WA_QUEUES } = require('@destraba/shared');
const { Queue, QueueEvents } = require('bullmq');
const db = new PrismaClient();
const { prefix, redisUrl } = getWaConfig();
const opts = { prefix, connection: { url: redisUrl } };
const queue = new Queue(WA_QUEUES.INBOUND, opts);
const events = new QueueEvents(WA_QUEUES.INBOUND, opts);
const password = 'Destraba2026!';
const tag = randomUUID().slice(0, 8);
const projectCode = 'QA-' + tag.toUpperCase();
let token;
async function request(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch('http://web/api/v1/' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  assert.ok(response.ok, path + ' returned ' + response.status + ' ' + json.message);
  return json;
}
async function inbound(body, options) {
  const job = await queue.add('qa-inbound', {
    externalId: randomUUID(), projectCode, from: '56900000000@c.us', isGroup: false,
    chatName: 'QA Field', body, timestampIso: new Date().toISOString(), ...options,
  });
  await job.waitUntilFinished(events, 15000);
}
const mode = mode => Promise.all(['voice','whatsapp'].map(name => request(name + '/mode', { mode })));
let restoreMode = false;
try {
  await events.waitUntilReady();
  const login = await request('auth/login', { email: 'admin@andes.cl', password });
  token = login.accessToken;
  const tenantId = login.user.tenant.id;
  const { id: projectId } = await request('projects', { code: projectCode, name: 'QA seguridad' });
  const lead = { email: 'lead-' + tag + '@example.test', password };
  await request('users', { ...lead, fullName: 'QA Admin', projectAssignments: [{ projectId, role: 'SITE_ADMIN' }] });
  token = (await request('auth/login', lead)).accessToken;
  await request('planning/projects/' + projectId + '/plans', {
    expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate: '2026-12-14', valuationDate: '2026-12-14',
    siteFixedDailyClp: '1200000', ufRate: null, tasks: [
      { wbs: 'G-01', name: 'Losa', durationDays: 3, predecessors: [] },
      { wbs: 'G-04', name: 'Entrega', durationDays: 3, predecessors: ['G-01'] },
    ],
  });
  token = login.accessToken;
  const scope = { tenantId, projectId };
  const channel = await request('whatsapp/status');
  assert.equal(channel.info?.pushname, 'QA Test');
  assert.equal(channel.readyToSend, true);
  const delivery = await request('whatsapp/send', {
    transportMode: 'real', projectId, to: '+56900000000', message: 'QA ' + tag,
  });
  let receipt;
  for (let i = 0; i < 40; i++) {
    receipt = await request('whatsapp/send/' + delivery.jobId);
    if (receipt.status !== 'PENDING') break;
    await delay(250);
  }
  assert.deepEqual(receipt, { status: 'SENT', delivered: false });
  assert.equal((await request('voice/status')).phoneNumber, null);
  // Ingest test bytes without invoking a model. The web request reads actual protected files.
  const { WhatsappService } = require('./api/dist/whatsapp/whatsapp.service');
  const files = new WhatsappService(db);
  const other = await request('auth/login', { email: 'admin@litoral.cl', password });
  const unassigned = await request('auth/login', { email: 'bodega@andes.cl', password });
  for (const mimetype of ['image/png', 'audio/ogg', 'application/pdf']) {
    const bytes = Buffer.from('QA fixture ' + mimetype);
    const externalId = randomUUID();
    await files.handleInbound({
      externalId, projectCode, from: '56900000000@c.us', isGroup: false, chatName: 'QA Media',
      timestampIso: new Date().toISOString(), media: { mimetype, dataBase64: bytes.toString('base64') },
    });
    const row = (await request('whatsapp/messages')).find(m => m.externalId === externalId);
    assert.ok(row?.extractedJson?.media);
    assert.equal(row.extractedJson.media.storageKey, undefined);
    const media = session => fetch('http://web/api/v1/whatsapp/messages/' + row.id + '/media', {
      headers: session ? { Authorization: 'Bearer ' + session.accessToken } : {},
    });
    assert.equal((await media()).status, 401);
    assert.equal((await media(other)).status, 404);
    assert.equal((await media(unassigned)).status, 404);
    const allowed = await media(login);
    assert.equal(allowed.status, 200);
    assert.deepEqual(Buffer.from(await allowed.arrayBuffer()), bytes);
  }
  console.log('Image, audio and PDF bytes matched with 401 anonymous, 404 foreign and 404 unassigned');
  restoreMode = true;
  await mode('sim');

  const review = { ...scope, title: { startsWith: 'Revisar reporte WhatsApp' } };
  const counts = () => Promise.all([
    db.planningConstraint.count({ where: scope }),
    db.actionItem.count({ where: review }),
    db.auditLog.count({ where: { ...scope, action: 'HSE_PRIORITY_ALERT' } }),
  ]);
  const before = await counts();
  const explicit = 'Partida G-01 detenida, retraso de 3 días. QA ' + tag;
  for (const message of [explicit, 'Emergencia en obra ' + tag]) {
    await request('whatsapp/send', { transportMode: 'sim', projectId, to: '+56900000000', message });
  }
  for (const message of ['Trabajo terminado a tiempo', 'Estamos trabajando según lo previsto.', 'Sin atrasos.']) {
    await inbound(message);
  }
  await inbound(explicit, { projectCode: undefined });
  assert.deepEqual(await counts(), before);
  await inbound('Falta acero, retraso de 2 días.');
  assert.deepEqual(await counts(), [before[0], before[1] + 1, before[2]]);
  const externalId = randomUUID();
  await inbound(explicit, { externalId });
  await inbound(explicit, { externalId });
  assert.deepEqual(await counts(), [before[0] + 1, before[1] + 1, before[2]]);
  const constraint = await db.planningConstraint.findFirstOrThrow({ where: { ...scope, sourceText: explicit } });
  assert.deepEqual([constraint.wbsCode, constraint.slipDays], ['G-01', 3]);
  console.log('Simulated messages, benign text, unassigned and ambiguous reports, G-01 delay and deduplication passed');

  const recipients = [];
  for (let i = 1; i <= 6; i++) {
    const fullName = 'QA ' + tag + ' ' + i;
    const phone = '+5690000000' + i;
    const user = await request('users', {
      email: tag + '-' + i + '@example.test', password, fullName, phone,
      projectAssignments: i <= 5 ? [{ projectId, role: 'FIELD_CHIEF' }] : [],
    });
    await request('users/' + user.id + '/notifications', {
      rules: [{ eventType: 'HSE_CRITICAL', channel: 'CALL', enabled: true }],
    }, 'PATCH');
    recipients.push({ fullName, phone, id: user.id });
  }
  const text = 'Emergencia en obra ' + tag;
  const action = 'NOTIFICATIONS_DISPATCHED_HSE_CRITICAL';
  const previous = await db.auditLog.findMany({ where: { ...scope, action }, select: { id: true } });
  await inbound(text);
  let audit;
  for (let attempt = 0; attempt < 80 && !audit; attempt++) {
    await delay(250);
    audit = await db.auditLog.findFirst({ where: { ...scope, action, id: { notIn: previous.map(r => r.id) } } });
  }
  assert.ok(audit, 'Missing HSE notification audit');
  const calls = (await request('voice/status')).recentCalls.filter(c => c.objective?.includes(text));
  for (const { fullName, phone } of recipients.slice(0, 5)) {
    assert.ok(audit.payloadJson.recipients.some(r => r.user === fullName && r.channel === 'CALL' && r.status === 'ok'));
    assert.equal(calls.filter(c => c.to === phone && c.status === 'completed').length, 1);
  }
  assert.ok(audit.payloadJson.suppressed.some(r => r.userId === recipients[5].id && r.reason === 'unassigned'));
  assert.ok(!calls.some(c => c.to === recipients[5].phone));
  console.log('All five assigned users received a simulated safety call and the unassigned user was suppressed');
} finally {
  if (restoreMode) await mode('real');
  await Promise.all([queue.close(), events.close(), db.$disconnect()]);
}
