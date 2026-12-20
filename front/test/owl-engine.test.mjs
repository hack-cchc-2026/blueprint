import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { bundle, catalog, path } from '../scripts/assistant-catalog.mjs';

const { prepareCommand, resolveProject, localCommand } = await bundle('engine');
const user = { id: 'u', tenant: { id: 'c' }, tenantRole: 'TENANT_ADMIN', projectRoles: [] };
const p = { id: 'p', code: 'C-01', name: 'Obra Azúl', buildings: [], siteFixedDailyClp: 10 };
const q = { id: 'q', code: 'Q-02', name: 'Obra Sur', buildings: [], siteFixedDailyClp: 10 };
const input = (message) => ({
  message,
  user,
  section: 'projects',
  previous: [],
  onAction() {},
  signal: new AbortController().signal,
});
const write = { tool: 'create_project', args: { name: 'Norte', code: 'N-03' } };

function fixture(t, selection = write) {
  const state = { user, changes: [], plans: [], selection };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/ai/plan')) {
      state.plans.push(JSON.parse(init.body));
      return Response.json(state.selection || {}, { status: state.selection ? 200 : 503 });
    }
    if (url.endsWith('/auth/me')) return Response.json(state.user);
    if (url.endsWith('/ai/status')) return Response.json(state.aiStatus);
    if (url.endsWith('/ai/ask')) return Response.json({ answer: JSON.parse(init.body).projectId ?? 'portfolio' });
    if (url.endsWith('/users')) return Response.json([]);
    if (url.endsWith('/events/hse')) return Response.json(state.alerts);
    if (url.endsWith('/automations/catalog')) {
      return Response.json({
        triggers: [
          { type: 'BUDGET_THRESHOLD_EXCEEDED', defaultParams: { minUsagePct: 80 }, tokens: [] },
          { type: 'WEEKLY_PLAN_SHORTAGE', defaultParams: { minShortageQty: 1 }, tokens: [] },
        ],
        actions: [{ type: 'EMIT_LIVE_ALERT', defaultParams: {}, tokens: [] }],
      });
    }
    if (url.endsWith('/projects') && init.method === 'POST') {
      state.changes.push(JSON.parse(init.body));
      return Response.json({ id: 'new', ...state.changes.at(-1) });
    }
    if (url.endsWith('/projects')) return Response.json([p, q]);
    throw new Error(url);
  });
  return state;
}

test('model tool descriptions match the actual validated tools', async () => {
  assert.deepEqual(await catalog(), JSON.parse(readFileSync(path, 'utf8')));
});
test('visible project resolution honors explicit scope, diacritics and ambiguity', () => {
  assert.equal(resolveProject([p, q], q, 'en C-01').id, 'p');
  assert.equal(resolveProject([p, q], undefined, '', 'azul').id, 'p');
  assert.throws(() => resolveProject([p, q], undefined, ''), /más detalle/);
  assert.throws(() => resolveProject([p], p, 'en la obra OTHER-123'), /No encontré/);
  assert.throws(() => resolveProject([p], p, 'Muéstrame el Gantt de Q-02'), /No encontré/);
  assert.equal(resolveProject([p], p, 'Revisa el saldo de OC-412').id, 'p');
  assert.throws(() => resolveProject([p], p, '', 'Q-02'), /No encontré/);
  assert.equal(localCommand('Abre planificación').tool, 'navigate');
  assert.equal(localCommand('Selecciona la obra C-01').tool, 'select_project');
});
test('Destrabito introduces itself locally and retains Markdown and citations in answers', async t => {
  const greeting = await prepareCommand(input('¿Cómo te llamas?'));
  assert.match(greeting.text, /Destrabito/);
  assert.equal(greeting.format, 'markdown');
  const answer = '## Costo diario\n\n- **$100.000** CLP';
  const citations = [{ label: 'Ver obra', path: '/#obra-p' }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ answer, citations }));
  const { byName } = await bundle('catalog');
  const result = await byName.get('ask').prepare(input('¿Cuál es el costo?'), {});
  assert.equal(result.format, 'markdown');
  assert.equal(result.text, answer);
  assert.deepEqual(result.links, citations);
});

