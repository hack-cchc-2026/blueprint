// Local bootstrap. Does not start containers, log in, open a tunnel, or contact any provider.
'use strict';
const { randomBytes } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');
const dir = resolve(__dirname, '../.dev-data/piloto-obra');
const path = name => resolve(dir, name);
const secret = () => randomBytes(32).toString('hex');
function save(name, config) {
  const text = Object.entries(config).map(([key, value]) => key + '=' + value + '\n').join('');
  writeFileSync(path(name), text, { mode: 0o600, flag: 'wx' });
}
const command = process.argv[2];
if (command === 'init') {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (statSync(dir).mode & 0o077) throw new Error('Revisa los permisos del directorio privado.');
  if (existsSync(path('db.env'))) throw new Error('Ya existe una configuración. Conserva la base y sus reservas.');
  const pass = secret();
  save('db.env', { POSTGRES_USER: 'pilot', POSTGRES_DB: 'supply_pilot', POSTGRES_PASSWORD: pass });
  save('private.env', { DATABASE_URL: 'postgresql://pilot:' + pass + '@db:5432/supply_pilot',
    JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret() });
  const roles = ['FIELD_WORKER','WAREHOUSE_KEEPER','SITE_CHIEF','PROCUREMENT','HSE_OFFICER','AUDITOR_ITO'];
  save('setup.env', { SUPPLY_ADMIN_EMAIL: 'admin@piloto.example.test', SUPPLY_ADMIN_PASSWORD: secret(),
    ...Object.fromEntries(roles.map(role => ['SUPPLY_' + role + '_PASSWORD', secret()])),
    SUPPLY_RULE:'A1',
    SUPPLY_PROJECTS_JSON: "'" + JSON.stringify([{code:'OBRA-01',name:'Edificio Alerce'},
      {code:'OBRA-02',name:'Edificio Roble',required:20,stock:5}]) + "'",
  });
  if (!existsSync(path('.env'))) save('.env', { TWILIO_AUTH_TOKEN: '' });
  if (!existsSync(path('contacts.env'))) save('contacts.env', {
    WA_DEFAULT_TENANT_SLUG: 'piloto-obra', WA_CLIENT_ID: 'piloto-obra', WA_PROJECT_CODE: 'OBRA-01',
    SUPPLY_WHATSAPP_SENDER: '', SUPPLY_SUPPLIER_PHONE: '', SUPPLY_FIELD_WORKER_PHONE: '',
    SUPPLY_WAREHOUSE_KEEPER_PHONE: '', SUPPLY_SITE_CHIEF_PHONE: '',
  });
  save('channels.env', { WA_TRANSPORT: 'sim', EMAIL_TRANSPORT: 'sim', VOICE_TRANSPORT: 'sim' });
  save('scope.env', {});
} else if (command === 'scope') {
  const row = JSON.parse(readFileSync(0, 'utf8'));
  const input = parseEnv(readFileSync(path('contacts.env'), 'utf8'));
  const setup = parseEnv(readFileSync(path('setup.env'), 'utf8'));
  const rule = row.rules?.[setup.SUPPLY_RULE || 'A1'];
  if (row.enabled !== false || !row.shortage || row.tenantSlug !== input.WA_DEFAULT_TENANT_SLUG ||
      !rule || rule.id !== row.ruleId || rule.type !== row.trigger ||
      row.projectCode !== input.WA_PROJECT_CODE || ![row.projectId, row.constraintId, row.ruleId]
        .every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id)) ||
      statSync(path('scope.env')).size || existsSync(path('case.json'))) throw new Error('Revisa el alcance del ensayo.');
  writeFileSync(path('case.json'), JSON.stringify(row), { mode: 0o600, flag: 'wx' });
  const until = new Date(Date.now() + 59 * 60000);
  writeFileSync(path('scope.env'), 'SUPPLY_PROJECT_ID=' + row.projectId + '\nSUPPLY_CONSTRAINT_ID=' + row.constraintId +
    '\nSUPPLY_RULE_ID=' + row.ruleId + '\nSUPPLY_PILOT_EXPIRES_AT=' + until.toISOString() + '\n');
  console.log('Obra preparada. Vencimiento UTC ' + until.toISOString());
} else throw new Error('Elige init o scope.');
