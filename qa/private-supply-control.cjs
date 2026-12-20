// Operator commands for the loopback-only private instance. No provider client, no retry.
'use strict';
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');
const root = resolve(__dirname, '../.dev-data/piloto-obra');
const file = name => readFileSync(resolve(root, name), 'utf8');
const ensure = (condition, message) => { if (!condition) throw new Error(message); };
const participants = ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SUPPLIER', 'SITE_CHIEF'];
const phone = (env, role) => env['SUPPLY_' + role + '_PHONE'];
const suffix = value => '••••' + value.slice(-4);

// A stale API build must not start the WhatsApp sequence or place the trial call.
function voiceReadyForTrial(voice, env) {
  return voice.transportMode === 'real' && voice.canCall === true && voice.configured === true &&
    voice.realtimeModel === 'gpt-live-1.2' && !!env.VOICE_ALLOWED_DESTINATION &&
    env.VOICE_ALLOWED_DESTINATION === phone(env, 'SUPPLIER') && env.VOICE_TRIAL_KEY?.length >= 32;
}

function checkPreview(data, pilot, env, mode) {
  ensure(data.mode === 'DRY_RUN' && data.itemsMatched === 1 && data.supplyPreview?.length === 1 &&
    data.missionsCreated === 0, 'Vista previa ambigua.');
  const [item] = data.supplyPreview;
  if (pilot.constraintId) ensure(item.constraintIds?.length === 1 && item.constraintIds[0] === pilot.constraintId &&
    item.orderId === pilot.orderId, 'La orden o el faltante cambió.');
  ensure(item.remaining === pilot.shortage && item.participants.length === 4, 'Revisar saldo o participantes.');
  const targets = participants.map(role => phone(env, role));
  ensure(new Set(targets).size === 4 && targets.every(t => /^\+569\d{8}$/.test(t)) &&
    env.SUPPLY_WHATSAPP_SENDER === phone(env, 'SUPPLIER'), 'Verifica destinatarios y emisor.');
  for (const role of participants) {
    const p = item.participants.find(p => p.role === role);
    ensure(p && !p.reason && p.phone === suffix(phone(env, role)) && p.mode === mode &&
      p.channel === (role === 'SUPPLIER' ? 'CALL' : 'WHATSAPP'), 'Verifica el contacto ' + role);
  }
  return item;
}

function selectRule(rules, pilot, env, inspectOnly = false) {
  const matches = rules.filter(r => r.id === pilot.ruleId && r.projectId === pilot.projectId && r.continuous);
  ensure(matches.length === 1, 'La regla elegida no está disponible en esta obra.');
  const [rule] = matches;
  // Always allow status and emergency pause, including older installations.
  if (inspectOnly) return rule;
  ensure(env.SUPPLY_RULE_ID === pilot.ruleId && pilot.rules?.[env.SUPPLY_RULE || 'A1']?.id === pilot.ruleId &&
    rule.trigger.type === pilot.trigger && ['WEEKLY_PLAN_SHORTAGE','PO_DELAYED_OR_NO_DISPATCH'].includes(pilot.trigger),
    'La regla no coincide con el alcance privado.');
  ensure(!rules.some(r => r.id !== rule.id && r.enabled), 'Pausa las otras reglas antes de iniciar el ensayo.');
  const assigned = rule.actions[0]?.params.assignees;
  ensure(['FIELD_WORKER','WAREHOUSE_KEEPER','SITE_CHIEF'].every(role =>
    !!pilot.assignees?.[role] && assigned?.[role] === pilot.assignees[role]), 'Cambió un titular del ensayo.');
  return rule;
}

