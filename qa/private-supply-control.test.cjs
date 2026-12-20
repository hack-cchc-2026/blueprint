const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkPreview, voiceReadyForTrial, selectRule } = require('./private-supply-control.cjs');

const roles = ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SUPPLIER', 'SITE_CHIEF'];
const env = Object.fromEntries(roles.map((role, i) => ['SUPPLY_' + role + '_PHONE', '+5690000000' + i]));
env.SUPPLY_WHATSAPP_SENDER = env.SUPPLY_SUPPLIER_PHONE;
const item = { remaining: 34, participants: roles.map((role, i) => ({
  role, phone: '••••000' + i, channel: role === 'SUPPLIER' ? 'CALL' : 'WHATSAPP', mode: 'real',
})) };
const data = { mode: 'DRY_RUN', itemsMatched: 1, missionsCreated: 0, supplyPreview: [item] };
const check = (d, e = env) => checkPreview(d, { shortage: 34 }, e, 'real');
test('selects the authorized rule among other sites, refuses different owners, orders and concurrent sends', () => {
  const assignees = {FIELD_WORKER:'w', WAREHOUSE_KEEPER:'s', SITE_CHIEF:'c'};
  const pilot = {ruleId:'two',projectId:'site',trigger:'PO_DELAYED_OR_NO_DISPATCH',rules:{A2:{id:'two'}},assignees};
  const active = {id:'two',projectId:'site',trigger:{type:pilot.trigger},continuous:true,actions:[{params:{assignees}}]};
  const other = {...active,id:'one',projectId:'other'};
  const scope = {SUPPLY_RULE_ID:'two',SUPPLY_RULE:'A2'};
  assert.equal(selectRule([other,active],pilot,scope),active);
  assert.throws(() => selectRule([active,active],pilot,scope));
  assert.throws(() => selectRule([active],pilot,{...scope,SUPPLY_RULE_ID:'one'}));
  assert.throws(() => selectRule([active],{...pilot,projectId:'other'},scope));
  assert.throws(() => selectRule([active],{...pilot,assignees:{...assignees,SITE_CHIEF:'wrong'}},scope));
  const busy = [{...other,enabled:true},active];
  assert.throws(() => selectRule(busy,pilot,scope));
  assert.equal(selectRule(busy,pilot,scope,true),active);
  const preview = {...data,supplyPreview:[{...item,orderId:'order',constraintIds:['need']}]};
  const target = {shortage:34,orderId:'order',constraintId:'need'};
  assert.ok(checkPreview(preview,target,env,'real'));
  for (const patch of [{orderId:'other'},{constraintId:'other'}])
    assert.throws(() => checkPreview(preview,{...target,...patch},env,'real'));
});
test('trial requires Live 1.2 and a ready channel for the exact supplier', () => {
  const source = { ...env, VOICE_ALLOWED_DESTINATION: env.SUPPLY_SUPPLIER_PHONE, VOICE_TRIAL_KEY: 'x'.repeat(32) };
  const status = { transportMode: 'real', canCall: true, configured: true, realtimeModel: 'gpt-live-1.2' };
  assert.equal(voiceReadyForTrial(status, source), true);
  for (const patch of [{ realtimeModel: 'gpt-realtime' }, { realtimeModel: undefined },
    { transportMode: 'sim' }, { configured: false }, { canCall: false }]) {
    assert.equal(voiceReadyForTrial({ ...status, ...patch }, source), false);
  }
  assert.equal(voiceReadyForTrial(status, { ...source, VOICE_ALLOWED_DESTINATION: env.SUPPLY_SITE_CHIEF_PHONE }), false);
  assert.equal(voiceReadyForTrial(status, { ...source, VOICE_TRIAL_KEY: undefined }), false);
});
test('accepts a single shortage and three WhatsApps, caller is not a WhatsApp destination', () => {
  assert.equal(check(data), item);
});
test('rejects a changed sender, mode, alias, channel, extra case, ineligible role or actual dispatch', () => {
  for (const mutate of [
    d => d.supplyPreview.push(item), d => d.missionsCreated++, d => d.mode = 'LIVE',
    d => d.supplyPreview[0].remaining++, d => d.supplyPreview[0].participants.pop(),
    d => d.supplyPreview[0].participants[1].mode = 'sim', d => d.supplyPreview[0].participants[2].channel = 'WHATSAPP',
    d => d.supplyPreview[0].participants[0].phone = '••••0999',
    d => d.supplyPreview[0].participants[3].reason = 'Inactivo',
  ]) {
    const copy = structuredClone(data);
    mutate(copy);
    assert.throws(() => check(copy));
  }
  assert.throws(() => check(data, { ...env, SUPPLY_WHATSAPP_SENDER: env.SUPPLY_SITE_CHIEF_PHONE }));
  assert.throws(() => check(data, { ...env, SUPPLY_SITE_CHIEF_PHONE: env.SUPPLY_SUPPLIER_PHONE }));
});
