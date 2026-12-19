// Opt-in, billed checks. From the repo root after building the API:
// node --env-file=.env --test qa/assistant-luna.mjs
// Only the planner contacts OpenAI. All client reads use fixtures, and no draft is executed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AiService } from '../back/api/dist/ai/ai.service.js';
import { bundle } from '../front/scripts/assistant-catalog.mjs';

const service = new AiService();
assert.equal(service.getStatus().model, 'gpt-6-luna');
assert.ok(service.getStatus().configured, 'OPENAI_API_KEY is required');
process.chdir(fileURLToPath(new URL('../front/', import.meta.url)));
const { prepareCommand } = await bundle('engine');

const project = { id: 'p', code: 'CORD-01', name: 'Cordillera', buildings: [] };
const roles = {
  admin: 'SITE_ADMIN', jefe: 'SITE_CHIEF', prevencion: 'HSE_OFFICER',
  auditor: 'AUDITOR_ITO', gerencia: null, compras: 'PROCUREMENT',
};
const users = Object.entries(roles).map(([id, role]) => ({
  id, email: id + '@andes.cl', fullName: 'Persona ' + id, phone: '+56911110001',
  isActive: true, tenant: { id: 'c' },
  tenantRole: id === 'admin' ? 'TENANT_ADMIN' : id === 'gerencia' ? 'OPERATIONS_MANAGER' : 'MEMBER',
  projectRoles: role ? [{ role, projectId: project.id }] : [],
}));
const contacts = [{
  name: 'Héctor Morales', id: 'test', projectId: project.id, email: 'hector@example.invalid',
  company: 'Test', contactType: 'SUPPLIER', preferredChannel: 'EMAIL', slaMinutes: 30,
}];

const cases = [
  ['admin', 'Dale también el cargo de jefe de terreno en CORD-01 a compras@andes.cl',
    'assign_role', { role: 'FIELD_CHIEF', operation: 'add', user: 'compras@andes.cl' }, /Jefe de Terreno/i],
  ['gerencia', 'Agrega el cargo de jefe de terreno a compras@andes.cl en la obra CORD-01',
    'assign_role', { role: 'FIELD_CHIEF', operation: 'add', user: 'compras@andes.cl' }],
  ['gerencia', 'Crea a Teresa Muñoz con email teresa@example.invalid como administradora de obra en CORD-01',
    'create_user', { role: 'SITE_ADMIN', email: 'teresa@example.invalid' }],
  ['admin', 'Agrega a la obra CORD-01 un proveedor llamado Taller Niebla con correo taller@example.invalid en el directorio',
    'create_contact', { name: 'Taller Niebla', email: 'taller@example.invalid' }, /taller@example.invalid/i],
  ['auditor', 'Crea un contacto proveedor Taller Niebla con correo taller@example.invalid en CORD-01',
    'create_contact', { name: 'Taller Niebla', email: 'taller@example.invalid' }],
  ['admin', 'En el directorio de CORD-01 cambia la especialidad de Héctor Morales a Instalaciones',
    'update_contact', { contact: 'Héctor Morales', specialty: 'Instalaciones' }, /Instalaciones/i],
  ['prevencion', 'Reporta una urgencia HSE en CORD-01 en el frente Patio Azul por riesgo de caída en altura y asigna a jefe@andes.cl',
    'hse_report', { assignee: 'jefe@andes.cl', front: 'Patio Azul' }, /Patio Azul[\s\S]*caída[\s\S]*jefe@andes/i],
  ['jefe', 'Registra una nueva obra llamada Muelle Verde, código MV-27',
    'create_project', { name: 'Muelle Verde', code: 'MV-27' }],
  ['jefe', 'Envía por WhatsApp al bodeguero de CORD-01 el texto "Confirma el stock"',
    'send_whatsapp', { message: 'Confirma el stock', mode: undefined }],
  ['admin', 'Llama al jefe de obra de CORD-01 para preguntarle a qué hora recibirá el material mañana',
    'start_call', { mode: undefined }, /hora[\s\S]*mañana/i],
];

for (const [account, message, tool, expected, preview] of cases) {
  test(account + ' · ' + tool, async t => {
    const user = users.find(u => u.id === account);
    const original = globalThis.fetch;
    const reads = { me: user, users, contacts, projects: [project], status: { transportMode: 'sim', canCall: true } };
    let plan, model;
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const { origin, pathname } = new URL(url, 'http://localhost');
      if (origin === 'https://api.openai.com' && pathname === '/v1/chat/completions') {
        const response = await original(url, init);
        model = (await response.clone().json()).model;
        return response;
      }
      if (pathname.endsWith('/ai/plan')) {
        plan = await service.plan(JSON.parse(init.body));
        return Response.json(plan);
      }
      const key = pathname.split('/').at(-1);
      assert.equal(init?.method ?? 'GET', 'GET');
      assert.ok(Object.hasOwn(reads, key), 'Unexpected read ' + pathname);
      return Response.json(reads[key]);
    });
    const command = prepareCommand({
      message, user, section: 'projects', previous: [], onAction() {}, signal: new AbortController().signal,
    });
    if (preview) {
      const outcome = await command;
      assert.equal(typeof outcome.execute, 'function');
      assert.match(outcome.text, preview);
    } else {
      await assert.rejects(command, /no tienes permiso/i);
    }
    assert.equal(model, 'gpt-6-luna');
    assert.equal(plan.tool, tool);
    for (const [key, value] of Object.entries(expected)) assert.equal(plan.args[key], value, key);
    if (tool !== 'create_project') assert.equal(plan.args.project, project.code);
    if (tool === 'create_user') assert.equal(plan.args.tenantRole ?? 'MEMBER', 'MEMBER');
    if (tool === 'send_whatsapp') assert.match(plan.args.to, /bodeguero/i);
    if (tool === 'update_contact') assert.deepEqual(plan.args, { ...expected, project: project.code });
  });
}
