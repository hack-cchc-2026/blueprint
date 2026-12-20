'use strict';
const { timingSafeEqual } = require('node:crypto');
const env = process.env;

function authorized(header, key) {
  if (!key || !header) return false;
  const expected = Buffer.from('Bearer ' + key);
  const received = Buffer.from(header);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function nextAction(cases, plan, skipField = false) {
  if (cases.length !== 1) return;
  const [c] = cases;
  if (c.simulated || c.ruleId !== plan.ruleId || c.projectId !== plan.projectId || c.remaining <= 0 ||
      c.constraintIds.length !== 1 || c.constraintIds[0] !== plan.constraintId || c.proposal ||
      c.steps.some(s => s.channel === 'CALL' ||
        ['SAFETY','CORRECTION','UNKNOWN','FAILED','OPT_OUT'].includes(s.status))) return;
  const crew = skipField ? ['WAREHOUSE_KEEPER'] : ['FIELD_WORKER','WAREHOUSE_KEEPER'];
  if (!crew.every(role =>
    c.steps.some(s => s.stage === role && s.status === 'REPLIED' && s.evidence) &&
    c.steps.some(s=>s.stage===role+'_ACK' && ['SENT','DELIVERED'].includes(s.status)))) return;
  if (!skipField && c.stage === 'REVIEW' && !c.missionId &&
      c.steps.some(s => s.stage === 'REPORT_REVIEW' && ['SENT','DELIVERED'].includes(s.status)) &&
      !c.steps.some(s => s.stage === 'AVAILABILITY_REQUEST')) return 'availability';
  if (c.stage === 'CONTACT_SUPPLIER' && c.trialReady && c.missionId) return 'call';
}

function decisionComplete(steps) {
  return steps.some(s=>s.stage==='CHIEF_PLAN' && s.status==='NO_REPLY') ||
    steps.some(s=>['CHIEF_PLAN','CHIEF_NEXT'].includes(s.stage) &&
    ['STOCK','FIELD','BOTH','DRAFT','PAUSE','MANUAL'].includes(s.status) && steps.some(a=>
      a.stage===s.stage+'_ACK' && ['SENT','DELIVERED'].includes(a.status)));
}

// Reconcile only the old, completed demo handoff. Preserve the original
// draft and all messages. No worker, scheduler or provider is invoked here.
async function reconcileClosedDraft(db, run) {
  if (!run?.stopped || !run.claimed || run.enabled || env.SUPPLY_ISOLATE_RUN !== 'true') return;
  const { tenantId, projectId, ruleId, constraintId } = run.plan;
  if (!tenantId || !projectId || !ruleId || !constraintId || projectId !== env.SUPPLY_PROJECT_ID) return;
  const scope = { tenantId, projectId };
  const { draftForReview } = require('../api/dist/automations/supply-chief');
  return db.$transaction(async tx => {
    const cases = await tx.supplyCase.findMany({where:{...scope,ruleId,stage:'REVIEW',owner:'Adquisiciones',
      constraintIds:{equals:[constraintId]},steps:{some:{stage:'CHIEF_DRAFT',status:'DRAFT',channel:'INTERNAL'}}},
      include:{steps:true},take:2});
    const [c] = cases;
    if (cases.length!==1 || c.caseKey.startsWith('sim/') || !decisionComplete(c.steps)) return;
    const tasks = await tx.actionItem.findMany({where:{...scope,constraintId,ownerRole:'Adquisiciones',status:'PENDING',
      title:'Preparar propuesta interna sin emitir pedido. Conciliar stock y faltante de '+c.material},take:2});
    if (tasks.length!==1) return;
    const task = tasks[0];
    const changed = await tx.actionItem.updateMany({where:{...scope,id:task.id,updatedAt:task.updatedAt,
      ownerRole:'Adquisiciones',status:'PENDING'},data:{ownerRole:'Jefatura'}});
    if (!changed.count) return;
    const detail = 'Revisión reasignada a Jefatura. '+draftForReview(c);
    await tx.supplyCase.update({where:{id:c.id,updatedAt:c.updatedAt},data:{owner:'Jefatura',detail}});
    await tx.supplyStep.create({data:{...scope,caseId:c.id,stage:'CHIEF_REVIEW',channel:'INTERNAL',
      status:'DRAFT',detail}});
  });
}

async function ensureRunTable(db) {
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS "PilotRun" (
    id boolean PRIMARY KEY DEFAULT TRUE CHECK(id), plan jsonb NOT NULL, stopped boolean DEFAULT FALSE,
    claimed boolean DEFAULT FALSE, created timestamptz DEFAULT now())`;
}

async function provision(db,cfg) {
  const { prepare } = require('../qa/private-supply-setup.cjs');
  await ensureRunTable(db);
  await db.$transaction(async tx => {
    const p = await prepare(tx,cfg);
    await tx.$executeRaw`INSERT INTO "PilotRun"(plan) VALUES (${JSON.stringify(p)}::jsonb)`;
  },{timeout:60000});
}

function resetAllowed(state) {
  if (!state.closed && !state.finished) return false;
  if (state.calls.some(c=>!c.ended)) return false;
  if (state.claimed && !state.calls.length) return false;
  return !state.cases.some(c=>c.steps.some(s=>['SAFETY','OPT_OUT','UNKNOWN','SENDING','QUEUED','PENDING'].includes(s.status)));
}

function matchesRun(plan, cases) {
  const [c] = cases;
  return plan && cases.length === 1 && c.id && !c.simulated && c.ruleId === plan.ruleId &&
    c.projectId === plan.projectId && c.constraintIds.length === 1 && c.constraintIds[0] === plan.constraintId;
}

// Voice history can include other projects. Only expose turns from this
// round's supplier attempts, without the call payload, phone numbers or logs.
async function supplierTranscripts(db, plan, cases, phone, calls) {
  const result = new Map();
  if (!phone || !calls.length || !matchesRun(plan, cases)) return result;
  const steps = await db.supplyStep.findMany({
    where: {tenantId:plan.tenantId, projectId:plan.projectId, caseId:cases[0].id, channel:'CALL',
      destination:phone, stage:{in:['SUPPLIER_CALL','SUPPLIER_CALL_RETRY']}},
    select: {providerJobId:true},
  });
  for (const call of calls) {
    if (!call.id || !steps.some(s => s.providerJobId === call.id) || call.tenantId !== plan.tenantId ||
        call.projectId !== plan.projectId || call.to !== phone || call.direction !== 'outbound' ||
        call.transportMode !== 'real' || !call.trial) continue;
    result.set(call.id, call.transcript
      .filter(t => ['assistant','user'].includes(t.role) && t.text.trim())
      .map(({role,text}) => ({role,text:text.trim()})));
  }
  return result;
}

// Only completed outbound jobs have a WhatsApp site event. Never rebuild the
// body from current stock, templates or a step's internal description.
async function sentMessages(db, plan, cases, contacts) {
  const result = new Map();
  const [c] = cases;
  if (!matchesRun(plan, cases)) return result;
  const scope = {tenantId:plan.tenantId, projectId:plan.projectId};
  const steps = await db.supplyStep.findMany({
    where:{...scope, caseId:c.id, channel:'WHATSAPP'},
    select:{id:true, stage:true, destination:true, providerJobId:true},
  });
  if (!steps.length) return result;
  const events = await db.siteEvent.findMany({
    where:{...scope, channel:'WHATSAPP_DM', extractedJson:{path:['direction'],equals:'outbound'},
      OR:steps.flatMap(s=>[
        {extractedJson:{path:['supplyStepId'],equals:s.id}},
        // Jobs sent before the step ID was included in the event.
        ...(/^\d+$/.test(s.providerJobId) ? [{externalId:{endsWith:'_'+s.providerJobId}}] : []),
      ])},
    select:{externalId:true, extractedJson:true, rawText:true, capturedAt:true},
  });
  for (const step of steps) {
    const role = step.stage.startsWith('FIELD_') ? 'FIELD_WORKER'
      : step.stage.startsWith('WAREHOUSE_') ? 'WAREHOUSE_KEEPER'
      : step.stage.startsWith('CHIEF_') || step.stage === 'REPORT_REVIEW' ? 'SITE_CHIEF' : null;
    if (!role || !step.destination || contacts[role]?.phone !== step.destination) continue;
    const matches = events.filter(event => {
      const meta = event.extractedJson;
      if (meta?.direction !== 'outbound' || '+'+meta.to !== step.destination || meta.simulated) return false;
      if (meta.supplyStepId) return meta.supplyStepId === step.id;
      const jobId = /^out_[^_]+_(\d+)$/.exec(event.externalId)?.[1];
      return !!jobId && jobId === step.providerJobId;
    });
    if (matches.length !== 1) continue;
    const [event] = matches;
    result.set(step.stage, {text:event.rawText, at:event.capturedAt, delivered:event.extractedJson.delivered === true});
  }
  return result;
}

async function attach(app, pauseTraffic, rounds, reload) {
  const { fixtureOptions } = require('../qa/private-supply-setup.cjs');
  const service = (path, name) => app.get(require('../api/dist/' + path)[name]);
  const db = service('prisma/prisma.service','PrismaService');
  const rules = service('automations/automations.service','AutomationsService');
  const monitor = service('automations/supply-monitor','SupplyMonitor');
  const voice = service('voice/voice.service','VoiceService');
  const wa = service('whatsapp/whatsapp.service','WhatsappService');
  const config = fixtureOptions(env);
  const contacts = config.people;
  const site = config.projects.find(p=>p.code===config.projectCode);
  const {chiefEnabled,chiefQuestions,reportQuestions} = require('../api/dist/automations/supply-chief');
  const skipField = env.SUPPLY_SKIP_FIELD === 'true';
  const followup = chiefEnabled();
  env.SUPPLY_WAREHOUSE_KEEPER_NAME = contacts.WAREHOUSE_KEEPER.name;
  const people = {chief:contacts.SITE_CHIEF.name+' · Jefatura',store:contacts.WAREHOUSE_KEEPER.name+' · Bodega', supplier:contacts.SUPPLIER.name+' · Proveedor'};
  if (!skipField) {
    env.SUPPLY_FIELD_WORKER_NAME = contacts.FIELD_WORKER.name;
    people.field = contacts.FIELD_WORKER.name+' · Terreno';
  }
  const visibleStep = s => !skipField || !s.stage.startsWith('FIELD_');
  const expires = env.SUPPLY_PILOT_EXPIRES_AT;
  const expired = () => Date.now() >= Date.parse(expires);
  const key = env.VOICE_TRIAL_KEY;
  const voiceReady = voice.isConfigured && voice.liveModel === 'gpt-live-1.2' && voice.trialRequired;
  const runId = env.SUPPLY_PROJECT_ID;
  await ensureRunTable(db);
  async function read() {
    const [run] = await db.$queryRaw`SELECT * FROM "PilotRun"`;
    if (!run) return null;
    const p = run.plan;
    if (p.projectId !== env.SUPPLY_PROJECT_ID || p.tenantSlug !== env.WA_DEFAULT_TENANT_SLUG) throw Error('Scope');
    env.SUPPLY_RULE_ID = p.ruleId;
    env.SUPPLY_CONSTRAINT_ID = p.constraintId;
    const user = await db.user.findFirstOrThrow({where:{tenantId:p.tenantId,email:p.adminEmail},
      include:{membership:true,projectRoles:true,tenant:true}});
    if (user.membership?.role !== 'TENANT_ADMIN') throw Error('Admin');
    const ctx = {tenantId:p.tenantId, tenantSlug:p.tenantSlug,tenantName:user.tenant.name,
      userId:user.id, email:user.email, fullName:user.fullName, tenantRole:user.membership.role,
      rolesVersion:user.membership.rolesVersion, projectRoles:user.projectRoles};
    const rule = await db.automationRule.findFirstOrThrow({where:{id:p.ruleId,projectId:p.projectId,tenantId:p.tenantId}});
    return {...run,ctx,enabled:rule.enabled};
  }
  async function device() {
    const state = await wa.getStatus({tenantSlug:env.WA_DEFAULT_TENANT_SLUG,tenantRole:'TENANT_ADMIN'});
    const connected = state.transportMode === 'real' && state.readyToSend &&
      state.info?.number === env.SUPPLY_WHATSAPP_SENDER.slice(1);
    return {connected:!!connected, status:state.status, qr:state.qrDataUrl};
  }
  async function start() {
    if (expired() || !voiceReady || !(await device()).connected) throw Error('Channels');
    let run = await read();
    if (!run) {
      const cfg = fixtureOptions(env);
      cfg.projectId = env.SUPPLY_PROJECT_ID;
      await provision(db,cfg);
      run = await read();
    }
    if (run.stopped || expired()) throw Error('Closed');
    if (run.enabled) return;
    const v = await voice.getStatus(run.ctx,key);
    if (!v.canCall || v.transportMode !== 'real' || v.recentCalls.length ||
        await db.supplyCase.count({where:{projectId:run.plan.projectId}})) throw Error('Used');
    await rules.updateRule(run.ctx,run.plan.ruleId,{enabled:true});
  }
  async function pause(run) {
    if (run) {
      await db.$executeRaw`UPDATE "PilotRun" SET stopped=TRUE WHERE id`;
      if (run.enabled) await rules.updateRule(run.ctx,run.plan.ruleId,{enabled:false});
    }
    clearInterval(timer);
    clearTimeout(cutoff);
    pauseTraffic();
  }
  async function retryBusy() {
    const run = await read();
    if (expired() || !run?.claimed || run.stopped || !run.enabled || !voiceReady) throw Error('Closed');
    await monitor.retryBusy(run.ctx,key);
  }
  async function tick() {
    const run = await read();
    if (expired() || run?.stopped) return pause(run);
    if (!run?.enabled) return;
    if (run.claimed) {
      if (followup && await decisionRecorded(run.plan)) await pause(run);
      return;
    }
    const {ctx,plan} = run;
    const cases = await monitor.list(ctx,plan.projectId);
    const action = nextAction(cases,plan,skipField);
    if (skipField && !action && cases.length === 1 && cases[0].stage === 'REVIEW' &&
        !cases[0].steps.some(s=>['SENDING','PENDING','QUEUED'].includes(s.status))) return pause(run);
    if (!action || !(await device()).connected) return;
    if (action === 'availability') {
      // The last receipt can be visible before the scheduler releases this case.
      const ready = await db.supplyCase.count({where:{id:cases[0].id,ruleId:plan.ruleId,
        stage:'REVIEW',missionId:null,leaseUntil:null}});
      if (!ready) return;
      return monitor.requestAvailability(ctx,cases[0].id,key,{});
    }
    // Never retry an uncertain provider submission, including across restarts.
    // Let the scheduler release its lease before consuming the one-shot claim.
    // Reserve the next few seconds for the operator trial in the same transaction.
    const won = await db.$transaction(async tx => {
      const slot = await tx.supplyCase.updateMany({where:{id:cases[0].id,projectId:plan.projectId,
        ruleId:plan.ruleId,missionId:cases[0].missionId,stage:'CONTACT_SUPPLIER',leaseUntil:null,
        mission:{status:'TRIAL_READY'},steps:{none:{channel:'CALL'}}},
        data:{nextCheckAt:new Date(Date.now()+30000)}});
      if (!slot.count) return 0;
      return tx.$executeRaw`UPDATE "PilotRun" SET claimed=TRUE WHERE id AND NOT stopped AND NOT claimed`;
    });
    if (won && !expired()) await monitor.trial(ctx,cases[0].missionId,key,{});
  }
  let busy = false;
  let switching = false;
  let timer, cutoff;
  let warning = false;
  async function exclusive(fn) {
    if (busy || switching) return false;
    busy = true;
    try { await fn(); return true; } finally { busy = false; }
  }
  const initial = await read();
  if (followup) await reconcileClosedDraft(db, initial);
  const active = !expired() && !initial?.stopped;
  // A completed round keeps its device but has no permission to send.
  async function decisionRecorded(plan) {
    const steps = await db.supplyStep.findMany({where:{tenantId:plan.tenantId,projectId:plan.projectId,
      coordination:{ruleId:plan.ruleId,constraintIds:{equals:[plan.constraintId]}},
      stage:{in:['CHIEF_PLAN','CHIEF_NEXT','CHIEF_PLAN_ACK','CHIEF_NEXT_ACK']}},
      select:{stage:true,status:true}});
    return decisionComplete(steps);
  }
  const completed = active && followup && initial?.claimed && await decisionRecorded(initial.plan);
  env.WA_PENDING_REPLIES = '';
  if (active && !completed && initial?.enabled && (followup || !initial.claimed)) {
    const pending = await db.supplyStep.findMany({where:{
      tenantId:initial.plan.tenantId, projectId:initial.plan.projectId, channel:'WHATSAPP',
      stage:{in:[...(skipField ? [] : ['FIELD_WORKER','FIELD_CLARIFY','FIELD_CLARIFY_2']),'WAREHOUSE_KEEPER','WAREHOUSE_CLARIFY','WAREHOUSE_CLARIFY_2',...(followup ? chiefQuestions : [])]}, status:{in:['SENT','DELIVERED']},
      reference:{not:null}, deadline:{gt:new Date()},
      coordination:{ruleId:initial.plan.ruleId,stage:{in:['CHECK_STOCK','REVIEW']},...(!followup && {missionId:null})}
    },select:{destination:true}});
    env.WA_PENDING_REPLIES = pending.map(s=>s.destination?.replace(/^\+/, '')).filter(Boolean).join(',');
  }
  if (!active || completed) await pause(initial);
  else {
    timer = setInterval(() => {
      if (!busy) exclusive(tick).catch(e => {
        warning = true;
        console.warn('Seguimiento pendiente',e.name,e.code);
      });
    },1000);
    timer.unref();
    cutoff = setTimeout(pauseTraffic,Math.max(0,Date.parse(expires)-Date.now())).unref();
  }
  // Operator-only report. Read just the responses associated with this run.
  // Do not expose unrelated chats, the device session or provider credentials.
  async function report() {
    const run = await read();
    if (!run) throw Error('No run');
    const {plan,ctx} = run;
    const cases = await monitor.list(ctx,plan.projectId);
    if (cases.length!==1 || cases[0].simulated || cases[0].ruleId !== plan.ruleId ||
        cases[0].constraintIds.length!==1 || cases[0].constraintIds[0]!==plan.constraintId)
      throw Error('Scope');
    const replies = cases[0].steps.filter(s=>visibleStep(s) && s.status==='REPLIED' && s.evidence &&
      ['FIELD_WORKER','FIELD_CLARIFY','FIELD_CLARIFY_2','WAREHOUSE_KEEPER','WAREHOUSE_CLARIFY','WAREHOUSE_CLARIFY_2','SUPPLIER_CALL','SUPPLIER_CALL_RETRY',...reportQuestions].includes(s.stage));
    const { readQuantity } = require('../api/dist/automations/supply-quantity');
    return replies.map(s=>({role:s.stage,text:s.evidence.slice(0,2000),
      quantity:/^(FIELD|WAREHOUSE)_/.test(s.stage) ? readQuantity(s.evidence,cases[0].unit) : undefined}));
  }
  // The isolated round has a single baseline task. Keep its original dates
  // across restarts, even when today's preview would start on another day.
  let savedWork;
  async function workPlan(plan) {
    if (!plan) return {name:site.name,material:config.material,task:config.task,unit:'unidad',
      required:site.required ?? config.required,stock:site.stock ?? config.stock,
      schedule:{wbs:config.wbs,start:config.date,durationDays:config.durationDays}};
    if (savedWork) return savedWork;
    const scope = {tenantId:plan.tenantId,projectId:plan.projectId};
    const row = await db.planningConstraint.findFirstOrThrow({
      where:{...scope,id:plan.constraintId},
      select:{wbsCode:true,taskName:true,materialName:true,unit:true,project:{select:{name:true}}},
    });
    const task = await db.ganttTask.findFirst({
      where:{...scope,wbsCode:row.wbsCode,planVersion:{versionNumber:1,kind:'BASE'}},
      select:{durationDays:true,plannedStart:true,planVersion:{select:{startDate:true}}},
    });
    const start = task?.plannedStart ?? task?.planVersion.startDate;
    savedWork = {name:row.project.name,material:row.materialName,task:row.taskName,unit:row.unit,
      required:plan.required,stock:plan.stock,
      ...(start && {schedule:{wbs:row.wbsCode,start,durationDays:task.durationDays}})};
    return savedWork;
  }
  async function status(includeTranscript = false) {
    const run = await read();
    const closed = expired() || !!run?.stopped;
    const cases = run ? await monitor.list(run.ctx,run.plan.projectId) : [];
    const sent = await sentMessages(db, run?.plan, cases, contacts);
    const finished=!!((skipField && run?.stopped) || (run?.claimed && (!followup || cases.some(c=>decisionComplete(c.steps)))));
    const state = await device();
    if (closed || finished) state.qr = null;
    const calls = run ? (await voice.getStatus(run.ctx,key)).recentCalls : [];
    const transcripts = includeTranscript
      ? await supplierTranscripts(db, run?.plan, cases, contacts.SUPPLIER.phone, calls)
      : undefined;
    const work = await workPlan(run?.plan);
    const snapshot = {...state,runId,work,people,skipField,followup,finished,sender:env.SUPPLY_WHATSAPP_SENDER.slice(-4),expires,closed,voiceReady,model:voice.liveModel,warning,created:run?.created,
      enabled:!!run?.enabled && !closed,claimed:!!run?.claimed,
      cases:cases.map(c => ({stage:c.stage,owner:c.owner,steps:c.steps.filter(visibleStep).map(s=>({stage:s.stage.split('/')[0],
        status:s.status,channel:s.channel,at:s.createdAt,evidence:!!s.evidence,
        ...(s.channel==='WHATSAPP' && sent.has(s.stage) && {message:sent.get(s.stage)}),
        ...(s.channel==='INTERNAL' && s.stage.startsWith('CHIEF_') && {detail:s.detail})}))})),
      calls:calls.map(c=>({status:c.status,provider:!!c.callSid,stream:!!c.streamSid,
        connectedAt:c.logs.find(l=>l.event==='stream.start')?.timestamp,transcript:transcripts?.get(c.id),
        audioIn:c.logs.some(l=>l.event==='audio.received'),audioOut:c.logs.some(l=>l.event==='audio.sent'),
        summary:c.endedAt?c.summary?.slice(0,500):undefined,reply:c.transcript.some(t=>t.role==='user' && t.text?.trim()),at:c.createdAt,ended:c.endedAt}))};
    return {...snapshot, hasPrevious:!!rounds.hasPrevious, canReset:!!rounds.reset && resetAllowed({...snapshot,cases})};
  }
  async function reset() {
    const data=await status();
    if(!data.canReset)throw Error('Active or unsafe');
    const replies=data.cases.length ? await report() : [];
    await pause(await read());
    const snapshot=data.cases.length ? {data:{...data,closed:true,enabled:false,canReset:false,qr:null,connected:false},replies} : null;
    await rounds.reset(runId,snapshot);
    switching=true;
  }
  const http = app.getHttpAdapter().getInstance();
  http.disable('x-powered-by');
  http.use(async (req,res,next) => {
    res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"});
    if (req.method === 'POST' && /^\/api\/v1\/voice\/(incoming|callback)$/.test(req.path) &&
        /^call_[a-f0-9-]{36}$/.test(req.query.contextId)) return next();
    if (req.method === 'GET' && req.path === '/health') return res.json({ok:true});
    if (req.path === '/') return res.sendStatus(404);
    if (!authorized(req.headers.authorization,env.PILOT_OPERATOR_KEY)) return res.sendStatus(401);
    try {
      if (switching) return res.sendStatus(409);
      if (req.method === 'GET' && req.path === '/previous') {
        const snapshot = await rounds.previous?.();
        return snapshot ? res.json(snapshot) : res.sendStatus(404);
      }
      if (req.method === 'GET' && req.path === '/report') return res.json(await report());
      if (req.method === 'GET' && req.path === '/status') return res.json(await status(true));
      if (req.method !== 'POST' || !['/start','/pause','/retry-busy','/reset'].includes(req.path)) return res.sendStatus(404);
      // Stale tabs and retries must never operate on the following round.
      if (rounds.reset && req.headers['x-demo-run']!==runId) return res.sendStatus(409);
      const commands={'/start':start,'/pause':async()=>pause(await read()),'/retry-busy':retryBusy,'/reset':reset};
      const ok = await exclusive(commands[req.path]);
      if (ok && switching) setImmediate(reload);
      return res.sendStatus(ok ? 204 : 409);
    } catch (e) {
      console.error('Operación rechazada',req.path,e.name,e.code,e.stack?.split('\n').find(l=>l.includes('at ') && l.includes('/pilot/')));
      return res.sendStatus(409);
    }
  });
  return {active:active && !completed && (followup || !initial?.claimed),
    dispose(){clearInterval(timer);clearTimeout(cutoff)}};
}
module.exports = {attach,provision,sentMessages,supplierTranscripts,resetAllowed,authorized,nextAction,decisionComplete,reconcileClosedDraft};
