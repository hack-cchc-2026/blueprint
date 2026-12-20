import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

const bundle = await build({
  logLevel: 'silent',
  build: { ssr: 'src/assistant/communications.ts', write: false },
  ssr: { noExternal: ['zod'] },
});
const { communicationsTools } = await import('data:text/javascript,' + encodeURIComponent(bundle.output[0].code));
const tools = new Map(communicationsTools.map(t => [t.name, t]));
const site = { id: 'p1', name: 'Río Norte' };
const contact = {
  id: 'a', name: 'Ana Castillo', projectId: site.id, phone: '+56998765432',
  company: 'Acero SpA', contactType: 'SUPPLIER', preferredChannel: 'CALL', slaMinutes: 30,
  linkedOpenPos: [], activeMissionsCount: 0,
};
const admin = context('TENANT_ADMIN');
const member = context('MEMBER');
const auditor = context('MEMBER','AUDITOR_ITO');
function context(tenantRole, role='SITE_ADMIN') {
  return {
    signal: new AbortController().signal,
    user: { id: 'u', tenantRole, projectRoles: [{projectId: site.id, role}] },
    project: () => site, users: [], projects: [site],
  };
}
function mock(t, handler) {
  const records = [];
  t.mock.method(globalThis, 'fetch', async (url, { method='GET', body, headers }) => {
    const record = { path: url.replace('/api/v1',''), method, body: body && JSON.parse(body), headers };
    records.push(record);
    return Response.json(handler(record));
  });
  return records;
}
const prepare = (name, context, args) => tools.get(name).prepare(context, args);
function local(text) {
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const {name, match} of communicationsTools) {
    const args = match?.(text, normalized);
    if (args) return {name, args};
  }
}

test('offline directory and messaging commands keep literal names, messages and project scope', () => {
  assert.deepEqual(local('Crea contacto José Díaz con teléfono 987654321 en la obra Río Norte'), {
    name:'create_contact',args:{name:'José Díaz',project:'Río Norte',contactType:'SUPPLIER',phone:'987654321'},
  });
  assert.deepEqual(local('Envía un WhatsApp a José en la obra Río Norte: ¡Hola! ¿Llegas a las 17:00?'), {
    name:'send_whatsapp',args:{to:'José',project:'Río Norte',message:'¡Hola! ¿Llegas a las 17:00?'},
  });
  assert.equal(local('Lista contactos').name, 'list_contacts');
  assert.equal(local('Lista automatizaciones').name, 'list_automations');
  assert.equal(local('Lista llamadas').name,'list_calls');
  assert.equal(local('Lee los mensajes de WhatsApp').name,'whatsapp_messages');
  assert.equal(local('No envíes un WhatsApp a José: prueba'), undefined);
});

test('automation lists keep rule names literal, with readable details and no internal IDs', async t => {
  const rules = Array.from({ length: 16 }, (_, i) => ({
    id: 'internal-id-' + i, name: i ? 'Regla ' + i : 'Alerta **85%** [obra]',
    enabled: i === 0, respectWorkingHours: i !== 0, projectName: i ? null : 'Río Norte',
  }));
  mock(t, () => rules);
  const result = await prepare('list_automations', admin, {});
  assert.equal(result.format, 'report');
  assert.equal(result.path, '/automatizaciones');
  assert.ok(result.text.includes('1. **Alerta \\*\\*85%\\*\\* \\[obra\\]**  \n   Río Norte · Activa · 24/7'));
  assert.match(result.text, /Global · Inactiva · Horario laboral/);
  assert.match(result.text, /Mostré 15 de 16/);
  assert.doesNotMatch(result.text, /internal-id|Regla 15/);
  const active = await prepare('list_automations', admin, { enabled: true });
  assert.match(active.text, /Automatizaciones \(1\)/);
  assert.doesNotMatch(active.text, /Inactiva/);
  rules.length = 0;
  assert.equal((await prepare('list_automations', admin, {})).text, 'No encontré reglas para esa consulta.');
});

