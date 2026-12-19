const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');
const { WhatsappController } = require('../api/dist/whatsapp/whatsapp.controller');

process.env.WA_DEFAULT_TENANT_SLUG = 'andes';
const admin = { tenantSlug: 'andes', tenantId: 'a', tenantRole: 'TENANT_ADMIN', userId: 'u', projectRoles: [] };
const other = { ...admin, tenantSlug: 'litoral', tenantId: 'b' };
const member = { ...admin, tenantRole: 'MEMBER' };
const valid = { to: '+56 9 1234-5678', message: ' aviso ', projectId: 'one' };
const connected = { status: 'CONNECTED', sessionId: 'current', info: null, qrDataUrl: null };

function setup(snapshot = connected) {
  const jobs = [];
  const saved = [];
  const service = new WhatsappService({
    project: { findFirst: async ({where}) => where.id === 'one' && where.tenantId === 'a' ? { id: 'one' } : null },
    tenant: { findUnique: async () => ({ id: 'a', status: 'ACTIVE' }) },
    user: {
      findFirst: async ({ where }) => {
        if (!where.tenantId) return { tenantId: 'b', fullName: 'Otro' };
        if (where.tenantId === 'a' && where.isActive && where.phone.in?.includes('+56911110001')) {
          return { tenantId: 'a', fullName: 'Carlos' };
        }
        return null;
      },
    },
    auditLog: { create: async () => {} },
    siteEvent: { upsert: async ({ create }) => saved.push(create) },
  });
  service.redis = {
    get: async () => snapshot && JSON.stringify({ ...snapshot, updatedAt: new Date().toISOString() }),
  };
  service.outboundQueue = { add: async (_name, data) => { jobs.push(data); return { id: '1' }; } };
  return { service, controller: new WhatsappController(service), jobs, saved };
}

test('only the owner administrator can retrieve the pairing QR', async () => {
  const { controller } = setup({ status: 'QR_READY', qrDataUrl: 'data:image/png;base64,AA==', info: null });
  assert.equal((await controller.status(other)).status, 'NOT_CONFIGURED');
  assert.equal((await controller.status(other)).qrDataUrl, null);
  assert.equal((await controller.status(member)).qrDataUrl, null);
  assert.equal((await controller.status(admin)).qrDataUrl, 'data:image/png;base64,AA==');
});

test('sending through a different company or as a member is forbidden', async () => {
  const { service, jobs } = setup();
  for (const user of [other, member]) await assert.rejects(service.sendMessage(user, valid), { status: 403 });
  assert.equal(jobs.length, 0);
});

test('no outbound job without a live session', async () => {
  for (const state of [null, { status: 'QR_READY', qrDataUrl: 'QR', info: null }]) {
    const { service, jobs } = setup(state);
    await assert.rejects(service.sendMessage(admin, valid), { status: 503 });
    assert.equal(jobs.length, 0);
  }
});

test('QR pairing, a disconnected worker and a missing session cannot be mistaken for a working link', async () => {
  const qr = setup({ status: 'QR_READY', qrDataUrl: 'data:image/png;base64,AA==', info: null });
  assert.equal((await qr.service.getStatus(admin)).readyToSend, false);
  assert.equal((await qr.service.getStatus(member)).canLink, false);
  const noSession = setup({ status: 'CONNECTED', qrDataUrl: null, info: null });
  assert.equal((await noSession.service.getStatus(admin)).readyToSend, false);
  assert.equal((await setup().service.getStatus(admin)).readyToSend, true);
  assert.equal((await setup().service.getStatus(member)).readyToSend, false);
});

test('public demo sessions cannot pair the worker or send external messages', async t => {
  const env = process.env.NODE_ENV;
  t.after(() => { if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env; });
  process.env.NODE_ENV = 'demo';
  const { service, jobs } = setup();
  const qr = setup({ status: 'QR_READY', qrDataUrl: 'data:image/png;base64,AA==', info: null });
  assert.equal((await qr.service.getStatus(admin)).qrDataUrl, null);
  assert.equal((await service.getStatus(admin)).readyToSend, false);
  assert.equal(await service.getDispatchTransport(admin), null);
  await assert.rejects(service.sendMessage(admin, valid), { status: 403 });
  assert.equal(jobs.length, 0);
});

