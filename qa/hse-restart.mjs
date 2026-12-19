// Disposable stack only. Run once with HSE_PHASE=publish, restart the API, then use HSE_PHASE=verify.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(new URL(process.env.DATABASE_URL).host, 'db:5432');
assert.equal(new URL(process.env.REDIS_URL).host, 'redis:6379');
const { HSE_PHASE } = process.env;
assert.ok(['publish', 'verify'].includes(HSE_PHASE));
const require = createRequire(import.meta.url);
const { firstValueFrom, filter, timeout } = require('rxjs');
const { RealtimeEventsService } = require('./api/dist/governance/realtime-events.service');
let token;
async function request(path, data) {
  const response = await fetch('http://api:3000/api/v1/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.ok, true, path + ' HTTP ' + response.status);
  return response.json();
}
const identity = { email: 'qa-hse-restart@example.test', password: 'QA-Restart-2026' };
const { user, accessToken } = HSE_PHASE === 'publish' ? await request('auth/register-tenant', {
  ...identity, companyName: 'QA HSE restart', companySlug: 'qa-hse-restart',
  fullName: 'QA Seguridad', initialProjectName: 'Obra Seguridad',
}) : await request('auth/login', identity);
token = accessToken;
const projectId = user.projectRoles[0].projectId;
const draft = {
  projectId, assigneeId: user.id, requestId: 'qa-restart-1',
  front: 'Piso QA', description: 'SIMULACRO de reinicio',
};
if (HSE_PHASE === 'publish') {
  const observer = new RealtimeEventsService();
  try {
    await observer.onModuleInit();
    const delivered = firstValueFrom(observer.streamForTenant(user.tenant.id).pipe(
      filter(({ data }) => data.type === 'hse_alert' && data.projectId === projectId), timeout(2000),
    ));
    const [alert, { data }] = await Promise.all([request('events/hse', draft), delivered]);
    assert.equal(data.alertId, alert.id);
    assert.equal(data.status, 'OPEN');
    assert.equal(data.folio, alert.folio);
    assert.ok(!JSON.stringify(data).includes(draft.description));
    console.log('HSE cross-replica invalidation received before API restart');
  } finally {
    observer.onModuleDestroy();
  }
} else {
  const pending = await request('events/hse');
  assert.equal(pending.length, 1);
  const [alert] = pending;
  assert.equal(alert.projectId, projectId);
  assert.equal(alert.description, draft.description);
  assert.equal(alert.status, 'OPEN');
  const replay = await request('events/hse', draft);
  assert.equal(replay.folio, alert.folio);
  assert.equal(replay.id, alert.id);
  await request('events/hse/' + alert.id + '/ack', {});
  await request('events/hse/' + alert.id + '/resolve', { reason: 'QA finalizada' });
  assert.deepEqual((await request('events/hse')).map(a => a.status), ['RESOLVED']);
  console.log('HSE restart retained project, single alert, state and folio');
}