test('directory writes verify both original and destination scopes, normalize contact details and wait for confirmation', async t => {
  const records = mock(t, ({method,body}) => method === 'GET' ? [contact] : body);
  const input = { name: 'Inés Sierra', phone:'987654321', contactType:'TRANSPORTER' };
  await assert.rejects(prepare('create_contact', auditor, input), /permiso/);
  await assert.rejects(prepare('create_contact', member, {...input,project:null}), /permiso/);
  await assert.rejects(prepare('create_contact', admin, {...input,tenantId:'other'}), /revises/);
  const draft = await prepare('create_contact', member, input);
  assert.equal(records.length,0);
  assert.match(draft.text,/\+56987654321/);
  await draft.execute();
  assert.equal(records[0].body.projectId, site.id);
  assert.equal(records[0].body.phone, '+56987654321');
  await assert.rejects(prepare('update_contact', member, {contact:'Ana',moveTo:null}), /permiso/);
  await assert.rejects(prepare('delete_contact', auditor, {contact:'Ana'}), /permiso/);
  assert.ok(records.slice(1).every(r => r.method === 'GET'));
});

test('a stale directory record cannot be deleted with an older confirmation', async t => {
  let current = contact;
  const records = mock(t, () => [current]);
  const preview = await prepare('delete_contact', member, {contact:'Ana'});
  current = { ...contact, phone:'+56988888888' };
  await assert.rejects(preview.execute(),/cambió/);
  assert.ok(records.every(r => r.method === 'GET'));
});

test('WhatsApp checks send permissions and channel mode before resolving recipients or sending', async t => {
  const st = {transportMode:'sim', readyToSend:true, canSend:true};
  let contacts = [contact];
  const records = mock(t, ({path}) => {
    if (path === '/whatsapp/status') return st;
    if (path === '/whatsapp/messages' || path === '/users') return [];
    if (path.startsWith('/contacts')) return contacts;
    if (path === '/whatsapp/send') return {queued:true,jobId:'sim_out_abc'};
    throw Error(path);
  });
  const args = { to:'Ana', message:'¿Tienes stock de acero?' };
  await assert.rejects(prepare('send_whatsapp', member, args), /permiso/);
  await assert.rejects(prepare('set_channel_mode', context('OPERATIONS_MANAGER'), {channel:'WHATSAPP',mode:'real'}), /permiso/);
  assert.equal(records.length,0);
  await assert.rejects(prepare('send_whatsapp', admin, {...args,mode:'real'}), /modo/);
  await assert.rejects(prepare('send_whatsapp', admin, {...args,to:'987654321@g.us'}), /directo/);
  contacts = [contact, {...contact, name:'Ana López', id:'b', phone:'+56933333333'}];
  await assert.rejects(prepare('send_whatsapp', admin, args), /detalle/);
  contacts = [contact];
  const preview = await prepare('send_whatsapp', admin, args);
  assert.match(preview.text,/Simulación/);
  assert.ok(preview.text.includes(contact.phone));
  assert.ok(preview.text.includes(args.message));
  assert.ok(records.every(r => r.method === 'GET'));
  assert.match((await preview.execute()).text,/simulado/);
  assert.deepEqual(records.at(-1).body, { to:contact.phone, projectId:site.id, message:args.message, transportMode:'sim' });
});

test('calls require a writable project and keep trial authorization separate from the objective', async t => {
  const records = mock(t, ({path}) => path.endsWith('/status')
    ? { transportMode:'real', canCall:false, requiresTrialKey:true } : {id:'test-call',status:'queued'});
  const args = {to:contact.phone, objective:'Comprobar entrega.'};
  await assert.rejects(prepare('start_call', auditor, args), /permiso/);
  await assert.rejects(prepare('start_call', admin, {...args,trialKey:'invalid'}), /revises/);
  assert.equal(records.length,0);
  const preview = await prepare('start_call', admin, args);
  assert.equal(records.length,1);
  assert.ok(preview.secretLabel);
  assert.match(preview.text,/único intento/);
  await preview.execute('demo-secret');
  assert.equal(records.at(-1).headers['X-Voice-Trial-Key'],'demo-secret');
  assert.ok(!JSON.stringify(records.at(-1).body).includes('demo-secret'));
  assert.ok(records.at(-1).body.requestId);
});