test('auditor help describes read-only access', async () => {
  const auditor = { ...user, tenantRole: 'MEMBER', projectRoles: [{ role: 'AUDITOR_ITO', projectId: 'p' }] };
  const result = await prepareCommand({ ...input('¿Qué puedes hacer?'), user: auditor });
  assert.match(result.text, /lectura/);
  assert.equal(result.execute, undefined);
});
test('questions respect explicit projects and comparisons even if the planner omits scope', async (t) => {
  fixture(t, { tool: 'ask', args: {} });
  const ask = (message) => prepareCommand({ ...input(message), projectId: p.id });
  assert.equal((await ask('¿Qué necesita la obra Q-02?')).text, q.id);
  assert.equal((await ask('Compara C-01 y Q-02')).text, 'portfolio');
  assert.equal((await ask('¿Qué necesita esta obra?')).text, p.id);
  await assert.rejects(ask('¿Qué necesita la obra OTHER-123?'), /No encontré/);
});
test('explicit project overrides the selected one for an HSE folio when the AI omits the project', async (t) => {
  const state = fixture(t, { tool: 'hse_acknowledge', args: { folio: 'HSE-001' } });
  state.alerts = [p, q].map(site => ({ id: site.id, projectName: site.name, projectId: site.id, status: 'OPEN', folio: 'HSE-001' }));
  const preview = await prepareCommand({ ...input('Acusa recibo de HSE-001 en la obra Q-02'), projectId: p.id });
  assert.match(preview.text, /Obra Sur/);
  assert.doesNotMatch(preview.text, /Obra Azúl/);
});
test('the planner never receives records, credentials, files or client roles', async (t) => {
  const state = fixture(t);
  const draft = await prepareCommand({
    ...input('Crea una obra con nombre Norte y código N-03'),
    file: new File(['sensitive'], 'secret.csv'),
  });
  assert.deepEqual(Object.keys(state.plans[0]).sort(), ['attached', 'message', 'previous', 'scoped', 'section']);
  assert.doesNotMatch(JSON.stringify(state.plans), /Azúl|TENANT_ADMIN|secret|sensitive/);
  assert.match(draft.text, /Norte/);
  assert.equal(state.changes.length, 0);
  for (const message of [
    'Crea un usuario con clave abcdefg',
    'mi contraseña es abcdefg',
    'llave de ensayo abcdefg',
  ]) {
    await assert.rejects(prepareCommand(input(message)), /sin claves/);
  }
  assert.equal(state.plans.length, 1);
});
test('assistant status uses the signed-in settings and can be checked if the planner is unavailable', async (t) => {
  const state = fixture(t, { tool: 'assistant_status', args: {} });
  state.aiStatus = { configured: true, model: 'configured-model' };
  const status = await prepareCommand(input('¿Está activa la IA y qué modelo usa?'));
  assert.match(status.text, /activo.*configured-model/);
  assert.equal(status.execute, undefined);
  state.selection = null;
  state.aiStatus.configured = false;
  const offline = await prepareCommand(input('Estado del asistente'));
  assert.match(offline.text, /sin configurar/);
  assert.doesNotMatch(offline.text, /configured-model/);
});
test('a confirmation can execute once only, and uses the signed-in API', async (t) => {
  const state = fixture(t);
  const pending = await prepareCommand(input('Nueva obra Norte N-03'));
  const results = await Promise.allSettled([pending.execute(), pending.execute()]);
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  );
  assert.deepEqual(state.changes, [{ name: 'Norte', code: 'N-03', siteFixedDailyClp: 1200000 }]);
});
test('late role revocation, tenant switch or cancellation prevent execution', async (t) => {
  const state = fixture(t);
  for (const replacement of [
    { ...user, tenantRole: 'MEMBER' },
    { ...user, tenant: { id: 'other' } },
    { ...user, projectRoles: [{ projectId: 'p', role: 'SITE_ADMIN' }] },
  ]) {
    state.user = user;
    const pending = await prepareCommand(input('Nueva obra Norte N-03'));
    state.user = replacement;
    await assert.rejects(pending.execute(), /permisos cambiaron/);
  }
  state.user = user;
  const controller = new AbortController();
  const draft = await prepareCommand({ ...input('Nueva obra Norte N-03'), signal: controller.signal });
  controller.abort();
  await assert.rejects(draft.execute(), /abort/i);
  assert.equal(state.changes.length, 0);
});
test('the model cannot select arbitrary methods, invent scope or inject parameters', async (t) => {
  const state = fixture(t, { tool: 'request', args: { path: '/users' } });
  await assert.rejects(prepareCommand(input('Hazlo')), /No reconocí/);
  state.selection = { ...write, args: { ...write.args, tenantId: 'other' } };
  await assert.rejects(prepareCommand(input('Crea una obra')), /revises/);
  state.selection = { tool: 'edit_project', args: { project: 'C-01', name: 'Nueva' } };
  await assert.rejects(prepareCommand(input('Modifica Q-02')), /no coincide/);
  state.user = { ...user, tenantRole: 'MEMBER', projectRoles: [{ role: 'AUDITOR_ITO', projectId: 'p' }] };
  await assert.rejects(prepareCommand({ ...input('Modifica C-01'), user: state.user }), /permiso/);
  assert.equal(state.changes.length, 0);
});
test('when the model is offline common commands still resolve to real data and drafts', async (t) => {
  const state = fixture(t, null);
  const site = await prepareCommand(input('Selecciona la obra C-01'));
  assert.equal(site.selectedProject, 'p');
  const response = await prepareCommand({ ...input('Muestra los edificios'), projectId: site.selectedProject });
  assert.match(response.text, /Azúl/);
  const draft = await prepareCommand(input('Crea una obra Norte con código N-03'));
  assert.match(draft.text, /Norte/);
  assert.equal(state.changes.length, 0);
});

