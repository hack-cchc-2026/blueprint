// Run only inside the disposable QA API container, against a second empty database.
'use strict';
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { options, prepare } = require('./private-supply-setup.cjs');
const { PrismaClient } = require('@destraba/database');
const { SupplyMonitor } = require('./api/dist/automations/supply-monitor');
const { ContactsService } = require('./api/dist/contacts/contacts.service');
const { definition } = require('./api/dist/automations/supply-source');
const bcrypt = require('bcryptjs');

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.DATABASE_URL, 'postgresql://qa:fixture@db:5432/supply_pilot');
  const input = {
    NODE_ENV:'test', DATABASE_URL:process.env.DATABASE_URL, AUTO_SEED_DEMO:'false',
    WA_TRANSPORT:'sim', EMAIL_TRANSPORT:'sim', VOICE_TRANSPORT:'sim',
    SUPPLY_ADMIN_PASSWORD:randomBytes(32).toString('hex'), SUPPLY_RULE:'A2', WA_PROJECT_CODE:'B',
    SUPPLY_PROJECTS_JSON:JSON.stringify([{code:'A',name:'Roble',required:20,stock:5},{code:'B',name:'Alerce'}]),
  };
  for (const [index,role] of ['FIELD_WORKER','WAREHOUSE_KEEPER','SITE_CHIEF','SUPPLIER'].entries())
    input['SUPPLY_' + role + '_PHONE'] = '+569' + String(index+1).padStart(8,'0');
  input.SUPPLY_WHATSAPP_SENDER = input.SUPPLY_SUPPLIER_PHONE;
  const cfg = options(input);
  Object.assign(process.env,input,{ SUPPLY_PILOT:'true' });
  const db = new PrismaClient();
  try {
    const result = await db.$transaction(tx => prepare(tx,cfg), {timeout:45000});
    const [control, target] = result.sites;
    assert.equal(result.projectId,target.projectId);
    assert.equal(result.ruleId,target.rules.A2.id);
    Object.assign(process.env, {SUPPLY_PROJECT_ID:result.projectId, SUPPLY_RULE_ID:result.ruleId,
      SUPPLY_CONSTRAINT_ID:result.constraintId, SUPPLY_PILOT_EXPIRES_AT:new Date(Date.now()+60000).toISOString()});
    const rules = await db.automationRule.findMany();
    assert.equal(rules.length,12);
    assert.ok(rules.every(r => !r.enabled));
    const simulated = {getTransportMode:()=>'sim'};
    const monitor = new SupplyMonitor(db,new ContactsService(db),simulated,simulated);
    const ctx = {tenantId:result.tenantId,tenantRole:'TENANT_ADMIN'};
    // Only exercise authorization. These adapters cannot dial or enqueue a message.
    process.env.VOICE_ALLOWED_DESTINATION = input.SUPPLY_SUPPLIER_PHONE;
    const fakeVoice = {getTransportMode:()=>'real', trialRequired:true, isConfigured:true};
    const fakeChat = {getTransportMode:()=>'real', getStatus:async()=>({
      readyToSend:true, info:{number:input.SUPPLY_WHATSAPP_SENDER.slice(1)},
    })};
    const gate = new SupplyMonitor(db,new ContactsService(db),fakeVoice,fakeChat);
    for(const rule of rules.filter(r=>r.continuous)) {
      const preview = await monitor.preview(ctx,definition(rule));
      assert.equal(preview.length,1);
      if(rule.projectId === control.projectId) {
        assert.equal(preview[0].remaining,15);
        assert.ok(preview[0].participants.every(p=>p.reason));
      } else {
        assert.equal(preview[0].remaining,34);
        assert.ok(preview[0].participants.every(p=>!p.reason));
      }
      await assert.rejects(monitor.arm(ctx,definition(rule)),{status:rule.id===result.ruleId?409:403});
      if (rule.id === result.ruleId) assert.equal((await gate.arm(ctx,definition(rule))).pilot,true);
      else await assert.rejects(gate.arm(ctx,definition(rule)),{status:403});
    }
    for(const [role,password] of Object.entries(cfg.passwords)) {
      const account = await db.user.findUniqueOrThrow({where:{email:role.toLowerCase()+'@piloto.example.test'},
        include:{projectRoles:true}});
      assert.ok(await bcrypt.compare(password,account.passwordHash));
      assert.deepEqual(account.projectRoles.map(r=>[r.projectId,r.role]),[[target.projectId,role]]);
    }
    assert.equal(await db.supplyCase.count(),0);
    assert.equal(await db.voiceCall.count(),0);
    await assert.rejects(db.$transaction(tx=>prepare(tx,cfg)),/ya contiene/);
    console.log('PASS portfolio: two sites, twelve paused rules, six independent accounts and no deliveries');
  } finally { await db.$disconnect(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
