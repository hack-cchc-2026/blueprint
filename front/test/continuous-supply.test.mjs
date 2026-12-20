import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundle } from '../scripts/assistant-bundle.mjs';

const supply = await bundle('../lib/supply');
const admin = { tenantRole: 'TENANT_ADMIN', projectRoles: [] };
const member = role => ({ tenantRole: 'MEMBER', projectRoles:[{projectId:'A',role}] });

test('continuous coordination is opt-in, site-specific and has exactly one call', () => {
  const rule = supply.supplyPreset('A');
  assert.equal(rule.projectId,'A');
  assert.equal(rule.continuous,true);
  assert.equal(rule.enabled,false);
  assert.equal(rule.respectWorkingHours,true);
  assert.equal(rule.trigger.type,'WEEKLY_PLAN_SHORTAGE');
  assert.equal(rule.actions.length,1);
  const [action] = rule.actions;
  assert.equal(action.type,'AGENTIC_CONTACT_MISSION');
  assert.equal(action.params.notifyChief,false);
  assert.equal(action.params.targetMode,'PO_SUPPLIER_MATCH');
  assert.deepEqual(action.params.channelLadder,['CALL','ESCALATE_INTERNAL']);
});

test('site admins can schedule in their own site, reporting requires company privileges', () => {
  assert.equal(supply.canSchedule(admin,null),false);
  assert.equal(supply.canSchedule(admin,'A'),true);
  assert.equal(supply.canSchedule(member('SITE_ADMIN'),'A'),true);
  assert.equal(supply.canSchedule(member('SITE_ADMIN'),'B'),false);
  for (const role of ['SITE_CHIEF','WAREHOUSE_KEEPER','FIELD_WORKER','AUDITOR_ITO']) {
    assert.equal(supply.canSchedule(member(role),'A'),false);
  }
  const rule = supply.supplyPreset('A');
  rule.actions[0].params.notifyChief = true;
  assert.equal(supply.canManageSupply(member('SITE_ADMIN'),rule),false);
  assert.equal(supply.canManageSupply({...admin,tenantRole:'OPERATIONS_MANAGER'},rule),true);
});

test('commitment drafts ignore cancelled, foreign, unrelated and ambiguous proposals', () => {
  const item = {projectId:'A',constraintIds:['material-1'],stage:'VALIDATE_COMMITMENT',
    proposal:{promisedDate:'2026-12-21',evidence:'Entrega de 15 unidades',quantity:'15',time:'09:00'}};
  const ignored = [{...item,stage:'CANCELLED'},{...item,projectId:'B'},{...item,constraintIds:['material-2']}];
  assert.equal(supply.proposalFor(ignored,'A','material-1'),undefined);
  assert.deepEqual(supply.proposalFor([...ignored,item],'A','material-1'),item.proposal);
  assert.equal(supply.proposalFor([{...item,simulated:true}],'A','material-1').simulated,true);
  assert.equal(supply.proposalFor([item,item],'A','material-1'),undefined);
});

test('simulated date and evidence stay out of human commitment fields', () => {
  const proposal = {promisedDate:'2026-12-28',evidence:'Llega a obra',time:'10:00',quantity:'10'};
  assert.deepEqual(supply.commitmentFields(proposal),{date:'2026-12-28',evidence:'Llega a obra'});
  assert.deepEqual(supply.commitmentFields({...proposal,simulated:true}),{date:'',evidence:''});
  assert.deepEqual(supply.commitmentFields(null),{date:'',evidence:''});
});

test('manual receipt verification requires a pending verification and the correct site role', () => {
  const item = { projectId:'A', stage:'VERIFY', needsReceiptVerification:true, constraintIds:['row'] };
  const chief = member('SITE_CHIEF');
  assert.equal(supply.canVerifyReceipt(chief,item),true);
  assert.equal(supply.canVerifyReceipt(member('SITE_ADMIN'),{...item,constraintIds:[]}),true);
  for (const changes of [{stage:'CLOSED'},{projectId:'B'},{needsReceiptVerification:false},{needsReceiptVerification:undefined}]) {
    assert.equal(supply.canVerifyReceipt(chief,{...item,...changes}),false);
  }
  for (const user of [admin,member('FIELD_WORKER'),member('WAREHOUSE_KEEPER'),member('AUDITOR_ITO')]) {
    assert.equal(supply.canVerifyReceipt(user,item),false);
  }
});

test('a change of hours, sender, mode or participant invalidates activation approval', () => {
  const preview = {project:{id:'p',workingHoursJson:{start:'08:00'}},catalog:{modes:{CALL:'sim',WHATSAPP:'sim'},senders:{CALL:'••1111'}},
    run:{itemsMatched:1,supplyPreview:[{participants:[{phone:'••2222'}]}]}};
  assert.equal(supply.samePreview(preview,structuredClone(preview)),true);
  for (const change of [
    p => p.catalog.modes.CALL = 'real', p => p.catalog.senders.CALL = '••3333',
    p => p.run.supplyPreview[0].participants[0].phone = '••4444', p => p.run.itemsMatched = 2,
    p => p.project.workingHoursJson.start = '10:00',
  ]) {
    const changed = structuredClone(preview);
    change(changed);
    assert.equal(supply.samePreview(preview,changed),false);
  }
});

test('chief notifications remain separate from replies and voice transcripts', () => {
  const att = {channel:'WHATSAPP',channelLabel:'WhatsApp'};
  for (const [status,expected] of [
    ['REPORT_SENT',/enviado al jefe/],['REPORT_SIMULATED',/simulado al jefe/],
    ['REPORT_FAILED',/Falló/],['REPORT_UNKNOWN',/sin confirmación/],
  ]) assert.match(supply.attemptText({...att,status}),expected);
  assert.match(supply.pendingMessage({status:'WAITING_REPLY',attempts:[{...att,status:'PENDING'}]}),/envío/);
  assert.equal(supply.pendingMessage({status:'CANCELLED',attempts:[{...att,status:'PENDING'}]}),undefined);
  assert.equal(supply.maskPhone('+56 9 0000 0019'),'••0019');
});
