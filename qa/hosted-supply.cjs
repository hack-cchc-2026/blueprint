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
const busy = env.QA_BUSY_RETRY === 'true';
const direct = env.QA_DEMO_REPLIES === 'true';
const chief = direct || env.QA_CHIEF === 'true';
if(chief)env.SUPPLY_CHIEF_FOLLOWUP='true';
if (busy || chief) {
  env.SUPPLY_ISOLATE_RUN = 'true';
  const schedule = global.setInterval;
  global.setInterval = (fn, ms, ...args) => schedule(fn, ms===5000?750:ms===15000?2000:ms, ...args);
}
const late = env.QA_LATE_REPLY === 'true';
let fieldRecheck=0;
const received = [];
const dials = [];
require('node:child_process').spawn = (exe,args) => {
  assert.equal(args[0],'worker-wa/dist/main.js');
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
  const worker = new Worker(WA_QUEUES.OUTBOUND,async ({data}) => {
    received.push(data.to);
    console.log('Simulated WhatsApp',data.to);
    assert.match(data.message,/👋 Hola/);
    if(chief && dials.length && !data.supplyReference && data.to.endsWith('2'))
      assert.match(data.message,/Registramos 2 cajas de faltante neto.*Gracias/s);
    if(chief && dials.length && data.supplyReference){
      const send = body=>queue.add('reply',{projectCode:'OBRA-01',externalId:crypto.randomUUID(),
        from:data.to+'@c.us',chatName:'QA',isGroup:false,body,timestampIso:new Date().toISOString()});
      const answer = data.to.endsWith('4') ?
        data.message.includes('Resultado de la verificación') ? (direct?'4':'Preparar una propuesta') : direct?'3':
        data.message.includes('¿Qué acción prefieres') ? 'Ambas' : 'Sí' :
        data.to.endsWith('3')?'Si hay 5':'2 cajas';
      if(answer==='Sí'||answer==='3'){
        assert.match(data.message,/Miguel.*tres días.*8 unidades.*6 unidades.*2 unidades menos.*30 unidades.*42 unidades/s);
        setTimeout(()=>send('¿Cómo va el partido?'),50);
      }
      if(answer==='2 cajas')assert.equal(++fieldRecheck,1);
      if(answer==='Preparar una propuesta'||answer==='4')assert.match(data.message,/5 unidades.*3 unidades menos.*faltante neto 2 cajas.*equivalencia en unidades pendiente/s);
      setTimeout(()=>send(answer),650);
      return {delivered:true};
    }
    if(chief && dials.length && !data.supplyReference && data.message.includes('Gracias'))return {delivered:true};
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
  worker.kill=()=>worker.close();
  return worker;
};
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
  for(let i=0;i<(chief?75:36);i++){
    await delay(busy||chief ? 1500 : 5000);
    if (busy||chief) {
      const db = new (require('@prisma/client').PrismaClient)();
      await db.supplyCase.updateMany({where:{leaseUntil:null,OR:[{stage:'REVIEW'},{mission:{status:'WAITING_REPLY'}}]},data:{nextCheckAt:new Date()}});
      await db.$disconnect();
    }
    const d=await (await call('status')).json();
    if(busy && !d.claimed && d.cases[0]?.steps.some(s=>s.stage==='WAREHOUSE_KEEPER' && s.status==='REPLIED')){
      const report=await (await call('report')).json();
      assert.ok(report.some(s=>s.role==='WAREHOUSE_KEEPER' && s.text==='Si hay todo disponible'));
      assert.ok(report.every(s=>!s.text.includes('doritos')));
    }
    console.log('Pilot',d.enabled,d.cases.map(c=>[c.stage,c.steps.map(s=>s.stage+'='+s.status).join(',')]),d.calls.length);
    if(busy && d.calls.length===1 && d.calls[0].ended && d.cases[0].stage==='REVIEW' && received.includes('56900000004')){
      const retries=await Promise.all([call('retry-busy','POST'),call('retry-busy','POST')]);
      assert.deepEqual(retries.map(x=>x.status).sort(),[204,409]);
      continue;
    }
    if((!busy || dials.length===2) && dials.length && received.includes('56900000004') && d.calls[0]?.ended && d.cases[0].stage==='REVIEW') {
      assert.ok(d.cases[0].steps.some(s=>s.stage===(busy?'SUPPLIER_CALL_RETRY':'SUPPLIER_CALL') && s.status==='REPLIED'));
      if(!chief || d.cases[0].steps.some(s=>s.stage==='CHIEF_NEXT_ACK'&&s.status==='SENT'))break;
    }
    if(d.calls.length && !d.calls[0].ended){
      const db=new (require('@prisma/client').PrismaClient)();
      const row=await db.voiceCall.findFirst({orderBy:{createdAt:'desc'}});
      const call=row.payload;
      assert.match(call.objective,/No menciones ni solicites cantidades/);
      assert.doesNotMatch(call.objective,/34 unidades/);
      call.endedAt=new Date().toISOString();call.status='completed';
      if(chief)call.summary='Hay disponibilidad en tres días, entre las 9 y las 12.';
      call.transcript=[{role:'user',text:'Tengo disponibilidad para el jueves',timestamp:call.endedAt}];
      call.logs.push({source:'openai',event:'session.closed',timestamp:call.endedAt});
      if(busy && d.calls.length===1){call.status='busy';call.transcript=[];call.logs=[]}
      await db.voiceCall.update({where:{id:row.id},data:{payload:call}});
      await db.$disconnect();
    }
  }
  const final=await (await call('status')).json();
  assert.equal(final.work.required,42);
  assert.equal(final.work.stock,8);
  assert.ok(final.cases[0].steps.some(s=>s.stage===(busy?'SUPPLIER_CALL_RETRY':'SUPPLIER_CALL') && s.status==='REPLIED'));
  if(late)assert.ok(final.cases[0].steps.some(s=>s.stage==='AVAILABILITY_REQUEST'));
  assert.equal((await call('retry-busy','POST')).status,409);
  assert.deepEqual(dials,Array(busy?2:1).fill('+56900000001'));
  if(chief){
    assert.ok(final.finished && !final.qr);
    const evidence=await (await call('report')).json();
    if(direct){
      assert.ok(evidence.some(s=>s.role==='CHIEF_DECISION' && s.text==='3'));
      assert.ok(evidence.some(s=>s.role==='CHIEF_RESULT' && s.text==='4'));
    }else assert.ok(evidence.some(s=>s.role==='CHIEF_CLARIFY' && s.text==='Ambas'));
    assert.ok(!evidence.some(s=>s.text.includes('partido')));
    assert.ok(final.cases[0].steps.some(s=>s.stage==='CHIEF_NEXT_ACK'&&s.status==='SENT'));
    assert.equal(final.cases[0].steps.filter(s=>s.stage==='CHIEF_DECISION').length,1);
    assert.match(final.cases[0].steps.find(s=>s.stage==='CHIEF_DRAFT').detail,/tres días.*Nuevo conteo · 5 unidades.*Faltante neto informado · 2 cajas.*equivalencia en unidades pendiente/s);
    assert.equal(received.filter(n=>n.endsWith('4')).length,direct?5:6);
    const db=new (require('@prisma/client').PrismaClient)();
    assert.equal(fieldRecheck,1);
    assert.deepEqual(evidence.find(s=>s.role==='FIELD_RECHECK').quantity,
      {value:2,unit:'caja',label:'2 cajas',comparable:false});
    assert.ok(!evidence.some(s=>s.role.startsWith('CHIEF_') && s.quantity));
    assert.equal(final.cases[0].owner,'Jefatura');
    assert.equal(await db.actionItem.count({where:{ownerRole:'Adquisiciones'}}),0);
    assert.equal(await db.userProjectRole.count({where:{role:'PROCUREMENT'}}),0);
    assert.equal((await call('pause','POST')).status,204);
    // Reconstruct the previous release's draft locally and check restart recovery.
    const [run]=await db.$queryRaw`SELECT * FROM "PilotRun"`;
    const {tenantId,projectId,constraintId}=run.plan;
    const old=await db.supplyCase.findFirstOrThrow({where:{tenantId,projectId}});
    await db.supplyCase.update({where:{id:old.id},data:{owner:'Adquisiciones'}});
    const task=await db.actionItem.create({data:{tenantId,projectId,constraintId,ownerRole:'Adquisiciones',
      title:'Preparar propuesta interna sin emitir pedido. Conciliar stock y faltante de '+old.material,
      dueDate:'2026-12-20'}});
    const {reconcileClosedDraft}=require('./pilot/portal.cjs');
    const count=received.length;
    await reconcileClosedDraft(db,{...run,enabled:false});
    await reconcileClosedDraft(db,{...run,enabled:false});
    assert.equal((await db.actionItem.findUnique({where:{id:task.id}})).ownerRole,'Jefatura');
    assert.equal(await db.supplyStep.count({where:{stage:'CHIEF_REVIEW'}}),1);
    assert.equal(received.length,count);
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
      assert.equal(received.length,count);
      assert.equal(dials.length,1);
      console.log('PASS reset, clean inactive worksite, retained history and stale requests blocked');
      received.length=0;dials.length=0;fieldRecheck=0;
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