const rule = {
  id:'r1', name:'Entregas', projectId:site.id, enabled:true, respectWorkingHours:true, updatedAt:'first',
  trigger:{id:'tr',type:'WEEKLY_PLAN_SHORTAGE',params:{minShortageQty:1}}, conditions:[],
  actions:[{id:'a',type:'EMIT_LIVE_ALERT',params:{severity:'NORMAL'}}],
};
const catalog = {
  triggers:[{type:rule.trigger.type, title:'Faltante', tokens:[], defaultParams:rule.trigger.params}],
  actions:[{type:rule.actions[0].type, title:'Alerta', tokens:[], defaultParams:rule.actions[0].params}],
  conditions:[], templates:[],
};
test('automation configuration uses allowed steps and does not silently enable a newly created rule', async t => {
  const records = mock(t, ({path,body}) => path.endsWith('/catalog') ? catalog : body);
  const args = {name:'Aviso de faltantes',trigger:{type:'WEEKLY_PLAN_SHORTAGE'},actions:[{type:'EMIT_LIVE_ALERT'}]};
  await assert.rejects(prepare('create_automation', auditor, args), /permiso/);
  await assert.rejects(prepare('create_automation', member, {...args, project:null}), /permiso/);
  await assert.rejects(prepare('create_automation', member, {...args, actions:[{type:'EMIT_LIVE_ALERT',params:{unknown:1}}]}), /valor/);
  const draft = await prepare('create_automation', member, args);
  assert.ok(records.every(r => r.method === 'GET'));
  assert.match(draft.text,/Inactiva/);
  await draft.execute();
  assert.equal(records.at(-1).body.enabled,false);
  assert.equal(records.at(-1).body.trigger.params.minShortageQty,1);
});

test('live runs use the side-effect-free preview and invalidate approval when the rule changes', async t => {
  let current = rule;
  const records = mock(t, ({path}) => {
    if (path.endsWith('/preview')) return { summary:'Primera vista',traces:[] };
    if (path.endsWith('/catalog')) return catalog;
    return [current];
  });
  const args = {rule:'Entregas',mode:'live'};
  await assert.rejects(prepare('run_automation', auditor, args), /permiso/);
  const draft = await prepare('run_automation',member,args);
  assert.match(draft.text,/Primera vista/);
  current = { ...rule, updatedAt:'second' };
  await assert.rejects(draft.execute(),/cambió/);
  assert.ok(records.every(r => r.method === 'GET' || r.path === '/automations/preview'));
});

test('real missions never accept fabricated replies', async t => {
  const records = mock(t, () => [{id:'m1',projectId:site.id, targetName:'Ana',simulated:false,attempts:[]}]);
  const args = {mission:'Ana',action:'SIMULATE_CONTACT_REPLY',replyText:'sí'};
  await assert.rejects(prepare('advance_mission', auditor,args), /permiso/);
  await assert.rejects(prepare('advance_mission', member,args), /simular/);
  assert.ok(records.every(r => r.method === 'GET'));
});

test('rule detail shows the designated team without exposing IDs to the user or querying the directory for an auditor', async t => {
  const records = mock(t, ({path}) => {
    if (path.endsWith('/catalog')) return catalog;
    if (path === '/automations/supply/team?projectId=p1') return [
      {role:'FIELD_WORKER',name:'Suplente',id:'backup'},
      {role:'FIELD_WORKER',name:'Titular',id:'internal-id',phone:'••••1234'},
    ];
    return [{...rule,continuous:true,actions:[{...rule.actions[0],params:{assignees:{FIELD_WORKER:'internal-id'}}}]}];
  });
  const args = {rule:rule.name};
  const result = await prepare('list_automations',admin,args);
  assert.match(result.text,/Terreno · Titular/);
  assert.doesNotMatch(result.text,/Suplente|internal-id|object Object/);
  assert.doesNotMatch((await prepare('list_automations',auditor,args)).text,/Titular|internal-id/);
  assert.equal(records.filter(r=>r.path.includes('supply/team')).length,1);
});