test('provider acceptance, device confirmation, pre-send failure and ambiguous disconnect remain distinct', async () => {
  const { service, saved } = setup();
  const job = { name: 'send-wa', data: { tenantId: 'a', requestedByUserId: 'u', projectId:'one' }, getState: async () => 'completed' };
  service.outboundQueue.getJob = async () => job;
  const status = () => service.getSendStatus(admin, '1');
  assert.deepEqual(await status(), { status: 'SENT', delivered: false });
  job.returnvalue = { delivered: true };
  assert.deepEqual(await status(), { status: 'SENT', delivered: true });
  await service.recordSentMessage('1');
  assert.equal(saved[0].extractedJson.delivered, true);
  job.getState = async () => 'unknown';
  assert.equal((await status()).status, 'UNKNOWN');
  job.getState = async () => 'failed';
  job.failedReason = 'La sesión de WhatsApp cambió.';
  assert.equal((await status()).status, 'FAILED');
  job.failedReason = 'WhatsApp no confirmó el envío.';
  assert.equal((await status()).status, 'UNKNOWN');
});

test('rejects invalid destinations, blank text and unrelated projects before enqueue', async () => {
  const { service, jobs } = setup();
  for (const change of [
    { to: 'abcdef' }, { to: 'status@broadcast' }, { to: '56912345678@g.us' },
    { to: '+00000000' }, { message: '   ' }, { projectId: 'foreign' }, { projectId: undefined },
  ]) {
    await assert.rejects(service.sendMessage(admin, { ...valid, ...change }), { status: 400 });
  }
  assert.equal(jobs.length, 0);
});

test('binds a normalized send to the session that was ready at enqueue time', async () => {
  const { service, jobs } = setup();
  assert.deepEqual(await service.sendMessage(admin, valid), { queued: true, jobId: '1' });
  assert.equal(jobs[0].to, '56912345678');
  assert.equal(jobs[0].message, 'aviso');
  assert.equal(jobs[0].sessionId, 'current');
});

const incoming = {
  externalId: 'wa-123', from: '56922220001@c.us', chatName: 'Contacto', isGroup: false,
  body: 'hola', timestampIso: '2026-12-01T10:00:00Z',
};

test('a direct message never changes tenant based on another company’s phone', async () => {
  const { service, saved } = setup();
  await service.handleInbound(incoming);
  assert.equal(saved[0].tenantId, 'a');
  assert.equal(saved[0].senderName, 'Contacto');
});

test('a group message is attributed to the participant while retaining the group name', async () => {
  const { service, saved } = setup();
  await service.handleInbound({ ...incoming, from: '123@g.us', chatName: 'Obra', isGroup: true, author: '56911110001@c.us' });
  assert.equal(saved[0].senderRef, '56911110001@c.us');
  assert.equal(saved[0].senderName, 'Carlos');
  assert.equal(saved[0].extractedJson.chatName, 'Obra');
});

test('an unresolved WhatsApp LID is never treated as a phone number', async () => {
  const { service, saved } = setup();
  await service.handleInbound({ ...incoming, from: '56911110001@lid' });
  assert.equal(saved[0].senderName, 'Contacto');
});

test('send result is private to the requesting account and user and hides provider details', async () => {
  const { service } = setup();
  const job = { data: { tenantId: 'a', requestedByUserId: 'u' }, getState: async () => 'failed', failedReason: 'private details' };
  service.outboundQueue.getJob = async () => job;
  assert.deepEqual(await service.getSendStatus(admin, '1'), { status: 'UNKNOWN' });
  await assert.rejects(service.getSendStatus({ ...admin, userId: 'someone' }, '1'), { status: 404 });
  await assert.rejects(service.getSendStatus(other, '1'), { status: 403 });
});

test('a logging failure after enqueue does not invite a duplicate send', async () => {
  const { service, jobs } = setup();
  service.logger.error = () => {};
  service.prisma.auditLog.create = async () => { throw Error('database offline'); };
  assert.equal((await service.sendMessage(admin, valid)).queued, true);
  assert.equal(jobs.length, 1);
});

test('members see only messages from their assigned projects', async () => {
  const { service } = setup();
  service.prisma.siteEvent.findMany = async ({ where }) => where;
  const filter = await service.listMessages({ ...member, projectRoles: [{ projectId: 'one' }] });
  assert.equal(filter.tenantId, 'a');
  assert.deepEqual(filter.projectId, { in: ['one'] });
});

test('an inbound project code is resolved only inside the account owner', async () => {
  const { service, saved } = setup();
  service.prisma.project.findFirst = async ({ where }) =>
    where.tenantId === 'a' && where.code === 'CORD-01' ? { id: 'one' } : null;
  await service.handleInbound({ ...incoming, projectCode: 'CORD-01' });
  assert.equal(saved[0].projectId, 'one');
  await assert.rejects(service.handleInbound({ ...incoming, projectCode: 'unknown' }));
  assert.equal(saved.length, 1);
});

