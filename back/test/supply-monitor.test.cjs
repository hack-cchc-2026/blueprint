const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ProjectRoles } = require('@destraba/shared');
const { ContactsService } = require('../api/dist/contacts/contacts.service');
const { AutomationsService } = require('../api/dist/automations/automations.service');
const monitor = () => require('../api/dist/automations/supply-policy');
test('field and store roles stay separate, explicit supplier cannot override an unrelated order', async () => {
  assert(ProjectRoles.includes('FIELD_WORKER'));
  const base = { id: 'id', projectId: 'a', contactType: 'SUPPLIER', company: 'Otro', phone: '+56900000000' };
  const contacts = new ContactsService({ externalContact: { findMany: async () => [base] } });
  assert.equal(
    await contacts.resolveBestExternalContact({
      tenantId: 't',
      projectId: 'a',
      contactId: 'id',
      supplierName: 'Sanitarios',
    }),
    null,
  );
  const svc = new AutomationsService({ userProjectRole: { findMany: async () => [{}, {}] } });
  assert.equal(
    await svc.resolveActionRecipient(
      't',
      { projectId: 'a' },
      { type: 'NOTIFY_INTERNAL_ROLE', params: { projectRole: 'SITE_CHIEF' } },
    ),
    null,
  );
});
test('stock, field and supplier evidence cannot be inferred from ambiguity', () => {
  const { stockReply, fieldReply, uniquePhones } = monitor();
  assert.equal(stockReply('Confirmo stock físico de 5 unidades #DA1234567', 5, 'unidad'), 'confirmed');
  for (const text of [
    'No confirmo stock de 5',
    'Sí tengo 55',
    '5 o 6',
    'Tengo 5 kg',
    'Stock de 5 unidades, pendiente una guía',
  ]) {
    assert.notEqual(stockReply(text, 5, 'unidad'), 'confirmed', text);
  }
  assert.equal(fieldReply('Faltan sanitarios en B', 'sanitarios', ['B']), true);
  assert.equal(fieldReply('Faltan sanitarios en B2', 'sanitarios', ['B']), false);
  assert.equal(uniquePhones(['+56900000000', '900000000']), false);
});
test('working SLA excludes a holiday and closure hours', () => {
  const { businessDeadline } = monitor();
  const due = businessDeadline(
    new Date('2026-12-18T17:55Z'),
    {
      timezone: 'UTC',
      start: '08:00',
      end: '18:00',
      days: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      holidays: ['2026-12-21'],
    },
    15,
  );
  assert.equal(due.toISOString(), '2026-12-22T08:10:00.000Z');
});

test('a field correction, an ambiguous quantity or a negative answer cannot trigger the call', () => {
  const { assessField } = monitor();
  const check = (text) => assessField(text, 'Cemento', ['F-2'], 12, 'kg');
  assert.equal(check('Faltan 12 kg de cemento en F-2, piso 4'), 'confirmed');
  assert.equal(check('Necesitamos 12 kilos de cemento para F-2'), 'confirmed');
  assert.equal(check('Faltan 8 kg de cemento en F-2'), 'changed');
  assert.equal(check('Necesitamos 12 unidades de cemento en F-2'), 'changed');
  assert.equal(check('Ya no necesitamos 12 kg de cemento en F-2'), 'changed');
  assert.equal(check('¿Necesitamos 12 kg de cemento en F-2?'), 'clarify');
  assert.equal(check('Faltan 12 kg de cemento en F-22'), 'clarify');
  assert.equal(check('Faltan 12 o 13 kg de cemento en F-2'), 'clarify');
  assert.equal(check('Falta cemento en F-2'), 'clarify');
});
test('a simulated warehouse response can never authorize an outbound live call', () => {
  const { checkedModes } = monitor();
  assert.throws(() => checkedModes({ CALL: 'real', WHATSAPP: 'sim' }));
  assert.throws(() => checkedModes({ CALL: 'sim', WHATSAPP: 'real' }));
  assert.equal(checkedModes({ CALL: 'sim', WHATSAPP: 'sim' }).CALL, 'sim');
});

test('direct replies with an unambiguous reservation find their project on a shared worker', async () => {
  const { WhatsappService } = require('../api/dist/whatsapp/whatsapp.service');
  const captured = [];
  const api = new WhatsappService({
    tenant: { findUnique: async () => ({ id: 't', status: 'ACTIVE' }) },
    user: { findFirst: async () => null },
    supplyStep: {
      findFirst: async ({ where }) => {
        assert.equal(where.tenantId, 't');
        assert.equal(where.reference, '#D11111111');
        return { projectId: 'p', destination: '+56900000001' };
      },
    },
    siteEvent: { upsert: async ({ create }) => create },
  });
  api.automationsService = {
    handleInboundWhatsappReply: async (x) => {
      captured.push(x.projectId);
      return true;
    },
  };
  const input = {
    body: 'Stock de 5 #D11111111',
    from: '56900000001@c.us',
    isGroup: false,
    externalId: 'in',
    timestampIso: new Date().toISOString(),
  };
  await api.handleInbound({ ...input, from: '56900000002@c.us' });
  await api.handleInbound({ ...input, body: input.body + ' #D22222222' });
  await api.handleInbound(input);
  assert.deepEqual(captured, ['p']);
});
test('the logistics agent keeps all upcoming deadlines for an order shared by several work fronts', () => {
  const { deliveryAgent } = require('../api/dist/automations/supply-agents');
  const tasks = ['2026-12-17', '2026-12-18', '2026-12-20'].map((promisedDate) => ({
    status: 'PENDING',
    commitment: 'OK',
    promisedDate,
    dueDate: '2026-12-14',
  }));
  const c = { title: 'OC-52', remaining: 8, unit: 'kg', stage: 'TRACK_RECEIPT' };
  const pending = deliveryAgent(c, tasks, null, '2026-12-19', ['OVERDUE_2026-12-17']);
  assert.equal(pending.stage, 'OVERDUE_2026-12-18');
  assert.match(pending.detail, /8 kg/);
  assert.equal(deliveryAgent(c, tasks, null, '2026-12-16', []).kind, 'wait');
  assert.equal(deliveryAgent({ ...c, remaining: 0 }, tasks, null, '2026-12-19', []).kind, 'wait');
});
test('a proposal cannot authorize itself and a task without commitment has its own deadline', () => {
  const { deliveryAgent } = require('../api/dist/automations/supply-agents');
  const task = { status: 'PENDING', commitment: null, promisedDate: null, dueDate: '2026-12-17' };
  const c = {
    title: 'OC-52',
    remaining: 8,
    unit: 'kg',
    stage: 'VALIDATE_COMMITMENT',
    proposal: { promisedDate: '2026-12-16' },
  };
  assert.equal(deliveryAgent(c, [], null, '2026-12-19', []).kind, 'wait');
  assert.equal(deliveryAgent(c, [task], null, '2026-12-19', []).stage, 'TASK_DUE_2026-12-17');
  assert.equal(deliveryAgent(c, [{ ...task, status: 'VERIFIED' }], null, '2026-12-19', []).kind, 'wait');
});
