import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'vite';

const output = await build({
  logLevel: 'silent',
  build: { ssr: 'src/assistant/operations.ts', write: false },
  ssr: { noExternal: ['zod'] },
});
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null } });
const { operationsTools } = await import('data:text/javascript,' + encodeURIComponent(output.output[0].code));
const tools = new Map(operationsTools.map(tool => [tool.name, tool]));
const item = { id: 'cement', name: 'Cemento', sku: 'CEM-01', unit: 'kg' };
const work = {
  id: 'work', code: 'COR-01', name: 'Cordillera', siteFixedDailyClp: 42000,
  updatedAt: '2026-09-01T04:00:30Z', workingHoursJson: { days: ['TUE','THU'] },
  buildings: [{ id: 'east', name: 'Pabellón Este', code: 'ED-1', floors: 10, updatedAt: '2026-09-01T04:21:30Z' }],
  stocks: [{ resource: item, availableQty: 5, reservedQty: 0 }], resources: [item], erpName: 'ERP',
  purchaseOrders: [{ id: 'order', poNumber: 'OC-1', supplierName: 'Proveedor', resource: item, remainingQty: 3 }],
  warehouse: { read: true, receive: true, request: true, fulfill: true, catalog: true },
};
const target = {
  id: 'user', fullName: 'María Vega', email: 'maria@example.com', isActive: true, tenantRole: 'MEMBER', rolesVersion: 8,
  projectRoles: [{ projectId: 'work', role: 'SITE_CHIEF' }, { projectId: 'other', role: 'AUDITOR_ITO' }],
};
function context(tenantRole = 'TENANT_ADMIN', p = work) {
  return {
    user: { id: 'me', tenantRole }, projects: [p], users: [target], signal: new AbortController().signal,
    project(ref) {
      if (ref && ![p.id, p.name, p.code].includes(ref)) throw new Error('Obra no disponible.');
      return p;
    },
  };
}
function transport(t, answer = () => ({})) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { method = 'GET', body } = options;
    calls.push({ url, method, body: typeof body === 'string' ? JSON.parse(body) : body });
    return Response.json(answer(url));
  });
  return calls;
}
function local(message) {
  const text = message.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const matched = operationsTools.flatMap(tool => {
    const args = tool.match?.(message, text);
    return args ? [{ name: tool.name, args }] : [];
  });
  assert.equal(matched.length, 1, message);
  return matched[0];
}
const prepare = (name, args, ctx = context()) => tools.get(name).prepare(ctx, args);
function command(message, ctx) {
  const { name, args } = local(message);
  return prepare(name, args, ctx);
}

test('assistant examples work offline and project or team lists never capture edit requests', async () => {
  const example = local('Crea una obra con código OB-08 y nombre Torre Sur');
  assert.equal(example.name, 'create_project');
  assert.equal(example.args.code, 'OB-08');
  assert.equal(example.args.name, 'Torre Sur');
  assert.equal(local('Consulta el stock del ERP').name, 'inspect_erp');
  assert.equal(local('¿Qué obras tengo?').name, 'list_projects');
  for (const message of ['Crea una obra con código OB-08 y nombre Torre Sur', 'Asigna el cargo de jefe', 'Equipo y cambia el teléfono de Ana']) {
    for (const operation of ['list_projects', 'list_users']) assert.equal(tools.get(operation).match(message), undefined);
  }
  const report = await command('Stock de cemento en COR-01');
  assert.match(report.text, /disponibles 5 kg/);
  assert.equal(report.execute, undefined);
});