test('stores image, audio and PDF media with AI analysis and serves them with tenant/project isolation', async t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-media-test-'));
  const prevMediaPath = process.env.WA_MEDIA_PATH;
  process.env.WA_MEDIA_PATH = mediaDir;
  t.after(() => {
    if (prevMediaPath === undefined) delete process.env.WA_MEDIA_PATH;
    else process.env.WA_MEDIA_PATH = prevMediaPath;
    fs.rmSync(mediaDir, { recursive: true, force: true });
  });

  const aiCalls = [];
  const aiMock = {
    analyzeMedia: async (input) => {
      aiCalls.push({ kind: input.kind, mimetype: input.mimetype, filename: input.filename, caption: input.caption });
      if (input.kind === 'image') return { status: 'COMPLETED', text: 'Acopio de fierro sin segregación.', model: 'gpt-4o-mini' };
      if (input.kind === 'audio') return { status: 'COMPLETED', text: 'Faltan 15 WC en torre A.', model: 'gpt-4o-mini-transcribe' };
      return { status: 'COMPLETED', text: 'Guía 412 por 20 unidades de WC.', model: 'gpt-4o-mini' };
    },
  };

  const { service, saved } = setup();
  service.aiService = aiMock;
  service.prisma.project.findFirst = async () => ({ id: 'proj-1' });
  const storedEvents = [];
  service.prisma.siteEvent.findUnique = async ({ where }) =>
    storedEvents.find(e => e.externalId === where.tenantId_channel_externalId.externalId) || null;
  service.prisma.siteEvent.upsert = async ({ create }) => {
    const row = { id: `evt-${storedEvents.length + 1}`, ...create };
    storedEvents.push(row);
    saved.push(create);
    return row;
  };
  service.prisma.siteEvent.findMany = async () => storedEvents;
  service.prisma.siteEvent.findFirst = async ({ where }) =>
    storedEvents.find(e =>
      e.id === where.id &&
      e.tenantId === where.tenantId &&
      (!where.projectId || where.projectId.in.includes(e.projectId)),
    ) || null;

  const imgBytes = Buffer.from('fake-jpeg-bytes');
  await service.handleInbound({
    ...incoming,
    projectCode: 'CORD-01',
    externalId: 'wa-img-1',
    body: 'Revisa este acopio',
    media: { kind: 'image', mimetype: 'image/jpeg', filename: 'acopio.jpg', dataBase64: imgBytes.toString('base64'), filesize: imgBytes.length },
  });
  // Duplicate delivery must not re-run AI or duplicate files.
  await service.handleInbound({
    ...incoming,
    projectCode: 'CORD-01',
    externalId: 'wa-img-1',
    body: 'Revisa este acopio',
    media: { kind: 'image', mimetype: 'image/jpeg', filename: 'acopio.jpg', dataBase64: imgBytes.toString('base64'), filesize: imgBytes.length },
  });

  const audioBytes = Buffer.from('fake-ogg-bytes');
  await service.handleInbound({
    ...incoming,
    projectCode: 'CORD-01',
    externalId: 'wa-aud-1',
    body: '',
    media: { kind: 'audio', mimetype: 'audio/ogg', dataBase64: audioBytes.toString('base64'), filesize: audioBytes.length },
  });

  const pdfBytes = Buffer.from('%PDF-1.4 test');
  await service.handleInbound({
    ...incoming,
    projectCode: 'CORD-01',
    externalId: 'wa-pdf-1',
    body: 'Adjunto guía',
    media: { kind: 'document', mimetype: 'application/pdf', filename: 'guia.pdf', dataBase64: pdfBytes.toString('base64'), filesize: pdfBytes.length },
  });

  assert.equal(aiCalls.length, 3);
  assert.equal(saved.length, 3);
  assert.match(saved[0].rawText, /Revisa este acopio/);
  assert.match(saved[0].rawText, /Acopio de fierro sin segregación/);
  assert.match(saved[1].rawText, /Faltan 15 WC en torre A/);
  assert.match(saved[2].rawText, /Guía 412 por 20 unidades de WC/);

  // Public listMessages strips internal storageKey
  const listed = await service.listMessages(admin);
  assert.equal(listed[0].extractedJson.media.storageKey, undefined);
  assert.equal(listed[0].extractedJson.media.aiText, 'Acopio de fierro sin segregación.');

  // Authorized admin and assigned member can download the image
  const file = await service.getMediaFile(admin, 'evt-1');
  assert.equal(file.mimetype, 'image/jpeg');
  assert.deepEqual(file.buffer, imgBytes);
  const memberFile = await service.getMediaFile({ ...member, projectRoles: [{ projectId: 'proj-1' }] }, 'evt-1');
  assert.deepEqual(memberFile.buffer, imgBytes);

  // Other tenant and unassigned member are denied (404)
  await assert.rejects(service.getMediaFile(other, 'evt-1'), { status: 404 });
  await assert.rejects(service.getMediaFile({ ...member, projectRoles: [{ projectId: 'other-proj' }] }, 'evt-1'), { status: 404 });
});
