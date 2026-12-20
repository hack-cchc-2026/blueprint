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
const skipField = env.QA_SKIP_FIELD === 'true';
if (!skipField) env.SUPPLY_SKIP_FIELD = 'false';
else {
  // The hosted demo runs without any field contact.
  delete env.SUPPLY_FIELD_WORKER_PHONE;
  env.SUPPLY_CHIEF_FOLLOWUP = 'false';
}
const busy = env.QA_BUSY_RETRY === 'true';
const direct = env.QA_DEMO_REPLIES === 'true';
const chief = direct || env.QA_CHIEF === 'true';
if(chief)env.SUPPLY_CHIEF_FOLLOWUP='true';
if (busy || chief || skipField) {
  env.SUPPLY_ISOLATE_RUN = 'true';
}
const late = env.QA_LATE_REPLY === 'true';
let selected='1';
let stockCount=busy ? '8' : '6';
const received = [];
const sentBodies = [];
const dials = [];
let paused = false;
let workerStopped = false;
const replies = new Map();
const latencies = [];
require('node:child_process').spawn = (exe,args) => {
  assert.equal(args[0],'worker-wa/dist/main.js');
  const child = new (require('node:events').EventEmitter)();
  let close = bindQueues();
  child.connected = true;
  child.send = async message => {
    if (message === 'pause-round') { paused = true; return; }
    assert.ok(paused && !workerStopped);
    assert.equal(message.type,'new-round');
    assert.equal(message.projectId,env.SUPPLY_PROJECT_ID);
    await close();
    close = bindQueues();
  };
  child.kill = () => { workerStopped = true; return close(); };
  return child;
};
function bindQueues() {
  const { getWaConfig, WA_QUEUES } = require('@destraba/shared');
  const { redisUrl, prefix, statusKey } = getWaConfig();
  if (busy) {
    const name = 'supply_pilot_' + env.SUPPLY_PROJECT_ID.replaceAll('-', '');
    assert.equal(new URL(env.DATABASE_URL).pathname, '/' + name);
    assert.ok(prefix.endsWith(':' + name));
  }
  assert.equal(redisUrl,'redis://redis:6379/9');
  const redis = new (require('ioredis'))(redisUrl);
  const { Queue, Worker } = require('bullmq');
  const opts = {connection:{url:redisUrl},prefix};
  const queue = new Queue(WA_QUEUES.INBOUND,opts);
  queue.on('waiting', job => {
    if (chief && !job.data.body.includes('partido'))
      replies.set(job.data.from.split('@')[0], Date.parse(job.data.timestampIso));
  });
  const worker = new Worker(WA_QUEUES.OUTBOUND,async ({data}) => {
    if (replies.has(data.to)) {
      latencies.push(Date.now() - replies.get(data.to));
      replies.delete(data.to);
    }
    received.push(data.to);
    sentBodies.push(data.message);
    console.log('Simulated WhatsApp',data.to);
    if (!skipField) assert.match(data.message,/👋 Hola/);
    if (skipField) {
      assert.ok(data.supplyStepId);
      const followUp = received.filter(to=>to===data.to).length > 1;
      assert.equal(!!data.supplyFollowUp, followUp);
      if (followUp) {
        assert.doesNotMatch(data.message,/👋 Hola|soy el asistente de Dextraba/);
        assert.match(data.message,/^\*/);
      } else {
        const name = data.to === '56900000004' ? 'Claudio' : 'Pancho';
        assert.ok(data.message.startsWith('👋 Hola '+name+', soy el asistente de Dextraba.\n\n*'));
      }
      assert.doesNotMatch(data.message,/Cristopher|Prueba de coordinación|sin pedido real|Alerta de abastecimiento/i);
      if (data.to === '56900000004') {
        if (data.supplyReference) {
          assert.ok(dials.length);
          assert.match(data.message,busy ? /Miguel.*Pancho.*8 unidades.*42 unidades.*34 unidades/s
            : /Miguel.*Pancho.*6 unidades.*42 unidades.*36 unidades/s);
          assert.doesNotMatch(data.message,/terreno/i);
          setTimeout(()=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
            from:data.to+'@c.us',chatName:'QA',isGroup:false,body:'2',timestampIso:new Date().toISOString()}),650);
        } else if (data.message.includes('Registramos tu decisión')) assert.match(data.message,/Registramos tu decisión.*faltante del plan semanal.*El ensayo terminó/s);
        else assert.fail('Unexpected message to chief');
        return {delivered:true};
      }
      assert.equal(data.to,'56900000003');
      assert.equal(dials.length,0);
      if (data.supplyReference) {
        assert.ok(received.length<=2);
        const body = received.length===1 ? 'Si hay todo disponible' : stockCount;
        setTimeout(()=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
          from:data.to+'@c.us',chatName:'QA',isGroup:false,body,timestampIso:new Date().toISOString()}),650);
      } else assert.match(data.message,/Recibimos tu respuesta.*Gracias/s);
      return {delivered:true};
    }
    if(chief && dials.length){
      assert.ok(data.to.endsWith('4'),'After the call only the chief may be contacted');
      if(!data.supplyReference){
        assert.match(data.message,/Registramos tu decisión.*El ensayo terminó.*Gracias/s);
        return {delivered:true};
      }
      const send = body=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
        from:data.to+'@c.us',chatName:'QA',isGroup:false,body,timestampIso:new Date().toISOString()});
      const clarification = data.message.includes('¿Qué decisión registramos');
      if(!clarification){
        assert.match(data.message,/Miguel.*tres días.*8 unidades.*6 unidades.*2 unidades menos.*30 unidades.*42 unidades/s);
        assert.match(data.message,/El ensayo termina con tu decisión/);
        setTimeout(()=>send('¿Cómo va el partido?'),50);
      }
      setTimeout(()=>send(direct?selected:clarification?'Ambas':'Sí'),650);
      return {delivered:true};
    }
    if(!data.supplyReference && data.to!=='56900000004') {
      assert.match(data.message,/Recibimos tu respuesta.*Gracias/s);
      return {delivered:true};
    }
    if(busy && data.supplyReference && data.to.endsWith('3')) {
      const round = received.filter(n=>n===data.to).length;
      assert.ok(round<=2);
      if(round===2) assert.match(data.message,/cantidad.*físicamente en bodega/);
      setTimeout(()=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
        from:data.to+'@c.us',chatName:'QA',isGroup:false,
        body:round===1?'Si hay todo disponible':'Hay 8 unidades',timestampIso:new Date().toISOString()}),650);
      return {delivered:true};
    }
    if(busy && data.supplyReference && data.to.endsWith('2')) {
      const round = received.filter(n=>n===data.to).length;
      const send = body=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
        from:data.to+'@c.us',chatName:'QA',isGroup:false,body,timestampIso:new Date().toISOString()});
      if(round===1) {
        setTimeout(()=>send('Faltan doritos'),100);
        setTimeout(()=>send('34'),650);
      } else {
        assert.equal(round,2);
        assert.match(data.message,/Confirmas que faltan 34 unidades/);
        setTimeout(()=>send('Sí'),650);
      }
      return {delivered:true};
    }
    if(!(chief&&data.message.includes('físicamente en bodega')))assert.match(data.message,/• \*Material\* · Cerámicos esmaltados/);
    if(chief&&data.supplyReference&&data.to.endsWith('3')&&received.filter(n=>n===data.to).length===2){
      setTimeout(()=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),from:data.to+'@c.us',chatName:'QA',isGroup:false,body:'6',timestampIso:new Date().toISOString()}),650);
      return {delivered:true};
    }
    if (data.supplyReference) setTimeout(()=>queue.add('reply',{
      projectCode:'OBRA-01', externalId:crypto.randomUUID(), from:data.to+'@c.us',chatName:'QA',isGroup:false,
      body:chief?(data.to.endsWith('2')?'30 unidades': 'Si hay todo disponible'):data.to.endsWith('2')?'Faltan 34 unidades de Cerámicos esmaltados en REV-02':late?'Se rompieron dos unidades':'Confirmo stock físico de 8 unidades',
      timestampIso:new Date().toISOString(),
    }),late && data.to.endsWith('2') ? 38000 : 1000);
    return {delivered:true};
  },opts);
  redis.set(statusKey,JSON.stringify({status:'CONNECTED',sessionId:'test',qrDataUrl:null,
    info:{pushname:'QA',number:'56900000001'},updatedAt:new Date().toISOString()}));
  paused = false;
  return async () => {
    await Promise.all([worker.close(),queue.close()]);
    redis.disconnect();
  };
}
require('./api/dist/voice/voice.service').VoiceService.prototype.getTwilioClient = () => ({
  calls:{create:async request => {dials.push(request.to);return {sid:'CA'+'a'.repeat(32),status:'queued'}}}
});
const seedSettings={...env,HOSTED_PILOT:'true'};
require('./pilot/boot.cjs');
const call = (path,method='GET',id=env.SUPPLY_PROJECT_ID) => fetch('http://localhost:3000/'+path,{method,headers:{authorization:'Bearer '+env.PILOT_OPERATOR_KEY,'X-Demo-Run':id}});
async function test(second=false) {
  for(let i=0;i<60;i++){
    if(await call('status').then(r=>r.json()).then(r=>r.connected).catch(()=>false))break;
    await delay(500);
  }
  assert.equal((await fetch('http://localhost:3000/')).status,404);
  assert.equal((await fetch('http://localhost:3000/status')).status,401);
  assert.equal((await fetch('http://localhost:3000/report')).status,401);
  assert.equal((await fetch('http://localhost:3000/reset',{method:'POST'})).status,401);
  assert.equal((await call('reset','POST')).status,409);
  const r=await Promise.all([call('start','POST'),call('start','POST')]);
  assert.deepEqual(r.map(x=>x.status).sort(),[204,409]);
  assert.equal((await call('start','POST')).status,204);
  for(let i=0;i<(chief||skipField?75:36);i++){
    await delay(busy||chief||skipField ? 1500 : 5000);
    const d=await (await call('status')).json();
    if(busy && !d.claimed && d.cases[0]?.steps.some(s=>s.stage==='WAREHOUSE_KEEPER' && s.status==='REPLIED')){
      const report=await (await call('report')).json();
      assert.ok(report.some(s=>s.role==='WAREHOUSE_KEEPER' && s.text==='Si hay todo disponible'));
      assert.ok(report.every(s=>!s.text.includes('doritos')));
    }
    console.log('Pilot',d.enabled,d.cases.map(c=>[c.stage,c.steps.map(s=>s.stage+'='+s.status).join(',')]),d.calls.length);
    if (skipField && d.closed && d.finished) break;
    if (skipField && !second && !d.cases[0]?.steps.some(s=>s.stage==='CHIEF_PLAN_ACK')) assert.ok(!d.finished);
    if (skipField && d.calls.length && !d.calls[0].ended) assert.ok(!d.finished && !d.closed);
    if(busy && d.calls.length===1 && d.calls[0].ended && d.cases[0].stage==='REVIEW' && (skipField || received.includes('56900000004'))){
      const retries=await Promise.all([call('retry-busy','POST'),call('retry-busy','POST')]);
      assert.deepEqual(retries.map(x=>x.status).sort(),[204,409]);
      continue;
    }
    if(!skipField && (!busy || dials.length===2) && dials.length && received.includes('56900000004') && d.calls[0]?.ended && d.cases[0].stage==='REVIEW') {
      assert.ok(d.cases[0].steps.some(s=>s.stage===(busy?'SUPPLIER_CALL_RETRY':'SUPPLIER_CALL') && s.status==='REPLIED'));
      if(!chief || (d.closed && d.finished && d.cases[0].steps.some(s=>s.stage==='CHIEF_PLAN_ACK'&&s.status==='SENT')))break;
    }
    if(d.calls.length && !d.calls[0].ended){
      const db=new (require('@prisma/client').PrismaClient)();
      const row=await db.voiceCall.findFirst({orderBy:{createdAt:'desc'}});
      const voice=row.payload;
      assert.match(voice.objective,/No menciones ni solicites cantidades/);
      assert.doesNotMatch(voice.objective,/34 unidades/);
      const occupied = busy && d.calls.length===1;
      if (!occupied) {
        const timestamp = new Date().toISOString();
        voice.status = 'in-progress';
        voice.logs.push({source:'twilio',event:'stream.start',timestamp});
        const turns = [{role:'assistant',text:'¿Cuándo podría entregar?'},{role:'user',text:'Tengo disponibilidad'}];
        voice.transcript = turns.map(turn => ({...turn,timestamp}));
        await db.voiceCall.update({where:{id:row.id},data:{payload:voice}});
        const live = (await (await call('status')).json()).calls[0];
        assert.equal(live.connectedAt, timestamp);
        assert.deepEqual(live.transcript, turns);
        voice.transcript[1].text += ' para el jueves';
      }
      voice.endedAt=new Date().toISOString();
      voice.status=occupied?'busy':'completed';
      if(chief && !occupied)voice.summary='Hay disponibilidad en tres días, entre las 9 y las 12.';
      if (!occupied) voice.logs.push({source:'openai',event:'session.closed',timestamp:voice.endedAt});
      await db.voiceCall.update({where:{id:row.id},data:{payload:voice}});
      await db.$disconnect();
    }
  }
  const final=await (await call('status')).json();
  const messages = final.cases[0].steps.filter(s=>s.channel==='WHATSAPP').map(s=>s.message);
  assert.deepEqual(messages.map(m=>m.text).sort(),sentBodies.slice().sort());
  assert.ok(messages.every(m=>m.delivered && m.at && !m.to && !m.supplyStepId));
  sentBodies.length=0;
  assert.equal(final.work.required,42);
  assert.equal(final.work.stock,8);
  assert.equal(final.work.schedule.wbs,'REV-02');
  assert.equal(final.work.schedule.durationDays,3);
  assert.match(final.work.schedule.start,/^\d{4}-\d{2}-\d{2}$/);
  if (skipField) {
    assert.deepEqual(received, [...Array(3).fill('56900000003'),...Array(second ? 0 : 2).fill('56900000004')]);
    assert.ok(!final.cases[0].steps.some(s=>s.stage.startsWith('FIELD_') || s.stage==='REPORT_REVIEW'));
  }
  if (skipField && second) {
    assert.ok(final.closed && final.finished && !final.enabled && !final.claimed && final.canReset);
    assert.equal(dials.length,0);
    console.log('PASS new warehouse round with sufficient stock closes without a call');
    return;
  }
  assert.ok(final.cases[0].steps.some(s=>s.stage===(busy?'SUPPLIER_CALL_RETRY':'SUPPLIER_CALL') && s.status==='REPLIED'));
  if(late)assert.ok(final.cases[0].steps.some(s=>s.stage==='AVAILABILITY_REQUEST'));
  assert.equal((await call('retry-busy','POST')).status,409);
  assert.deepEqual(dials,Array(busy?2:1).fill('+56900000001'));
  if (skipField) {
    assert.deepEqual(final.people,{store:'Pancho · Bodega',chief:'Claudio · Jefatura',supplier:'Miguel · Proveedor'});
    assert.ok(final.skipField && final.finished && final.closed && !final.enabled && final.canReset && paused);
    assert.ok(final.followup && !final.warning);
    const evidence=await (await call('report')).json();
    assert.deepEqual(evidence.map(r=>r.role),['WAREHOUSE_KEEPER','WAREHOUSE_CLARIFY',busy?'SUPPLIER_CALL_RETRY':'SUPPLIER_CALL','CHIEF_DECISION']);
    console.log('PASS only Pancho and Claudio on WhatsApp, supplier by voice, close on chief decision');
    if (!busy) {
      assert.equal((await call('reset','POST')).status,204);
      for(let i=0;i<80;i++){
        const next=await call('status').then(r=>r.json()).catch(()=>null);
        if(next?.connected && next.runId!==final.runId){
          assert.deepEqual(next.people,final.people);
          assert.ok(next.skipField && !next.enabled && !next.cases.length);
          received.length=0;
          dials.length=0;
          stockCount='42';
          return test(true);
        }
        await delay(300);
      }
      assert.fail('Next warehouse round never became ready');
    }
    return;
  }
  if(chief){
    console.log('Reply to next WhatsApp (ms)',latencies);
    assert.equal(latencies.length,direct?4:5);
    assert.ok(Math.max(...latencies)<5000,'Reply waited 5s or more');
    latencies.length=0;
    assert.ok(final.finished && !final.qr && !final.warning);
    const evidence=await (await call('report')).json();
    if(direct)assert.ok(evidence.some(s=>s.role==='CHIEF_DECISION' && s.text===selected));
    else assert.ok(evidence.some(s=>s.role==='CHIEF_CLARIFY' && s.text==='Ambas'));
    assert.ok(!evidence.some(s=>s.text.includes('partido')));
    const steps=final.cases[0].steps;
    assert.ok(final.closed && !final.enabled && final.canReset);
    assert.ok(final.connected && paused && !workerStopped, 'Closed round must keep WhatsApp linked and idle');
    assert.equal(steps.filter(s=>s.stage==='CHIEF_PLAN_ACK'&&s.status==='SENT').length,1);
    assert.equal(steps.filter(s=>s.stage==='CHIEF_DECISION').length,1);
    assert.equal(steps.find(s=>s.stage==='CHIEF_PLAN').status,direct?(second?'DRAFT':'STOCK'):'BOTH');
    assert.ok(!steps.some(s=>/^(CHIEF_(NEXT|DRAFT|RESULT)|FIELD_RECHECK|WAREHOUSE_RECOUNT)/.test(s.stage)));
    assert.equal(received.filter(n=>n.endsWith('4')).length,direct?3:4);
    assert.equal(received.filter(n=>n.endsWith('2')).length,2);
    assert.equal(received.filter(n=>n.endsWith('3')).length,3);
    const db=new (require('@prisma/client').PrismaClient)();
    assert.ok(!evidence.some(s=>s.role.startsWith('CHIEF_') && s.quantity));
    assert.equal(final.cases[0].owner,'Jefatura');
    assert.equal(await db.actionItem.count(),0);
    assert.equal(await db.userProjectRole.count({where:{role:'PROCUREMENT'}}),0);
    const [run]=await db.$queryRaw`SELECT * FROM "PilotRun"`;
    assert.ok(run.stopped);
    assert.equal((await db.automationRule.findUnique({where:{id:run.plan.ruleId}})).enabled,false);
    const count=received.length;
    await db.$disconnect();
    if(direct && !second){
      const closed=await (await call('status')).json();
      assert.ok(closed.canReset && closed.closed);
      const oldId=closed.runId;
      const oldDatabase=env.DATABASE_URL;
      const profile=env.WA_PROFILE_ID;
      const requests=await Promise.all([call('reset','POST'),call('reset','POST')]);
      assert.deepEqual(requests.map(r=>r.status).sort(),[204,409]);
      let next;
      for(let i=0;i<80;i++){
        next=await call('status').then(r=>r.json()).catch(()=>null);
        if(next?.connected && next.runId!==oldId)break;
        await delay(300);
      }
      assert.ok(next?.connected && next.created && !next.enabled && !next.closed && !next.claimed);
      assert.ok(next.hasPrevious && !next.canReset && Date.parse(next.expires)>Date.now()+3300000);
      assert.deepEqual(next.people,closed.people);
      assert.deepEqual(next.work,closed.work);
      assert.equal(next.calls.length+next.cases.length,0);
      assert.notEqual(oldDatabase,env.DATABASE_URL);
      assert.equal(profile,env.WA_PROFILE_ID);
      // A container starting from the original environment must recover the
      // active round, even after the first round's cutoff has passed.
      const reopened=await require('./pilot/rounds.cjs').openRounds({...seedSettings,
        SUPPLY_PILOT_EXPIRES_AT:new Date(0).toISOString()});
      assert.equal(reopened.settings.SUPPLY_PROJECT_ID,next.runId);
      assert.equal(reopened.settings.SUPPLY_PILOT_EXPIRES_AT,next.expires);
      assert.equal(reopened.settings.DATABASE_URL,env.DATABASE_URL);
      assert.ok(reopened.hasPrevious);
      await reopened.close();
      console.log('PASS persisted current round after original cutoff');
      assert.equal((await call('start','POST',oldId)).status,409);
      assert.equal((await call('reset','POST',oldId)).status,409);
      const archive=await (await call('previous')).json();
      assert.deepEqual(archive.replies,evidence);
      assert.ok(!archive.data.qr && archive.data.closed && archive.data.calls.length===1);
      assert.equal(archive.data.calls[0].transcript, undefined);
      assert.equal(received.length,count);
      assert.equal(dials.length,1);
      console.log('PASS reset, clean inactive worksite, retained history and stale requests blocked');
      received.length=0;dials.length=0;selected='4';
      return test(true);
    }
    console.log('PASS hosted pilot chief',second?'second round':'first round');
    return;
  }
  assert.deepEqual(received.sort(),[...(busy ? ['56900000002'] : []),'56900000002','56900000002',...(busy ? ['56900000003'] : []),'56900000003','56900000003','56900000004']);
  const evidence=await (await call('report')).json();
  assert.equal(evidence.length,busy?5:3);
  if(busy)assert.ok(evidence.some(s=>s.role==='WAREHOUSE_KEEPER' && s.text==='Si hay todo disponible'));
  if(busy)assert.ok(evidence.some(s=>s.role==='WAREHOUSE_CLARIFY' && s.text==='Hay 8 unidades'));
  assert.ok(evidence.every(s=>!s.text.includes('doritos')));
  if(busy)assert.ok(evidence.some(s=>s.role==='FIELD_CLARIFY' && s.text==='Sí'));
  assert.ok(evidence.some(s=>s.text==='Tengo disponibilidad para el jueves'));
  assert.equal((await call('pause','POST')).status,204);
  assert.equal((await call('start','POST')).status,409);
  console.log('PASS hosted pilot');
}
test().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