test('corrections merge into a fresh preview of the same operation without forwarding the resolved record', async (t) => {
  const state = fixture(t, {
    tool: 'add_building',
    args: { name: 'Arce', code: 'BR-81', floors: 7, project: 'C-01' },
  });
  const first = await prepareCommand(input('Agrega el edificio Arce de siete pisos código BR-81 en C-01'));
  state.selection = { tool: 'add_building', args: { floors: 11 }, revision: true };
  const command = { ...input('Corrige los pisos a once'), pending: first.draft };
  const revised = await prepareCommand(command);
  assert.match(revised.text, /Arce.*BR-81.*11 pisos/);
  assert.equal(state.plans[1].pendingTool, 'add_building');
  assert.doesNotMatch(JSON.stringify(state.plans[1]), /Arce|BR-81/);
  assert.deepEqual(state.changes, []);
  state.selection = { tool: 'edit_building', args: { floors: 11, building: 'Arce' }, revision: true };
  await assert.rejects(prepareCommand(command), /borrador/i);
  await assert.rejects(prepareCommand(input('Corrige los pisos a once')), /borrador/i);
});

test('a partial threshold correction keeps the trigger type and a new type drops old parameters', async (t) => {
  const tool = 'create_automation';
  const args = {
    name: 'Vigilar presupuesto',
    project: 'C-01',
    trigger: { type: 'BUDGET_THRESHOLD_EXCEEDED', params: { minUsagePct: 91 } },
    actions: [{ type: 'EMIT_LIVE_ALERT' }],
  };
  const state = fixture(t, { tool, args });
  const first = await prepareCommand(input('Crea una alerta por presupuesto en C-01'));
  const revise = async (trigger) => {
    state.selection = { tool, args: { trigger }, revision: true };
    return prepareCommand({ ...input('Corrige el disparador'), pending: first.draft });
  };
  const revised = await revise({ params: { minUsagePct: 94 } });
  assert.deepEqual(revised.draft.args, {
    ...args,
    trigger: { type: 'BUDGET_THRESHOLD_EXCEEDED', params: { minUsagePct: 94 } },
  });
  assert.equal(first.draft.args.trigger.params.minUsagePct, 91);
  const changed = await revise({ type: 'WEEKLY_PLAN_SHORTAGE' });
  assert.deepEqual(changed.draft.args.trigger, { type: 'WEEKLY_PLAN_SHORTAGE' });
  await assert.rejects(revise({ params: { minShortageQty: 2 } }), /Revisa el valor/);
  assert.deepEqual(state.changes, []);
});

test('when a site code is omitted by the planner, never return a different project directory', async (t) => {
  fixture(t, { tool: 'list_contacts', args: {} });
  await assert.rejects(
    prepareCommand({ ...input('Lista contactos de la obra OTHER-12'), projectId: p.id }),
    /No encontré/,
  );
});

test('optional markers belong to the field, including nullable fields and nested partial updates', async () => {
  const descriptions = await catalog();
  assert.match(descriptions.create_contact, /name:string, company\?:string\|null/);
  assert.match(descriptions.update_contact, /name\?:string/);
  assert.match(descriptions.create_automation, /trigger\?:\{type:.*params\?:/);
  for (const description of Object.values(descriptions)) assert.doesNotMatch(description, /\?\?|\w\?(?!:)/);
});
