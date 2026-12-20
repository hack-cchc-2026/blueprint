const test = require('node:test');
const assert = require('node:assert/strict');
const { nextAction, authorized } = require('../pilot/portal.cjs');
const plan = {projectId:'site',ruleId:'rule',constraintId:'shortage'};
const steps = ['FIELD_WORKER','WAREHOUSE_KEEPER'].flatMap(stage=>[{stage,status:'REPLIED',evidence:'texto natural'},{stage:stage+'_ACK',status:'SENT'}]);
const c = {projectId:plan.projectId,ruleId:plan.ruleId,constraintIds:[plan.constraintId],stage:'CONTACT_SUPPLIER',
  remaining:1,missionId:'mission',trialReady:true,steps};

test('private access requires the full operator key',()=>{
  assert.equal(authorized('Bearer abc','abc'),true);
  for(const header of [undefined,'Basic abc','Bearer ab','Bearer abc ','Bearer xyz'])assert.equal(authorized(header,'abc'),false);
});
test('one matching real shortage with both replies can advance to a call',()=>{
  assert.equal(nextAction([c],plan),'call');
  for(const edit of [{simulated:true},{ruleId:'other'},{projectId:'other'},{remaining:0},{trialReady:false},
    {constraintIds:['shortage','other']},{missionId:null},{steps:steps.slice(1)},{steps:[...steps,{channel:'CALL'}]},
    ...['CORRECTION','UNKNOWN','OPT_OUT','SAFETY','FAILED'].map(status=>({steps:[...steps,{status}]}))])
    assert.equal(nextAction([{...c,...edit}],plan),undefined);
  assert.equal(nextAction([c,c],plan),undefined);
  for (const status of ['PENDING','FAILED','UNKNOWN']) {
    assert.equal(nextAction([{...c,steps:steps.map(s=>s.stage==='FIELD_WORKER_ACK'?{...s,status}:s)}],plan),undefined);
  }
  assert.equal(nextAction([{...c,steps:steps.map(s=>s.stage==='FIELD_WORKER_ACK'?{...s,stage:'FIELD_WORKER_UNRESOLVED'}:s)}],plan),undefined);
});
test('demo can check availability after the warehouse receipt without a chief alert',()=>{
  const store = steps.filter(s=>s.stage.startsWith('WAREHOUSE_'));
  assert.equal(nextAction([{...c,steps:store}],plan,true),'call');
  assert.equal(nextAction([{...c,steps:store}],plan),undefined);
  for(const partial of [store.slice(1),store.slice(0,1),[...store,{status:'OPT_OUT'}],[...store,{status:'SAFETY'}]])
    assert.equal(nextAction([{...c,steps:partial}],plan,true),undefined);
  assert.equal(nextAction([{...c,stage:'REVIEW',missionId:null,steps:store}],plan,true),undefined);
  assert.equal(nextAction([{...c,stage:'REVIEW',missionId:null,steps:[...store,{stage:'REPORT_REVIEW',status:'SENT'}]}],plan,true),undefined);
});

test('a discrepancy requires notification of the chief and a separate availability step',()=>{
  const review = {...c,stage:'REVIEW',missionId:null};
  assert.equal(nextAction([review],plan),undefined);
  review.steps=[...steps,{stage:'REPORT_REVIEW',status:'DELIVERED'}];
  assert.equal(nextAction([review],plan),'availability');
  review.steps.push({stage:'AVAILABILITY_REQUEST'});
  assert.equal(nextAction([review],plan),undefined);
});

test('a restart after the final chief receipt does not ask for a new device',()=>{
  const {decisionComplete}=require('../pilot/portal.cjs');
  const receipt={stage:'CHIEF_PLAN_ACK',status:'SENT'};
  assert.ok(!decisionComplete([{stage:'CHIEF_PLAN',status:'BOTH'},{...receipt,status:'UNKNOWN'}]));
  assert.ok(!decisionComplete([{stage:'CHIEF_PLAN',status:'DRAFT'},{...receipt,status:'PENDING'}]));
  assert.ok(decisionComplete([{stage:'CHIEF_PLAN',status:'PAUSE'},receipt]));
  for(const status of ['STOCK','FIELD','BOTH','DRAFT','PAUSE','MANUAL']){
    assert.ok(decisionComplete([{stage:'CHIEF_PLAN',status},receipt]));
    assert.ok(!decisionComplete([{stage:'CHIEF_PLAN',status}]));
  }
  assert.ok(decisionComplete([{stage:'CHIEF_PLAN',status:'NO_REPLY'}]));
  assert.ok(decisionComplete([{stage:'CHIEF_NEXT',status:'DRAFT'},{stage:'CHIEF_NEXT_ACK',status:'SENT'}]));
});

