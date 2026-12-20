// Mounted only in the internal QA network. Override both provider boundaries before boot.
'use strict';
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const env = process.env;
assert.equal(env.DATABASE_URL,'postgresql://qa:fixture@db:5432/qa');
assert.equal(env.REDIS_URL,'redis://redis:6379');
assert.equal(env.PUBLIC_BASE_URL,'https://qa.example.test');
assert.equal(env.NODE_ENV,'test');
Object.assign(env,{
  NODE_ENV:'production',AUTO_SEED_DEMO:'false',PORT:'3000',WA_TRANSPORT:'real',VOICE_TRANSPORT:'real',EMAIL_TRANSPORT:'sim',
  WA_DEFAULT_TENANT_SLUG:'piloto-obra',WA_PROJECT_CODE:'OBRA-01',SUPPLY_PILOT:'true',SUPPLY_PROJECT_ID:crypto.randomUUID(),
  SUPPLY_PILOT_EXPIRES_AT:new Date(Date.now()+600000).toISOString(),PILOT_OPERATOR_KEY:'a'.repeat(64),
  SUPPLY_ADMIN_PASSWORD:'b'.repeat(32),VOICE_TRIAL_KEY:'c'.repeat(64),
  SUPPLY_WHATSAPP_SENDER:'+56900000001',SUPPLY_SUPPLIER_PHONE:'+56900000001',VOICE_ALLOWED_DESTINATION:'+56900000001',
  SUPPLY_FIELD_WORKER_PHONE:'+56900000002',SUPPLY_WAREHOUSE_KEEPER_PHONE:'+56900000003',SUPPLY_SITE_CHIEF_PHONE:'+56900000004',
  TWILIO_API_KEY_SID:'SK'+'d'.repeat(32),TWILIO_API_KEY_SECRET:'fixture',TWILIO_ACCOUNT_SID:'AC'+'e'.repeat(32),TWILIO_PHONE_NUMBER:'+56900000005'
});
const late = env.QA_LATE_REPLY === 'true';
const received = [];
const dials = [];
require('node:child_process').spawn = (exe,args) => {
  assert.equal(args[0],'worker-wa/dist/main.js');
  const { getWaConfig, WA_QUEUES } = require('@destraba/shared');
  const { redisUrl, prefix, statusKey } = getWaConfig();
  assert.equal(redisUrl,'redis://redis:6379/9');
  const redis = new (require('ioredis'))(redisUrl);
  const { Queue, Worker } = require('bullmq');
  const opts = {connection:{url:redisUrl},prefix};
  const queue = new Queue(WA_QUEUES.INBOUND,opts);
  const worker = new Worker(WA_QUEUES.OUTBOUND,async ({data}) => {
    received.push(data.to);
    console.log('Simulated WhatsApp',data.to);
    assert.match(data.message,/👋 Hola/);
    assert.match(data.message,/• \*Material\* · Cerámicos esmaltados/);
    if (data.supplyReference) setTimeout(()=>queue.add('reply',{
      projectCode:'OBRA-01', externalId:crypto.randomUUID(), from:data.to+'@c.us',chatName:'QA',isGroup:false,
      body:data.to.endsWith('2')?'Faltan 34 unidades de Cerámicos esmaltados en REV-02':late?'Se rompieron dos unidades':'Confirmo stock físico de 8 unidades',
      timestampIso:new Date().toISOString(),
    }),late && data.to.endsWith('2') ? 38000 : 1000);
    return {delivered:true};
  },opts);
  redis.set(statusKey,JSON.stringify({status:'CONNECTED',sessionId:'test',qrDataUrl:null,
    info:{pushname:'QA',number:'56900000001'},updatedAt:new Date().toISOString()}));
  worker.kill=()=>worker.close();
  return worker;
};
require('./api/dist/voice/voice.service').VoiceService.prototype.getTwilioClient = () => ({
  calls:{create:async request => {dials.push(request.to);return {sid:'CA'+'a'.repeat(32),status:'queued'}}}
});
require('./pilot/boot.cjs');
const call = (path,method='GET') => fetch('http://localhost:3000/'+path,{method,headers:{authorization:'Bearer '+env.PILOT_OPERATOR_KEY}});
async function test() {
  for(let i=0;i<60;i++){
    if(await call('status').then(r=>r.json()).then(r=>r.connected).catch(()=>false))break;
    await delay(500);
  }
  assert.equal((await fetch('http://localhost:3000/status')).status,401);
  const r=await Promise.all([call('start','POST'),call('start','POST')]);
  assert.deepEqual(r.map(x=>x.status).sort(),[204,409]);
  assert.equal((await call('start','POST')).status,204);
  for(let i=0;i<36;i++){
    await delay(5000);
    const d=await (await call('status')).json();
    console.log('Pilot',d.enabled,d.cases.map(c=>[c.stage,c.steps.map(s=>s.stage+'='+s.status).join(',')]),d.calls.length);
    if(dials.length && received.includes('56900000004') && d.calls[0]?.ended && d.cases[0].stage==='REVIEW') {
      assert.ok(d.cases[0].steps.some(s=>s.stage==='SUPPLIER_CALL' && s.status==='REPLIED'));
      break;
    }
    if(d.calls.length && !d.calls[0].ended){
      const db=new (require('@prisma/client').PrismaClient)();
      const row=await db.voiceCall.findFirst();
      const call=row.payload;
      assert.match(call.objective,/No menciones ni solicites cantidades/);
      assert.doesNotMatch(call.objective,/34 unidades/);
      call.endedAt=new Date().toISOString();call.status='completed';
      call.transcript=[{role:'user',text:'Tengo disponibilidad para el jueves',timestamp:call.endedAt}];
      call.logs.push({source:'openai',event:'session.closed',timestamp:call.endedAt});
      await db.voiceCall.update({where:{id:row.id},data:{payload:call}});
      await db.$disconnect();
    }
  }
  const final=await (await call('status')).json();
  assert.ok(final.cases[0].steps.some(s=>s.stage==='SUPPLIER_CALL' && s.status==='REPLIED'));
  if(late)assert.ok(final.cases[0].steps.some(s=>s.stage==='AVAILABILITY_REQUEST'));
  assert.deepEqual(dials,['+56900000001']);
  assert.deepEqual(received.sort(),['56900000002','56900000003','56900000004']);
  assert.equal((await call('pause','POST')).status,204);
  assert.equal((await call('start','POST')).status,409);
  console.log('PASS hosted pilot');
}
test().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
