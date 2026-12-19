// Run in the disposable API container with the model stub (qa/compose.yaml).
// docker compose -f qa/compose.yaml exec -T api node --input-type=module < qa/automations.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaClient } from '@destraba/database';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(process.env.OPENAI_BASE_URL, 'http://model:3900/v1');
assert.ok(!process.env.RESEND_API_KEY && !process.env.TWILIO_API_KEY_SECRET);
const db = new PrismaClient();
const slug = 'qa-' + randomUUID();
const password = 'QA-fixture-2026';
const endpoint = 'http://localhost:3000/api/v1/';
const email = name => name + '-' + slug + '@example.test';
let checks = 0;
function check(value, name) {
  assert.ok(value, name);
  console.log('PASS', ++checks, name);
}
async function api(user, path, body, method = body ? 'POST' : 'GET', expected) {
  const form = body instanceof FormData;
  const res = await fetch(endpoint + path, {
    method, signal: AbortSignal.timeout(20000),
    headers: {
      ...(user && { authorization: 'Bearer ' + user.accessToken }),
      ...(!form && { 'content-type': 'application/json' }),
    },
    body: form ? body : body == null ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  assert.equal(res.status, expected ?? (method === 'POST' ? 201 : 200),
    method + ' ' + path + ' ' + res.status + ' ' + data?.message);
  return data;
}

try {
  const admin = await api(null, 'auth/register-tenant', {
    companyName: 'QA obras', companySlug: slug, fullName: 'QA Admin', email: email('admin'), password,
  });
  const [site] = await api(admin, 'projects');
  const a = site.id;
  const b = (await api(admin, 'projects', { code: 'B-QA', name: 'Other site' })).id;
  const tenantId = admin.user.tenant.id;
  const member = async (name, role, phone) => {
    const data = { email: email(name), password };
    await api(admin, 'users', { ...data, fullName: name, projectAssignments: [{ projectId: a, role }], phone });
    return api(null, 'auth/login', data);
  };
  const chief = await member('chief', 'FIELD_CHIEF');
  const auditor = await member('auditor', 'AUDITOR_ITO');
  const warehouse = await member('warehouse', 'WAREHOUSE_KEEPER', '+56900000000');
  const toggle = enabled => api(admin, 'users/' + warehouse.user.id + '/notifications', {
    rules: [{ eventType: 'STOCK_SHORTAGE', channel: 'CALL', enabled }],
  }, 'PATCH');
  check((await toggle(true)).notificationRules.length === 1, 'Stock alerts opt in');
  check((await toggle(false)).notificationRules.length === 0, 'Stock alerts opt out');
  const hours = (id, open) => api(admin, 'projects/' + id + '/working-hours', {
    timezone: 'UTC', days: ['MON','TUE','WED','THU','FRI','SAT','SUN'],
    start: '00:00', end: '23:59', holidays: open ? [] : [new Date().toISOString().slice(0,10)],
  }, 'PATCH');
  await hours(a, true);
  await hours(b, false);
  const upload = async (projectId, label, autoDispatch = false) => {
    const form = new FormData();
    form.append('projectId', projectId);
    form.append('autoDispatch', String(autoDispatch));
    const csv = 'WBS,Partida,Material,Cantidad,Unidad\n' + [label].flat()
      .map(key => key + ',Task ' + key + ',Concrete,10,kg\n').join('');
    form.append('file', new Blob([csv], { type: 'text/csv' }), 'qa.csv');
    return api(admin, 'planning/weekly/upload', form);
  };
  const contact = { name: 'QA Álvarez', email: email('base'), phone: '+56900000000' };
  check(!(await api(admin, 'contacts')).length, 'New directory empty');
  for (const path of ['contacts', 'automations']) await api(null, path, null, 'GET', 401);
  check((await api(admin, 'contacts/types')).length && (await api(admin, 'automations/catalog')).triggers.length === 6, 'Catalog');
  await api(admin, 'contacts', { name: 'QA No Address' }, 'POST', 400);
  const globalContact = await api(admin, 'contacts', contact);
  const chosen = await api(chief, 'contacts', { ...contact, name: 'Chosen QA', email: email('chosen'), projectId: a });
  const chosenUrl = 'contacts/' + chosen.id;
  check((await api(chief, 'contacts?search=alvarez')).length === 1, 'Accent-insensitive directory');
  await api(chief, chosenUrl, { phone: null, email: null }, 'PATCH', 400);
  await api(chief, chosenUrl, { company: 'QA test' }, 'PATCH');
  await api(auditor, chosenUrl, { name: 'Unauthorized' }, 'PATCH', 403);
  await api(chief, 'contacts', contact, 'POST', 403);
  await api(chief, 'contacts/' + globalContact.id, { projectId: a }, 'PATCH', 403);
  const foreign = await api(null, 'auth/login', { email: 'admin@andes.cl', password: 'Destraba2026!' });
  await api(foreign, chosenUrl, { projectId: a }, 'PATCH', 404);
  check(true, 'Directory channel, project, role and tenant checks');
  const opened = await Promise.all([1, 2, 3].map(() => api(chief, 'automations')));
  check(opened.every(list => list.length === 5 && list.every(r => !r.enabled)), 'Concurrent starter creation, paused by default');
  const create = (name, projectId, actions) => ({
    name, projectId, enabled: true, respectWorkingHours: false,
    trigger: { type: 'WEEKLY_PLAN_SHORTAGE' },
    actions: actions || [{ id: 'task', type: 'CREATE_ACTION_ITEM', params: { titleTemplate: 'QA task {{obra}}' } }],
  });
  const task = create('Weekly draft', a);
  const preview = await api(admin, 'automations/preview', { rule: task, projectId: a });
  check(preview.mode === 'DRY_RUN' && !preview.runId, 'Draft simulation is ephemeral');
  const bare = await api(chief, 'automations/preview', task);
  check(bare.mode === 'DRY_RUN' && !bare.runId, 'Raw draft payload');
  await api(admin, 'automations', create('Unsafe ladder', a, [{
    id: 'mission', type: 'AGENTIC_CONTACT_MISSION', params: { channelLadder: [] },
  }]), 'POST', 400);
  const first = await upload(a, 'Assigned', true);
  check(first.alerts.length === 1 && !first.alerts[0].actions.length, 'Opted-out user excluded from attempts');
  check(await db.automationRule.count({ where: { tenantId } }) === 5 &&
    !await db.automationRun.count({ where: { tenantId } }), 'No live rule or history after preview and event');
  await upload(b, 'Unassigned');
  const run = (r, body = {}, u = admin, expected = 201) =>
    api(u, 'automations/' + r.id + '/run', { dryRun: false, ...body }, 'POST', expected);
  const local = await api(chief, 'automations', task);
  await api(chief, 'automations/' + local.id, { name: 'Local QA' }, 'PATCH');
  await run(local, {}, auditor, 403);
  await run(local, { projectId: b }, admin, 400);
  const other = await api(admin, 'automations', create('Other QA', b));
  await run(other, { dryRun: true });
  check(!(await api(chief, 'automations')).some(r => r.id === other.id), 'Unassigned rule hidden');
  check(!(await api(chief, 'automations/runs')).some(r => r.ruleId === other.id), 'Unassigned traces hidden');
  const shared = await api(admin, 'automations', create('Shared QA', null));
  await api(chief, 'automations/' + shared.id, { projectId: a }, 'PATCH', 403);
  await run(shared, {}, auditor, 403);
  await run(shared, { projectId: a }, auditor, 403);
  await run(shared, { projectId: b, dryRun: true }, auditor, 403);
  const dry = await run(shared, { dryRun: true }, auditor);
  check(dry.projectRuns.length === 1 && dry.projectRuns[0].projectId === a, 'Simulation scope by project');
  check(dry.itemsMatched === 1 && !JSON.stringify(dry).includes('Unassigned'), 'Global preview restricted to assigned site');
  check(!await db.actionItem.count({ where: { tenantId } }), 'Rejected live requests created no tasks');
  const timed = await api(admin, 'automations', { ...create('Site hours', null), respectWorkingHours: true });
  const timing = await run(timed);
  check(timing.deferredByWorkingHours && await db.actionItem.count({ where: { tenantId, projectId: a } }) === 1 &&
    !await db.actionItem.count({ where: { tenantId, projectId: b } }), 'Separate calendars for global launches');
  const queued = await db.automationRun.findFirstOrThrow({ where: { tenantId, ruleId: timed.id, projectId: b } });
  check(queued.status === 'DEFERRED_HOURS' && queued.nextRetryAt, 'Closed site queued durably');
  const paused = await api(admin, 'automations', { ...create('Pause deferred', b), respectWorkingHours: true });
  const deferred = await run(paused, { ignoreWorkingHours: true });
  await api(admin, 'automations/' + paused.id, { enabled: false }, 'PATCH');
  check(deferred.status === 'DEFERRED_HOURS' && (await db.automationRun.findUnique({
    where: { id: deferred.runId },
  })).status === 'CANCELLED', 'Live override is ignored and pausing cancels deferred execution');
  const rule = (name, id, channelLadder, extra = {}) =>
    api(admin, 'automations', create(name, a, [{
      id: 'mission', type: 'AGENTIC_CONTACT_MISSION',
      params: { targetMode: 'SPECIFIC_CONTACT', contactId: id, channelLadder, slaMinutes: 5, ...extra },
    }]));
  const missions = async r => (await api(admin, 'automations/missions')).filter(m => m.ruleId === r.id);
  const send = async (r, body) => {
    await run(r, body);
    return (await missions(r))[0];
  };
  const advance = (m, action, replyText, status) =>
    api(admin, 'automations/missions/' + m.id + '/advance', { action, replyText }, 'POST', status);
  const direct = await rule('Concurrent email', chosen.id, ['EMAIL','ESCALATE_INTERNAL']);
  const simulation = await run(direct, { dryRun: true });
  check(simulation.traces.at(-1).simulatedPreviews[0].includes(chosen.name), 'Preview names the explicit recipient');
  const results = await Promise.all([run(direct), run(direct)]);
  check(results.reduce((n, r) => n + r.missionsCreated, 0) === 1 && (await missions(direct)).length === 1,
    'Concurrent launches claim exactly one mission');
  const [m] = await missions(direct);
  check(m.simulated && m.attempts[0].recipient === chosen.email, 'Simulated email uses chosen recipient');
  await api(admin, 'automations/' + direct.id, undefined, 'DELETE', 409);
  check(!(await run(direct)).missionsCreated, 'Repeated launch reuses open mission');
  const negative = await advance(m, 'SIMULATE_CONTACT_REPLY', 'No puedo confirmar el despacho. No hay stock.');
  check(negative.status === 'WAITING_REPLY' && !negative.extractedData, 'Negative reply stays unresolved');
  const positive = await advance(m, 'SIMULATE_CONTACT_REPLY', 'Confirmo el despacho mañana a las 09:00.');
  check(positive.status === 'ACHIEVED' && positive.extractedData.fecha_despacho.includes('09:00'), 'Evidence-backed reply');
  check(!await db.actionItem.count({ where: { tenantId, title: { contains: 'Validar compromiso' } } }),
    'Simulated replies do not create real work');
  const fakeCall = await rule('Simulated call', chosen.id, ['CALL']);
  const sim = await send(fakeCall, { autoSimulateReply: true });
  check(sim.simulated && sim.attempts[0].channel === 'CALL' && sim.status === 'ACHIEVED', 'Force simulation without real Twilio');
  const emailReply = await send(await rule('Simulated email', chosen.id, ['EMAIL']), { autoSimulateReply: true });
  check(emailReply.simulated && emailReply.status === 'ACHIEVED', 'Automatic simulated email reply');
  const simulatedMail = await api(admin, 'automations/preview', { ...task, trigger: { type: 'INBOUND_FIELD_REPORT' } });
  check(!simulatedMail.itemsMatched, 'Automation-generated outbound or simulated email excluded from real reports');
  const call = await send(await rule('Unconfigured call', chosen.id, ['CALL']));
  check(call.status === 'FAILED' && call.attempts[0].status === 'FAILED', 'Unconfigured call fails');
  const wa = await send(await rule('WhatsApp denied', chosen.id, ['WHATSAPP','EMAIL','ESCALATE_INTERNAL']));
  check(wa.attempts[0].status === 'FAILED' && wa.currentChannel === 'EMAIL', 'Denied WhatsApp recorded, advances to email');
  const esc = await advance(wa, 'NO_ANSWER_NEXT_CHANNEL');
  check(esc.status === 'ESCALATED' && esc.resolvedAt && !esc.nextRetryAt, 'Escalation is terminal');
  await advance(wa, 'NO_ANSWER_NEXT_CHANNEL', undefined, 400);
  const last = await send(await rule('Last rung', chosen.id, ['EMAIL']));
  const exhausted = await advance(last, 'NO_ANSWER_NEXT_CHANNEL');
  check(exhausted.status === 'FAILED' && exhausted.attempts.length === 1, 'Final rung never repeats');
  const remove = await rule('Inactive target', chosen.id, ['EMAIL']);
  const stale = await send(await rule('Removed after sending', chosen.id, ['EMAIL', 'CALL']));
  await api(chief, chosenUrl, null, 'DELETE');
  check((await run(remove)).status === 'FAILED' && !(await missions(remove)).length, 'Removed contact cannot redirect');
  const stopped = await advance(stale, 'NO_ANSWER_NEXT_CHANNEL');
  check(stopped.status === 'CANCELLED' && stopped.attempts.length === 1, 'Revalidate contact before advancing');
  const only = await api(admin, 'contacts', { name: 'Email only', email: email('only'), projectId: a });
  const missing = await send(await rule('Missing phone', only.id, ['CALL']));
  check(missing.status === 'FAILED' && missing.attempts[0].status === 'FAILED', 'Missing terminal phone is safe');
  const skipped = await send(await rule('Skip missing', only.id, ['CALL','EMAIL']));
  check(skipped.currentChannel === 'EMAIL' && skipped.attempts[0].status === 'FAILED', 'Missing phone advances to email');
  check((await advance(skipped, 'CANCEL')).status === 'CANCELLED', 'Cancellation');
  await advance(skipped, 'RETRY_CURRENT_CHANNEL', undefined, 400);
  const absent = await rule('Missing role', null, ['EMAIL'], { targetMode: 'PROJECT_ROLE', projectRole: 'PROCUREMENT' });
  check((await run(absent)).status === 'FAILED' && !(await missions(absent)).length, 'Internal role cannot redirect externally');
  const internal = await rule('Active member', null, ['CALL', 'EMAIL'], { targetMode: 'PROJECT_ROLE', projectRole: 'WAREHOUSE_KEEPER' });
  const beforeDeactivation = await send(internal);
  check(beforeDeactivation.attempts[0].status === 'SKIPPED', 'Custom role rule respects explicit stock call opt-out');
  check(beforeDeactivation.attempts[1].recipient === email('warehouse'), 'Active recipient resolved by role');
  await api(admin, 'users/' + warehouse.user.id + '/roles', { isActive: false }, 'PATCH');
  check((await advance(beforeDeactivation, 'RETRY_CURRENT_CHANNEL')).status === 'CANCELLED',
    'Deactivated internal recipient cannot receive a retry');
  const inactive = await rule('Inactive member', null, ['EMAIL'], { targetMode: 'PROJECT_ROLE', projectRole: 'WAREHOUSE_KEEPER' });
  check((await run(inactive)).status === 'FAILED' && !(await missions(inactive)).length, 'Inactive member cannot receive email');
  const deadline = await send(await rule('SLA', only.id, ['EMAIL','ESCALATE_INTERNAL']));
  await db.agentMission.update({ where: { id: deadline.id }, data: { nextRetryAt: new Date(0) } });
  await hours(b, true);
  await db.automationRun.update({ where: { id: queued.id }, data: { nextRetryAt: new Date(0) } });
  for (const r of (await api(admin, 'automations')).filter(r => r.enabled && ![local.id, timed.id, deadline.ruleId].includes(r.id))) {
    await api(admin, 'automations/' + r.id, { enabled: false }, 'PATCH');
  }
  const latest = await upload(a, ['Incoming1', 'Incoming2', 'Incoming3', 'Incoming4'], true);
  check(!latest.alerts[0].actions.length, 'Inactive warehouse member excluded from weekly dispatch');
  const event = (await api(admin, 'automations/runs?ruleId=' + local.id))[0];
  check(event.triggerSource === 'EVENT' && event.itemsMatched === 4 &&
    event.traces[0].sampleItems.every(item => item.title.includes('Incoming')),
    'Weekly event includes every new shortage and excludes older ones');
  check(await db.actionItem.count({ where: { tenantId, projectId: a, title: { startsWith: 'QA task' } } }) === 9,
    'Both live rules handled all four new shortages');
  await api(chief, 'automations/' + local.id, undefined, 'DELETE');
  check(!(await api(chief, 'automations')).some(r => r.id === local.id), 'Rule deletion');
  const end = Date.now() + 40000;
  while (Date.now() < end) {
    if ((await db.agentMission.findUnique({ where: { id: deadline.id } })).status === 'ESCALATED' &&
        (await db.automationRun.findUnique({ where: { id: queued.id } })).status === 'COMPLETED') break;
    await sleep(500);
  }
  const after = await db.agentMission.findUnique({ where: { id: deadline.id }, include: { attempts: true } });
  check(after.status === 'ESCALATED' && after.attempts.length === 2, 'Scheduled SLA advances once');
  check(await db.actionItem.count({ where: { tenantId, projectId: b } }) === 1, 'Deferred launch resumes after reopening');
  console.log('Automation API checks passed', checks);
} finally {
  await db.$disconnect();
}
