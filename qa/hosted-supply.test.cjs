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