test('local project commands preserve names, formatted CLP, unchanged values and revisions', async t => {
  const calls = transport(t, () => work);
  const create = await command('Crea una obra Los Ángeles con código ANG-01 y costo diario de $1.500.000');
  const rename = await command('Renombra la obra COR-01 a Cordillera Norte');
  const hours = await command('Cambia el horario de lunes a sábado de 7:00 a 17:00');
  const building = await command('Agrega el edificio Torre A de 8 pisos código ED-A en la obra COR-01');
  const edit = await command('Cambia el edificio ED-1 a 12 pisos en COR-01');
  const remove = await command('Elimina el edificio ED-1 de COR-01');
  assert.equal(calls.length, 0);
  assert.match(create.text, /Los Ángeles/);
  assert.match(remove.text, /No se puede deshacer/);
  for (const draft of [create, rename, hours, building, edit, remove]) await draft.execute();
  assert.deepEqual(calls[0].body, { name: 'Los Ángeles', code: 'ANG-01', siteFixedDailyClp: 1500000 });
  assert.deepEqual(calls[1].body, { expectedUpdatedAt: work.updatedAt, name: 'Cordillera Norte', siteFixedDailyClp: 42000 });
  assert.deepEqual(calls[2].body, { expectedUpdatedAt: work.updatedAt, start: '07:00', end: '17:00', days: ['MON','TUE','WED','THU','FRI','SAT'] });
  assert.deepEqual(calls[3].body, { name: 'Torre A', code: 'ED-A', floors: 8 });
  assert.deepEqual(calls[4].body, { name: 'Pabellón Este', code: 'ED-1', floors: 12, expectedUpdatedAt: work.buildings[0].updatedAt });
  assert.equal(calls[5].method, 'DELETE');
  assert.ok(calls[5].url.endsWith('/buildings/east?expectedUpdatedAt=' + encodeURIComponent(work.buildings[0].updatedAt)));
});

test('authorization and scoped target validation happen before previews or requests', async t => {
  const calls = transport(t);
  const member = context('MEMBER', { ...work, warehouse: { read: true, request: true } });
  for (const prompt of [
    'Crea obra ANG-01 Los Ángeles', 'Elimina el edificio ED-1 de COR-01', 'Recibe 2 kg de Cemento',
    'Entrega 3 kg para la solicitud FOL-22', 'Solicita despacho de la OC-1 por WhatsApp', 'Consulta el ERP',
    'Activa avisos de seguridad por WhatsApp para María Vega', 'Asigna a María Vega el rol de Bodeguero en COR-01',
  ]) await assert.rejects(command(prompt, member), /permiso/);
  await assert.rejects(command('Solicita a bodega 3 kg de Cemento para Torre A en PRIV-02', member), /disponible/);
  const manager = context('OPERATIONS_MANAGER');
  await assert.rejects(prepare('create_user', { fullName: 'Nuevo usuario', email: 'new@example.com', role: 'SITE_ADMIN' }, manager), /permiso/);
  await assert.rejects(prepare('update_user', { user: target.email, tenantRole: 'TENANT_ADMIN' }, manager), /permiso/);
  await assert.rejects(prepare('create_user', { fullName: 'Nuevo usuario', email: 'new@example.com', password: 'bad' }), /revises/);
  const ambiguous = { ...context(), users: [target, { ...target, id: 'duplicate', email: 'other@example.com' }] };
  await assert.rejects(prepare('update_user', { user: target.fullName, phone: '+56911111111' }, ambiguous), /detalle/);
  assert.equal(calls.length, 0);
});

test('warehouse requests use project permissions, catalog units, idempotency keys, and request versions', async t => {
  const calls = transport(t, url => url.includes('?includeCompleted') ? [{
    id: 'r1', resourceId: item.id, front: 'Torre A', remainingQty: 3, folio: 'F-1', unit: 'kg', version: 5,
  }] : { folio: 'F-2' });
  const keeper = context('MEMBER', { ...work, warehouse: { read: true, receive: true, fulfill: true } });
  await assert.rejects(command('Agrega material Cemento SKU CEM-2 con 2 kg', keeper), /permiso/);
  await assert.rejects(command('Recibe 2 m3 de cemento', keeper), /unidad/);
  const receipt = await command('Recibe 1,5 kg de cemento en COR-01', keeper);
  const request = await command('Solicita a bodega 3 kg de cemento para Torre A en COR-01');
  const issue = await command('Entrega 2 kg para la solicitud F-1 en COR-01', keeper);
  assert.deepEqual(calls.map(c => c.method), ['GET']);
  for (const draft of [receipt, request, issue]) await draft.execute();
  assert.equal(calls[1].body.quantity, 1.5);
  assert.deepEqual(calls[1].body.material, { kind: 'existing', resourceId: 'cement' });
  assert.equal(calls[2].body.front, 'Torre A');
  assert.equal(calls[3].body.version, 5);
  assert.ok(calls[3].url.endsWith('/internal-dispatches/r1'));
  const keys = calls.slice(1).map(c => c.body.idempotencyKey);
  assert.ok(keys.every(k => typeof k === 'string' && k.length === 36));
  assert.equal(new Set(keys).size, 3);
});

