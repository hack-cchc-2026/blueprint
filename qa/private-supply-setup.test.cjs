// node --test qa/private-supply-setup.test.cjs (no database, worker or provider)
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { options, pilotRules } = require('./private-supply-setup.cjs');

const mobile = n => '+569' + String(n).padStart(8, '0');
const input = {
  DATABASE_URL: 'postgresql://localhost/supply_pilot',
  AUTO_SEED_DEMO: 'false', WA_TRANSPORT: 'sim', VOICE_TRANSPORT: 'sim', EMAIL_TRANSPORT: 'sim',
  SUPPLY_ADMIN_PASSWORD: randomBytes(24).toString('hex'),
  SUPPLY_FIELD_WORKER_PHONE: mobile(1), SUPPLY_WAREHOUSE_KEEPER_PHONE: mobile(2),
  SUPPLY_SITE_CHIEF_PHONE: mobile(3), SUPPLY_SUPPLIER_PHONE: mobile(4), SUPPLY_WHATSAPP_SENDER: mobile(4),
};
const at = new Date('2026-12-20T02:45:00Z');
test('only a listed project and one of its two supply rules may be selected', () => {
  const projects = [{code:'A',name:'Alerce'},{code:'B',name:'Roble',required:22,stock:0}];
  const cfg = {...input,WA_PROJECT_CODE:'B',SUPPLY_PROJECTS_JSON:JSON.stringify(projects),SUPPLY_RULE:'A2'};
  const result = options(cfg,at);
  assert.deepEqual(result.projects,projects);
  assert.equal(result.selectedRule,'A2');
  assert.deepEqual(pilotRules({}).filter(r => r.data.continuous).map(r => r.code),['A1','A2']);
  for (const patch of [{WA_PROJECT_CODE:'C'},{SUPPLY_RULE:'A3'},
    {SUPPLY_PROJECTS_JSON:JSON.stringify([...projects,projects[0]])},
    {SUPPLY_PROJECTS_JSON:JSON.stringify([{...projects[1],stock:22}])},
    {SUPPLY_PROCUREMENT_PASSWORD:input.SUPPLY_ADMIN_PASSWORD}]) {
    assert.throws(() => options({...cfg,...patch},at));
  }
});

test('defaults to a one-hour Chilean shift, including overnight', () => {
  const cfg = options(input, at);
  assert.deepEqual(cfg.workingHours, {
    timezone: 'America/Santiago', start: '23:45', end: '00:45', days: ['SAT'], holidays: [],
  });
  assert.equal(cfg.shortage, 34);
  assert.equal(cfg.date, '2026-12-23');
  assert.equal(cfg.people.SUPPLIER.phone, input.SUPPLY_WHATSAPP_SENDER);
});

test('custom demand, empty warehouse, and selected hours', () => {
  const result = options({ ...input, SUPPLY_REQUIRED: '15', SUPPLY_STOCK: '0', SUPPLY_MATERIAL: 'Mortero',
    SUPPLY_START: '17:45', SUPPLY_END: '18:30' }, at);
  assert.equal(result.shortage, 15);
  assert.equal(result.material, 'Mortero');
  assert.equal(result.workingHours.end, '18:30');
});

test('rejects ambiguous routing, channel activation, demo and other databases before connecting', () => {
  for (const patch of [
    { SUPPLY_SUPPLIER_PHONE: mobile(3) }, { SUPPLY_SITE_CHIEF_PHONE: mobile(2) },
    { SUPPLY_FIELD_WORKER_PHONE: undefined }, { SUPPLY_WHATSAPP_SENDER: mobile(1) },
    { VOICE_ALLOWED_DESTINATION: mobile(2) }, { SUPPLY_ADMIN_PASSWORD: '' },
    { VOICE_TRANSPORT: 'real' }, { WA_TRANSPORT: 'real' }, { EMAIL_TRANSPORT: undefined },
    { AUTO_SEED_DEMO: 'true' }, { NODE_ENV: 'demo' }, { DATABASE_URL: 'postgresql://localhost/normal' },
    { DATABASE_URL: 'postgresql://localhost/supply_pilot?schema=other' },
    { SUPPLY_STOCK: '42' }, { SUPPLY_START: '13:00' }, { SUPPLY_MATERIAL: 'Test\nnew row' },
  ]) assert.throws(() => options({ ...input, ...patch }, at));
});