async function main(command) {
  ensure(['preview', 'status', 'watch', 'activate', 'availability', 'trial-call', 'pause'].includes(command),
    'Comandos disponibles: preview, status, watch, activate, availability, trial-call, pause.');
  const pilot = JSON.parse(file('case.json'));
  const env = parseEnv(['setup.env', 'contacts.env', 'scope.env', 'channels.env'].map(file).join('\n'));
  ensure(env.SUPPLY_PROJECT_ID === pilot.projectId && env.SUPPLY_CONSTRAINT_ID === pilot.constraintId &&
    env.WA_PROJECT_CODE === pilot.projectCode && env.WA_DEFAULT_TENANT_SLUG === pilot.tenantSlug,
    'La obra no coincide con el alcance privado.');
  const id = pilot.ruleId;
  let token;
  async function api(path, body, method = body ? 'POST' : 'GET', key = false) {
    const response = await fetch('http://127.0.0.1:55341/api/v1/' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }),
        ...(key && env.VOICE_TRIAL_KEY && { 'x-voice-trial-key': env.VOICE_TRIAL_KEY }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    ensure(response.ok, method + ' ' + path.split('?')[0] + ' HTTP ' + response.status + '. Revisa el estado antes de actuar.');
    return response.json();
  }
  const login = await api('auth/login', { email: env.SUPPLY_ADMIN_EMAIL, password: env.SUPPLY_ADMIN_PASSWORD });
  token = login.accessToken;
  ensure(token && login.user.tenant.id === pilot.tenantId && login.user.tenantRole === 'TENANT_ADMIN', 'Revisa administración del piloto.');
  const rules = await api('automations');
  const rule = selectRule(rules, pilot, env, ['pause','status','watch'].includes(command));
  if (command === 'pause') {
    if (rule.enabled) await api('automations/' + id, { enabled: false }, 'PATCH');
    console.log('Regla pausada.');
    return;
  }
  const state = () => Promise.all([
    api('voice/status', undefined, 'GET', true), api('whatsapp/status'),
    api('automations/supply?projectId=' + pilot.projectId),
  ]);
  if (command === 'watch') {
    const end = Math.min(Date.parse(env.SUPPLY_PILOT_EXPIRES_AT),Date.now() + 10 * 60000);
    let previous;
    while (Date.now() < end) {
      const [voice, wa, cases] = await state();
      const value = JSON.stringify({
        connected: wa.status, cases: cases.map(c => ({ stage: c.stage, ready: c.trialReady, remaining: c.remaining,
          steps: c.steps.map(s => [s.stage, s.status]) })),
        calls: voice.recentCalls.map(c => ({ status: c.status, provider: !!c.callSid,
          received: c.logs?.some(l => l.event === 'audio.received'), sent: c.logs?.some(l => l.event === 'audio.sent'),
          answered: c.transcript?.some(t => t.role === 'user' && t.text?.trim()), ended: !!c.endedAt })),
      });
      if (previous !== value) console.log(new Date().toISOString(), value);
      previous = value;
      if (cases.some(c => c.trialReady || (c.stage !== 'CONTACT_SUPPLIER' && c.steps.some(s => s.stage.startsWith('REPORT_') &&
        !['PENDING', 'SENDING', 'QUEUED'].includes(s.status))))) break;
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
    return;
  }
  const [voice, wa, cases] = await state();
  const mode = voice.transportMode;
  const senderMatches = wa.transportMode === 'real' && wa.readyToSend === true &&
    '+' + wa.info?.number?.replace(/\D/g, '') === env.SUPPLY_WHATSAPP_SENDER;
  const voiceReady = voiceReadyForTrial(voice, env);
  console.log({ enabled: rule.enabled, voice: mode, whatsapp: wa.transportMode, senderMatches,
    voiceModel: voice.realtimeModel, voiceReady, attemptsInMode: voice.recentCalls.length, cases: cases.length });
  for (const c of cases) {
    console.log({ stage: c.stage, remaining: c.remaining, trialReady: c.trialReady, steps:
      c.steps.map(s => ({ action: s.stage, status: s.status, evidence: !!s.evidence })) });
  }
  if (command === 'status') return;
  ensure(rule.respectWorkingHours && rule.trigger.type === pilot.trigger &&
    rule.actions.length === 1 && rule.actions[0].params.notifyChief === true &&
    JSON.stringify(rule.actions[0].params.channelLadder) === '["CALL","ESCALATE_INTERNAL"]',
    'Verifica la secuencia de aprobación.');
  const preview = await api('automations/' + id + '/run', { dryRun: true, projectId: pilot.projectId });
  const item = checkPreview(preview, pilot, env, mode);
  console.log({ remaining: item.remaining, deferred: preview.deferredByWorkingHours, recipients:
    item.participants.map(({ role, channel, phone }) => ({ role, channel, phone })) });
  if (command === 'preview') return;
  ensure(voice.realtimeModel === 'gpt-live-1.2', 'Actualiza la API del piloto para usar GPT Live 1.2.');
  ensure(senderMatches && voiceReady && !voice.recentCalls.length && !preview.deferredByWorkingHours &&
    Date.parse(env.SUPPLY_PILOT_EXPIRES_AT) > Date.now(), 'Canales, reserva o plazo del piloto sin verificar.');
  if (command === 'activate') {
    ensure(!rule.enabled && !cases.length, 'El piloto ya ha comenzado. Revisa su estado.');
    await api('automations/' + id, { enabled: true }, 'PATCH');
    console.log('Coordinación activa. Consulta status para comprobar los acuses.');
    return;
  }
  const [c] = cases;
  if (command === 'availability') {
    ensure(rule.enabled && cases.length === 1 && c.ruleId === id && !c.simulated && c.stage === 'REVIEW' &&
      !c.missionId && c.constraintIds.length === 1 && c.constraintIds[0] === pilot.constraintId,
      'Solo se puede consultar disponibilidad en una discrepancia de la obra sin llamada previa.');
    await api('automations/supply/' + c.id + '/availability', {}, 'POST', true);
    console.log('Consulta de disponibilidad y plazo preparada sin cantidad ni despacho. Aún no se ha marcado.');
    return;
  }
  ensure(rule.enabled && cases.length === 1 && c.ruleId === id && !c.simulated && c.trialReady &&
    c.stage === 'CONTACT_SUPPLIER' && c.missionId && c.constraintIds.length === 1 &&
    c.constraintIds[0] === pilot.constraintId && c.trialDestination === suffix(env.SUPPLY_SUPPLIER_PHONE) &&
    ['FIELD_WORKER','WAREHOUSE_KEEPER'].every(role => c.steps.some(s => s.stage === role && s.evidence)),
    'La misión aún no tiene ambas confirmaciones o no coincide con el proveedor.');
  await api('automations/missions/' + c.missionId + '/trial-call', {}, 'POST', true);
  console.log('Intento reservado. Comprueba el resultado en el historial.');
}
module.exports = { checkPreview, voiceReadyForTrial, selectRule };
if (require.main === module) main(process.argv[2] || 'preview').catch(e => {
  console.error(e.name === 'Error' ? e.message : 'No se pudo validar la instancia privada.');
  process.exitCode = 1;
});