test('continuous supply rules cannot initiate a second live run from the assistant', async t => {
  const records = mock(t, ({path}) => {
    if (path.endsWith('/preview')) return { summary:'Simulación',traces:[] };
    if (path.endsWith('/catalog')) return catalog;
    return [{...rule,continuous:true}];
  });
  await assert.rejects(prepare('run_automation',admin,{rule:rule.name,mode:'live'}),/continuo/);
  await assert.rejects(prepare('update_automation',admin,{rule:rule.name,enabled:true}),/Automatizaciones/);
  assert.ok(records.every(r => r.method === 'GET'));
  const preview = await prepare('run_automation',admin,{rule:rule.name,mode:'dryRun'});
  assert.match(preview.text,/Simulación/);
});

test('pending voice is a call in progress, not an invitation to retry', async t => {
  const records = mock(t, () => [{id:'voice',projectId:site.id,targetName:'Ana',status:'WAITING_REPLY',
    currentChannel:'CALL',currentStepIndex:0,channelLadder:['CALL','WHATSAPP'],
    attempts:[{channel:'CALL',status:'PENDING',channelLabel:'Llamada'}]}]);
  await assert.rejects(prepare('advance_mission',admin,{mission:'Ana',action:'NO_ANSWER_NEXT_CHANNEL'}),/llamada/);
  assert.match((await prepare('list_missions',admin,{mission:'Ana'})).text,/fin de la llamada/);
  assert.ok(records.every(r => r.method === 'GET'));
});

test('supply cases stay scoped and changed cases require fresh approval', async t => {
  const item = {id:'z', title:'Acero', projectId:site.id, stage:'REVIEW', updatedAt:'1', detail:'Falta guía',
    owner:'Bodega', remaining:15, unit:'kg'};
  const records = mock(t, ({method}) => method === 'POST' ? {} : [item, {...item,id:'x',projectId:'p2',title:'Privado'}]);
  assert.equal(local('Muestra abastecimiento en la obra Río Norte').name,'list_supply');
  const summary = await prepare('list_supply',auditor,{});
  assert.match(summary.text,/15 kg/);
  assert.doesNotMatch(summary.text,/Privado/);
  const args = { supply:'Acero', action:'RESUME', reason:'Comprobé la guía' };
  await assert.rejects(prepare('review_supply',auditor,args),/permiso/);
  await assert.rejects(prepare('review_supply',admin,{...args,reason:' '}),/reason/);
  const stale = await prepare('review_supply',admin,args);
  item.updatedAt = '2';
  await assert.rejects(stale.execute(),/cambió/);
  const decision = await prepare('review_supply',member,args);
  assert.match(decision.text,/Comprobé la guía/);
  assert.ok(records.every(r => r.method === 'GET' && r.path === '/automations/supply?projectId=p1'));
  await decision.execute();
  assert.equal(records.at(-1).path,'/automations/supply/z/action');
  assert.deepEqual(records.at(-1).body,{action:args.action,reason:args.reason});
  item.stage = 'CLOSED';
  await assert.rejects(prepare('review_supply',admin,{...args,action:'CANCEL'}),/cerrada/);
});

test('pausing a continuous rule never replaces the coordinated preset', async t => {
  const live = {...rule, projectId:site.id, continuous:true, enabled:true};
  const records = mock(t, ({method}) => method === 'PATCH' ? {...live,enabled:false} : [live]);
  await assert.rejects(prepare('update_automation',context('MEMBER','FIELD_WORKER'),{rule:rule.name,enabled:false}),/permiso/);
  const decision = await prepare('update_automation',member,{rule:rule.name,enabled:false});
  assert.ok(records.every(r => r.method === 'GET'));
  await decision.execute();
  assert.deepEqual(records.at(-1).body,{enabled:false});
});

