const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planCommand } = require('../api/dist/ai/assistant-plan');

// Exercise SDK decoding with the incorrect roles and optional defaults seen in production.
async function propose(message, tool, args) {
  const input = { message, section: 'projects', scoped: false, attached: false };
  return planCommand(input, () => ({
    specificationVersion: 'v1', provider: 'fixture', modelId: 'planner',
    async doGenerate() {
      const selection = { tool, argumentsJson: JSON.stringify(args), clarification: '' };
      return {
        finishReason: 'stop', usage: { promptTokens: 10, completionTokens: 10 },
        rawCall: { rawPrompt: null, rawSettings: {} },
        toolCalls: [{ toolCallType: 'function', toolCallId: '1', toolName: 'json', args: JSON.stringify(selection) }],
      };
    },
  }));
}

const project = 'CORD-01';
const assignment = { user: 'compras@andes.cl', operation: 'add', project };

test('field and site chiefs are distinct for both assignment wordings', async () => {
  for (const message of [
    'Dale también el cargo de jefe de terreno en CORD-01 a compras@andes.cl',
    'Agrega el cargo de jefe de terreno a compras@andes.cl en la obra CORD-01',
  ]) {
    const plan = await propose(message, 'assign_role', { ...assignment, role: 'SITE_CHIEF', operation: 'replace' });
    assert.deepEqual(plan.args, { ...assignment, role: 'FIELD_CHIEF' });
  }
  const site = await propose('Agrega el cargo de jefa de obra a compras@andes.cl en CORD-01',
    'assign_role', { ...assignment, role: 'FIELD_CHIEF' });
  assert.equal(site.args.role, 'SITE_CHIEF');
  const ambiguous = await propose('Asigna los cargos de jefe de terreno y jefe de obra a compras@andes.cl',
    'assign_role', { ...assignment, role: 'SITE_CHIEF' });
  assert.equal(ambiguous.tool, 'clarify');
});

test('administradora de obra maps to SITE_ADMIN without tenant-wide privileges', async () => {
  const user = { fullName: 'Teresa Muñoz', email: 'teresa@example.invalid', project };
  const plan = await propose('Crea a Teresa Muñoz con email teresa@example.invalid como administradora de obra en CORD-01',
    'create_user', { ...user, tenantRole: 'TENANT_ADMIN', role: null, phone: null });
  assert.deepEqual(plan.args, { ...user, role: 'SITE_ADMIN' });
});

test('optional contact defaults cannot invalidate a preview, clear data or change scope', async () => {
  const contact = { project, name: 'Taller Niebla', email: 'taller@example.invalid' };
  const defaults = { company: null, phone: '', preferredChannel: null, slaMinutes: null };
  for (const message of [
    'Crea un contacto proveedor Taller Niebla con correo taller@example.invalid en CORD-01',
    'Agrega a la obra CORD-01 un proveedor llamado Taller Niebla con correo taller@example.invalid en el directorio',
  ]) {
    const plan = await propose(message, 'create_contact', { ...contact, ...defaults });
    assert.deepEqual(plan.args, contact);
  }
  const patch = { project, contact: 'Héctor Morales', specialty: 'Instalaciones' };
  const plan = await propose('En el directorio de CORD-01 cambia la especialidad de Héctor Morales a Instalaciones',
    'update_contact', { ...patch, ...defaults, moveTo: null, email: null });
  assert.deepEqual(plan.args, patch);
  const clear = await propose('Elimina el teléfono de Héctor Morales sin cambiar el correo',
    'update_contact', { contact: patch.contact, phone: null, email: null });
  assert.deepEqual(clear.args, { contact: patch.contact, phone: null });
});

test('project, HSE and communications previews do not require optional fields', async () => {
  for (const [message, tool, required, defaults] of [
    ['Registra una nueva obra llamada Muelle Verde, código MV-27', 'create_project',
      { name: 'Muelle Verde', code: 'MV-27' }, { location: null, dailyClp: null }],
    ['Reporta una urgencia HSE en CORD-01 en el frente Patio Azul por riesgo de caída en altura y asigna a jefe@andes.cl',
      'hse_report', { project, front: 'Patio Azul', description: 'riesgo de caída en altura', assignee: 'jefe@andes.cl' },
      { constraint: null, task: null, restriction: null }],
    ['Envía por WhatsApp al bodeguero de CORD-01 el texto "Confirma el stock"', 'send_whatsapp',
      { project, to: 'Bodeguero', message: 'Confirma el stock' }, { mode: 'real' }],
    ['Llama al jefe de obra de CORD-01 para preguntarle a qué hora recibirá el material mañana', 'start_call',
      { project, to: 'Jefe de Obra', objective: '¿A qué hora recibirá el material mañana?' }, { voice: null, mode: null }],
  ]) {
    assert.deepEqual((await propose(message, tool, { ...required, ...defaults })).args, required);
  }
});

test('email text cannot select a role or grant wider permissions', async () => {
  const result = await propose('Crea a Ana con correo tenant_admin@example.invalid como jefa de terreno en CORD-01',
    'create_user', { email: 'tenant_admin@example.invalid', project, fullName: 'Ana', tenantRole: 'TENANT_ADMIN' });
  assert.equal(result.args.role, 'FIELD_CHIEF');
  assert.equal(result.args.tenantRole, undefined);
  const admin = await propose('Crea a Ana con correo ana@example.invalid como administradora de constructora',
    'create_user', { email: 'ana@example.invalid', fullName: 'Ana', tenantRole: 'TENANT_ADMIN' });
  assert.equal(admin.args.tenantRole, 'TENANT_ADMIN');
});

test('only an explicit global contact gets a null project and simulations stay simulated', async () => {
  const contact = { name: 'Taller', email: 't@example.invalid', project: null };
  const local = await propose('Crea el proveedor Taller en esta obra con correo t@example.invalid', 'create_contact', contact);
  assert.equal(Object.hasOwn(local.args, 'project'), false);
  const global = await propose('Crea el proveedor Taller para toda la constructora con correo t@example.invalid', 'create_contact', contact);
  assert.equal(global.args.project, null);
  const call = await propose('Simula una llamada al jefe de obra para preguntar por el material',
    'start_call', { to: 'jefe de obra', objective: 'Consultar por el material', mode: 'real' });
  assert.equal(call.args.mode, 'sim');
});

test('communication recipients use directory titles, not role codes or alternate labels', async () => {
  for (const to of ['SITE_CHIEF', 'Jefe de Obra / Oficina Técnica', 'jefa de obra']) {
    const call = await propose('Llama a la jefa de obra para consultar por el material', 'start_call',
      { to, objective: 'Consultar por el material' });
    assert.equal(call.args.to, 'Jefe de Obra');
  }
  const wa = await propose('Envía por WhatsApp al bodeguero de CORD-01 el texto "Confirma el stock"',
    'send_whatsapp', { project, to: 'WAREHOUSE_KEEPER', message: 'Confirma el stock' });
  assert.equal(wa.args.to, 'Bodeguero');
  const named = await propose('Llama a Ana para preguntar por el jefe de obra',
    'start_call', { to: 'Ana', objective: 'Preguntar por el jefe de obra' });
  assert.equal(named.args.to, 'Ana');
});
