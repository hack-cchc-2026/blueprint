import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundle } from '../scripts/assistant-bundle.mjs';

const { canTrial, prepareTrial } = await bundle('../lib/supply-trial');
const user = { id:'u', tenantRole:'TENANT_ADMIN' };
const rule = { id:'rule', projectId:'p', enabled:true, projectName:'Alameda' };
const item = {id:'case', stage:'CONTACT_SUPPLIER', projectId:'p', ruleId:rule.id, missionId:'m/a',
  trialReady:true, simulated:false, trialDestination:'••••0114', title:'Acero',remaining:15,unit:'kg'};
const status = {canCall:true, configured:true, requiresTrialKey:false, transportMode:'real'};
const key = 'local-test-only';

function fakeApi(t, voice, result) {
  const requests = [];
  t.mock.method(globalThis,'fetch',async (url, options) => {
    requests.push({url,options});
    if (url.endsWith('/voice/status')) return Response.json(voice);
    if (result instanceof Error) throw result;
    return Response.json(result);
  });
  return requests;
}

test('supply trials require the active real mission, matching site and company administration', async t => {
  const requests = fakeApi(t,status);
  assert.ok(canTrial(user,rule,item));
  for (const [actor,currentRule,currentItem] of [
    [{...user,tenantRole:'OPERATIONS_MANAGER'},rule,item],
    [{...user,tenantRole:'MEMBER',projectRoles:[{projectId:'p',role:'SITE_ADMIN'}]},rule,item],
    [user,{...rule,enabled:false},item], [user,undefined,item], [user,{...rule,projectId:'other'},item],
    ...[{trialReady:false},{trialReady:undefined},{simulated:true},{stage:'REVIEW'},{missionId:null},{trialDestination:null}]
      .map(patch=>[user,rule,{...item,...patch}]),
  ]) {
    assert.ok(!canTrial(actor,currentRule,currentItem));
    await assert.rejects(prepareTrial(actor,currentRule,currentItem,key));
  }
  await assert.rejects(prepareTrial(user,rule,item,'   '));
  assert.equal(requests.length,0);
});

test('invalid key, simulated transport, unavailable or incomplete voice configuration never unlock the call', async t => {
  const voice = {...status};
  const requests = fakeApi(t,voice);
  for (const invalid of [{canCall:false},{configured:false},{requiresTrialKey:true},{transportMode:'sim'}]) {
    Object.assign(voice,status,invalid);
    await assert.rejects(prepareTrial(user,rule,item,key));
  }
  assert.deepEqual(requests.map(r=>r.url),Array(4).fill('/api/v1/voice/status'));
});

test('a separate confirmation binds one POST to the original mission, with the key in headers only', async t => {
  const requests = fakeApi(t,status,{missionId:item.missionId,status:'PENDING'});
  const confirm = await prepareTrial(user,rule,item,key);
  assert.equal(requests.length,1);
  const results = await Promise.allSettled([confirm(user,rule,item),confirm(user,rule,item)]);
  assert.equal(results[0].value,'PENDING');
  assert.equal(results[1].status,'rejected');
  assert.equal(requests.length,2);
  for (const {url,options} of requests) {
    assert.equal(options.headers['X-Voice-Trial-Key'],key);
    assert.ok(!url.includes(key));
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
  }
  assert.equal(requests[1].url,'/api/v1/automations/missions/m%2Fa/trial-call');
  assert.equal(requests[1].options.method,'POST');
  assert.equal(requests[1].options.body,'{}');
});

test('changed scope, destination or permission invalidates the preview before dialing', async t => {
  const requests = fakeApi(t,status);
  for (const changes of [{remaining:11},{missionId:'other'},{trialReady:false},{trialDestination:'••••0000'}]) {
    const confirm = await prepareTrial(user,rule,item,key);
    await assert.rejects(confirm(user,rule,{...item,...changes}));
  }
  const confirm = await prepareTrial(user,rule,item,key);
  await assert.rejects(confirm({...user,id:'other'},rule,item));
  assert.equal(requests.filter(r=>r.options.method==='POST').length,0);
});

test('a lost response cannot be retried, shown as success, or echo the secret', async t => {
  const requests = fakeApi(t,status,new Error('Fake failure ' + key));
  const confirm = await prepareTrial(user,rule,item,key);
  assert.equal(await confirm(user,rule,item),'UNKNOWN');
  await assert.rejects(confirm(user,rule,item));
  assert.equal(requests.length,2);
});

test('a rejected trial POST never triggers rotation or a second request', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const writes = [];
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>JSON.stringify({id:'fake', accessToken:'local',refreshToken:'fake'}),
    setItem:(...inputs)=>writes.push(inputs),
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  });
  const requests = [];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    return Response.json({message:'Not authorized'},{status:401});
  });
  const { api } = await bundle('../lib/api');
  await assert.rejects(api.supplyTrialCall(item.missionId,key),err => err.status === 401);
  assert.deepEqual(requests,['/api/v1/automations/missions/m%2Fa/trial-call']);
  assert.deepEqual(writes,[]);
});