test('changing WhatsApp recipient between preview and confirmation cannot redirect an outbound message', async t => {
  const incoming = { projectId:site.id, channel:'WHATSAPP_DM', senderName:'Camila', senderRef:'56922222222@c.us' };
  const requests = mock(t, ({path}) => {
    if (path === '/whatsapp/status') return {transportMode:'real', readyToSend:true, canSend:true};
    if (path === '/whatsapp/messages') return [
      incoming,
      { ...incoming, senderName:'Grupo', senderRef:'56933333333@g.us', channel:'WHATSAPP_GROUP' },
      { ...incoming, senderName:'Sin teléfono', senderRef:'56933333333@lid' },
      { ...incoming, senderName:'Otra obra', projectId:'p2' },
    ];
    return [];
  });
  for (const to of ['Grupo','Sin teléfono','Otra obra']) {
    await assert.rejects(prepare('send_whatsapp', admin, {to, message:'Hola'}), /destinatario/);
  }
  const preview = await prepare('send_whatsapp',admin,{to:'Camila',message:'Hola'});
  assert.match(preview.text,/56922222222/);
  incoming.senderRef = '56977777777@c.us';
  await assert.rejects(preview.execute(),/destinatario/);
  assert.ok(requests.every(r => r.method === 'GET'));
});

test('hangup respects current project, role and immutable call identifier', async t => {
  const call = {projectId:site.id,id:'a',direction:'outbound',to:contact.phone,status:'in-progress',createdAt:new Date().toISOString()};
  const records = mock(t, ({method}) => method === 'GET'
    ? { transportMode:'sim', recentCalls:[call,{ ...call,id:'b',projectId:'p2' }] }
    : {id:'a',status:'completed'});
  await assert.rejects(prepare('hangup_call', member, {}),/detalle/);
  await assert.rejects(prepare('hangup_call', auditor, {call:'a'}),/permiso/);
  const draft = await prepare('hangup_call',{...member,current:site},{});
  assert.ok(records.every(r => r.method === 'GET'));
  await draft.execute();
  assert.equal(records.at(-1).path,'/voice/calls/a/hangup');
});

test('global rules and contacts stay distinct from same-name project records, even with an active site', async t => {
  const globalRule = { ...rule, id:'global-rule', projectId:null };
  const globalContact = { ...contact, id:'global-contact', projectId:null };
  const ctx = { ...admin, current: site };
  const records = mock(t, ({path,method,body}) => {
    if (method === 'PATCH') return { ...body };
    if (method === 'DELETE') return { ok:true };
    if (path.endsWith('/catalog')) return catalog;
    if (path.endsWith('/preview')) return { summary:'Prueba',traces:[] };
    if (path.startsWith('/contacts')) return [contact, globalContact];
    return [rule, globalRule];
  });
  const args = { rule:rule.name, project:null };
  const draft = await prepare('update_automation',ctx,{...args,enabled:false});
  assert.match(draft.text,/Toda la constructora/);
  await draft.execute();
  assert.equal(records.at(-1).path,'/automations/global-rule');
  assert.equal(records.at(-1).body.projectId,null);
  const removal = await prepare('delete_automation',ctx,args);
  assert.match(removal.text,/global-rule/);
  const siteRemoval = await prepare('delete_automation',ctx,{...args,project:site.name});
  assert.match(siteRemoval.text,/r1/);
  const run = await prepare('run_automation',ctx,{...args,mode:'dryRun'});
  assert.match(run.text,/Todas las obras visibles/);
  assert.equal(records.at(-1).body.projectId,undefined);
  const entry = { contact:contact.name, project:null };
  await assert.rejects(prepare('delete_contact',member,entry),/permiso/);
  await assert.rejects(prepare('delete_automation',member,args),/permiso/);
  const remove = await prepare('delete_contact',ctx,entry);
  await remove.execute();
  assert.equal(records.at(-1).path,'/contacts/global-contact');
});
