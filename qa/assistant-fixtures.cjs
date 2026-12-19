// Run only inside the disposable API container. Inject one media event and
// one in-progress simulated call to exercise protected download and hangup.
const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { WhatsappService } = require('./api/dist/whatsapp/whatsapp.service');

async function seed() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.QA_DISPOSABLE_ERP, 'true');
  assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
  for (const key of ['EMAIL_TRANSPORT', 'WA_TRANSPORT', 'VOICE_TRANSPORT']) assert.equal(process.env[key], 'sim');
  assert.equal(process.env.VOICE_LOG_PATH, '/tmp/assistant-fixture-calls.json');
  assert.ok(!process.env.TWILIO_ACCOUNT_SID && !process.env.RESEND_API_KEY);
  const db = new PrismaClient();
  try {
    const tenant = await db.tenant.findUniqueOrThrow({ where: { slug: 'andes' } });
    const project = await db.project.findFirstOrThrow({ where: { tenantId: tenant.id, code: 'CORD-01' } });
    writeFileSync(
      process.env.VOICE_LOG_PATH,
      JSON.stringify([
        {
          id: 'call_qa_832',
          tenantId: tenant.id,
          tenantName: tenant.name,
          projectId: project.id,
          projectName: project.name,
          transportMode: 'sim',
          direction: 'outbound',
          voice: 'alloy',
          to: '+56900000000',
          from: 'Simulador',
          status: 'in-progress',
          createdAt: new Date().toISOString(),
          transcript: [],
          logs: [],
        },
      ]),
      { flag: 'wx', mode: 0o600 },
    );
    const externalId = 'sim_in_' + randomUUID();
    await new WhatsappService(db).handleInbound({
      externalId,
      projectCode: project.code,
      from: '56900000000@c.us',
      isGroup: false,
      chatName: 'QA Adjuntos',
      timestampIso: new Date().toISOString(),
      media: {
        mimetype: 'application/pdf',
        filename: 'qa-materiales.pdf',
        dataBase64: Buffer.from('QA protected download').toString('base64'),
      },
    });
    // Real inbound media and simulator messages use separate inboxes.
    const item = await db.siteEvent.findFirstOrThrow({ where: { tenantId: tenant.id, externalId } });
    assert.equal(item.extractedJson.media.filename, 'qa-materiales.pdf');
    await db.siteEvent.update({
      where: { id: item.id },
      data: { extractedJson: { ...item.extractedJson, simulated: true, direction: 'inbound' } },
    });
  } finally {
    await db.$disconnect();
  }
}
seed().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