test('interrupted warehouse writes warn against duplicates and never retry automatically', async t => {
  const calls = transport(t, () => { throw new TypeError('Network unavailable'); });
  const draft = await command('Recibe 5 kg de cemento en COR-01');
  await assert.rejects(draft.execute(), /Revisa la bodega/);
  assert.equal(calls.length, 1);
});

test('supplier dispatch binds the exact reviewed WhatsApp destination, transport and balance', async t => {
  const recipient = { contactId: 'id', name: 'Mario', phone: '56912345678', message: 'Solicitud OC-1', previewVersion: 'version', transportMode: 'real' };
  const calls = transport(t, url => url.endsWith('preview') ? { recipient } : { status: 'PENDING' });
  await assert.rejects(command('Simula despacho de la OC-1 por WhatsApp'), /simulación/);
  const draft = await command('Solicita despacho de la OC-1 por WhatsApp');
  for (const value of [recipient.name, recipient.phone, recipient.message, 'WhatsApp real']) assert.ok(draft.text.includes(value));
  assert.ok(calls.every(c => c.method === 'GET'));
  const result = await draft.execute();
  assert.match(result.text, /en cola/);
  assert.equal(calls.at(-1).body.expectedRemainingQty, 3);
  const { name, ...whatsapp } = recipient;
  assert.deepEqual(calls.at(-1).body.whatsapp, whatsapp);
  const internal = await command('Solicita despacho de la OC-1');
  assert.match(internal.text, /Solo registro interno/);
  await internal.execute();
  assert.deepEqual(calls.at(-1).body, { expectedRemainingQty: 3 });
});

test('user credentials are requested privately and assignment changes preserve other projects', async t => {
  const calls = transport(t);
  const draft = await command('Crea usuario Ana Cano con correo ana@example.com como Bodeguero en COR-01');
  assert.equal(draft.passwordRequired, true);
  await assert.rejects(draft.execute(), /Contraseña|contraseña/);
  const role = await command('Asigna a María Vega el rol de Bodeguero en COR-01');
  const notification = await command('Activa avisos de seguridad por WhatsApp para María Vega');
  assert.equal(calls.length, 0);
  await draft.execute('private-value');
  assert.equal(calls[0].body.password, 'private-value');
  assert.equal(calls[0].body.tenantRole, 'MEMBER');
  await role.execute();
  assert.deepEqual(calls[1].body, { expectedRolesVersion: 8, projectAssignments: [...target.projectRoles, { projectId: work.id, role: 'WAREHOUSE_KEEPER' }] });
  await notification.execute();
  assert.deepEqual(calls[2].body.rules, [{ eventType: 'HSE_CRITICAL', channel: 'WHATSAPP', enabled: true }]);
});

test('ERP preview accepts an attached CSV, preserves the source and reports unmatched items', async t => {
  const calls = transport(t, () => ({
    source: 'ERP conectado', queriedAt: '2026-12-18T10:00:00Z', items: [], orders: [],
    shortages: [], unmatched: [{ wbsCode: 'A.01', materialName: 'Grava' }],
  }));
  await assert.rejects(command('Compara el plan semanal con el ERP'), /Adjunta/);
  const file = new File(['csv'], 'plan.csv');
  const response = await command('Compara el plan semanal con el ERP', { ...context(), file });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.get('file').name, file.name);
  assert.match(response.text, /ERP conectado/);
  assert.match(response.text, /Grava sin datos de bodega/);
  assert.equal(response.execute, undefined);
});

test('stock requests accept Spanish forms of the same unit but cannot change the measure or divide pieces',async()=>{
 const prepare=(p,unit,quantity=3)=>tools.get('request_material').prepare(context('TENANT_ADMIN',p),{material:item.sku,front:'Patio',quantity,unit});
 for(const unit of ['kilogramos','Kilos','kg'])assert.match((await prepare(work,unit)).text,/3 kg/);
 await assert.rejects(prepare(work,'toneladas'),/unidad del catálogo/);
 const counted={...work,resources:[{...item,unit:'unidad'}]};
 assert.match((await prepare(counted,'unidades')).text,/3 unidad/);
 await assert.rejects(prepare(counted,'uds',1.5),/cantidad entera/);
});