test('reset requires a completed or stopped run and no live call, pending send or safety hold',()=>{
  const {resetAllowed}=require('../pilot/portal.cjs');
  const done={finished:true,closed:false,claimed:true,calls:[{ended:'2026-12-20T00:30:00Z'}],cases:[{steps:[]}]};
  assert.ok(resetAllowed(done));
  assert.ok(resetAllowed({...done,finished:false,closed:true}));
  assert.ok(!resetAllowed({...done,finished:false}));
  assert.ok(!resetAllowed({...done,calls:[{}]}));
  assert.ok(!resetAllowed({...done,calls:[]}));
  for(const status of ['PENDING','QUEUED','UNKNOWN','SENDING','OPT_OUT','SAFETY'])
    assert.ok(!resetAllowed({...done,cases:[{steps:[{status}]}]}));
});

test('only supplier turns from this run and its recorded call attempts reach the operator', async () => {
  const { supplierTranscripts } = require('../pilot/portal.cjs');
  const run = { ...plan, tenantId:'tenant' };
  const current = { ...c, id:'case' };
  const phone = '+1234';
  const call = {
    tenantId:run.tenantId, projectId:plan.projectId, id:'retry', to:phone,
    trial:true, direction:'outbound', transportMode:'real',
    transcript:[{role:'assistant',text:' ¿Cuándo? ',timestamp:'private'}, {role:'user',text:'Mañana'},
      {role:'user',text:' '}, {role:'system',text:'private'}],
  };
  const db = { supplyStep:{findMany:async ({where}) => {
    assert.deepEqual(where, {tenantId:run.tenantId, projectId:plan.projectId, caseId:current.id,
      channel:'CALL', destination:phone, stage:{in:['SUPPLIER_CALL','SUPPLIER_CALL_RETRY']}});
    return [{providerJobId:'first'}, {providerJobId:'retry'}];
  }} };
  const read = (edit = {}, candidate = current) => supplierTranscripts(db, run, [candidate], phone, [{...call,...edit}]);
  assert.deepEqual((await read()).get('retry'), [{role:'assistant',text:'¿Cuándo?'}, {role:'user',text:'Mañana'}]);
  for (const edit of [{id:'other'}, {tenantId:'other'}, {projectId:'other'}, {to:'+5678'},
    {direction:'inbound'}, {transportMode:'sim'}, {trial:false}]) assert.equal((await read(edit)).size, 0);
  assert.equal((await read({}, {...current,ruleId:'other'})).size, 0);
});

test('only the recorded WhatsApp body for this run, step and recipient reaches the operator', async () => {
  const { sentMessages } = require('../pilot/portal.cjs');
  const scope = { tenantId: 'tenant', projectId: plan.projectId };
  const run = { ...plan, ...scope };
  const current = { ...c, id: 'case' };
  const contacts = { FIELD_WORKER: { phone: '+1234' }, WAREHOUSE_KEEPER: { phone: '+5678' } };
  const step = { id: 'step', stage: 'FIELD_WORKER', destination: '+1234', providerJobId: null };
  const meta = { direction: 'outbound', to: '1234', supplyStepId: 'step', delivered: true };
  const body = '👋 Hola.\n\n*Obra*\n¿Cuánto falta?';
  const event = { externalId: 'out_session_51', rawText: body, capturedAt: new Date(), extractedJson: meta };
  let events = [event];
  const db = {
    supplyStep: { findMany: async ({where}) => {
      assert.deepEqual(where, {...scope, caseId:'case', channel:'WHATSAPP'});
      return [step];
    } },
    siteEvent: { findMany: async ({where}) => {
      assert.equal(where.tenantId,scope.tenantId);
      assert.equal(where.projectId,scope.projectId);
      assert.equal(where.channel,'WHATSAPP_DM');
      return events;
    } },
  };
  const read = () => sentMessages(db, run, [current], contacts);
  assert.deepEqual((await read()).get(step.stage), { text: body, at: event.capturedAt, delivered: true });
  for (const other of [{ simulated:true }, { direction:'inbound' }, { to:'5678' }, { supplyStepId:'elsewhere' }]) {
    events = [{ ...event, extractedJson: { ...meta, ...other } }];
    assert.equal((await read()).size, 0);
  }
  for (const edited of [{projectId:'other'}, {simulated:true}, {ruleId:'other'}, {constraintIds:['other']}]) {
    assert.equal((await sentMessages({},run,[{...current,...edited}],contacts)).size,0);
  }
  step.providerJobId = '51';
  const legacy = { ...event, extractedJson: { direction:'outbound', to:'1234' } };
  events = [legacy, { ...legacy, externalId:'out_session_151', rawText:'different job' }];
  assert.equal((await read()).get(step.stage).text,body);
  events.push({ ...legacy, externalId:'out_other_51' });
  assert.equal((await read()).size,0);
});
