// Run via stdin in the disposable API container with qa/model.cjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
const { PrismaClient } = createRequire(import.meta.url)('@prisma/client');
const db = new PrismaClient();
const base = 'http://web/api/v1/';
async function request(path, token, input, statuses = input ? [201] : [200]) {
  const form = input instanceof FormData;
  const res = await fetch(base + path, {
    method: input ? 'POST' : 'GET',
    headers: { ...(!form && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }) },
    body: form ? input : JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  assert.ok(statuses.includes(res.status), path + ' returned ' + res.status + ' ' + data.message);
  return data;
}

try {
  const slug = 'd-' + randomUUID();
  const password = 'Decisiones2026!';
  const { accessToken: admin, user } = await request('auth/register-tenant', null, {
    companyName: 'QA decisiones', companySlug: slug, fullName: 'Administrador de obra',
    email: slug + '@example.test', password,
  });
  const projectId = user.projectRoles[0].projectId;
  const scope = { projectId, tenantId: user.tenant.id };
  const path = 'planning/projects/' + projectId;
  const email = 'peer-' + slug + '@example.test';
  await request('users', admin, { email, password, fullName: 'Segunda administradora',
    projectAssignments: [{ projectId, role: 'SITE_ADMIN' }] });
  const peer = (await request('auth/login', null, { email, password })).accessToken;
  const noPlan = { constraintId: 'none', recoverDays: 1, costClp: '100' };
  await request(path + '/simulate', admin, noPlan, [400]);
  await request(path + '/plans', admin, {
    expectedVersion: 0, calendar: 'CALENDAR_DAYS', startDate: '2026-12-14', valuationDate: '2026-12-14',
    siteFixedDailyClp: '1200000', ufRate: null, tasks: [
      { wbs: 'A', name: 'Losa', durationDays: 3, predecessors: [] },
      { wbs: 'B', name: 'Entrega', durationDays: 3, predecessors: ['A'] },
    ],
  });
  const upload = new FormData();
  upload.set('projectId', projectId);
  upload.set('autoDispatch', 'false');
  upload.set('file', new Blob([
    'WBS,Partida,Fecha_Inicio,Fecha_Fin,Duracion,Material,Cantidad_Requerida,Unidad,Responsable,atraso_dias\n',
    'A,Losa,2026-12-14,2026-12-16,3,Acero,50,kg,Jefe,3\n',
    'B,Entrega,2026-12-17,2026-12-19,3,Clavos,50,kg,Jefe,3\n',
  ], { type: 'text/csv' }), 'decisiones.csv');
  await request('planning/weekly/upload', admin, upload);
  const read = () => request(path, peer);
  const { constraints } = await read();
  const [a,b] = constraints;
  const ask = () => request('ai/ask', admin, { question: 'Pregunta privada de QA sobre materiales', projectId });
  await Promise.all([ask(),ask(),ask()]);
  // Existing unsigned entries must neither expose prompts nor reset the signed chain.
  await db.auditLog.create({ data: { ...scope, actorUserId: user.id, action: 'AI_ASK',
    payloadJson: { question: 'Pregunta privada antigua' } } });
  assert.ok(!JSON.stringify((await read()).auditLogs).includes('Pregunta privada'));
  const simulate = x => request(path + '/simulate', admin, x, [200,201]);
  const decide = (token, x, statuses) => request(path + '/decisions', token, x, statuses);
  const proposal = { constraintId: a.id, costClp: '450000', recoverDays: a.slipDays };
  await request(path + '/simulate', admin, { ...proposal, costClp: '-100' }, [400]);
  const { revision } = await simulate(proposal);
  assert.equal(typeof revision, 'string');
  const submit = { ...proposal, status: 'APPROVED', expectedRevision: revision, idempotencyKey: randomUUID() };
  const contestants = [admin, peer];
  const race = await Promise.all(contestants.map(token => decide(token, submit, [201,409])));
  assert.equal(race.filter(x => x.receipt).length, 1);
  const winner = race.findIndex(x => x.receipt);
  const replay = await decide(contestants[winner], submit);
  assert.deepEqual(replay.receipt, race[winner].receipt);
  await decide(contestants[winner], { ...submit, costClp: '900000' }, [409]);
  await decide(contestants[1-winner], { ...submit, idempotencyKey: randomUUID() }, [409]);
  const recorded = await db.planningDecision.findMany({ where: scope, include: { actionItems: true } });
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].costClp, '450000');
  assert.equal(recorded[0].actionItems.length, 1);
  assert.equal(recorded[0].folio, replay.receipt.folio);
  const other = { ...proposal, constraintId: b.id, recoverDays: 1 };
  const decline = { ...other, status: 'REJECTED', expectedRevision: (await simulate(other)).revision, idempotencyKey: randomUUID() };
  const retries = await Promise.all([decide(admin, decline), decide(admin, decline)]);
  assert.deepEqual(retries[0].receipt, retries[1].receipt);
  await decide(peer, { ...decline, status: 'APPROVED' }, [409]);
  await decide(peer, { ...decline, status: 'APPROVED', expectedRevision: (await simulate(other)).revision });
  assert.equal((await read()).constraints.find(c => c.id === b.id).slipDays, b.slipDays - 1);
  console.log('Concurrent reviewers, retry identity, stale/reused keys, partial recovery and ledger amounts passed');
  const expectedCost = (await read()).scenario.totalClp;
  for (let i = 0; i < 5; i++) {
    await decide(admin, { ...decline, idempotencyKey: randomUUID(), expectedRevision: (await simulate(other)).revision });
  }
  const answer = await ask();
  const citation = answer.citations.find(c => c.section === 'planning' && c.detail.includes('días extra'));
  assert.ok(citation.detail.includes('$' + BigInt(expectedCost).toLocaleString('es-CL') + ' CLP'));
  assert.equal((await read()).scenario.totalClp, expectedCost);
  const signed = await db.auditLog.findMany({ where: { ...scope, entryHash: { not: null } }, orderBy: { createdAt: 'asc' } });
  assert.equal(signed.filter(e => e.action === 'AI_ASK').length, 4);
  assert.equal(signed.filter(e => e.action.startsWith('PLANNING_DECISION_')).length, 8);
  assert.equal(new Set(signed.map(e => e.folio)).size, signed.length);
  for (const [i,e] of signed.entries()) {
    assert.equal(e.prevHash, signed[i-1]?.entryHash ?? 'GENESIS');
    if (e.action.startsWith('PLANNING_DECISION_')) {
      const d = await db.planningDecision.findUniqueOrThrow({ where: { id: e.payloadJson.decisionId } });
      assert.equal(e.folio, d.folio);
      assert.equal(e.payloadJson.folio, d.folio);
    }
  }
  const unauth = await fetch(base + 'events/stream?token=QA_QUERY_MARKER', { signal: AbortSignal.timeout(3000) });
  assert.equal(unauth.status, 401);
  const ctrl = new AbortController();
  const stream = await fetch(base + 'events/stream', { headers: { Authorization: 'Bearer ' + admin }, signal: ctrl.signal });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
  ctrl.abort();
  console.log('Audit chain, exact decision folios, private prompts and bearer-only event stream passed');
} finally {
  await db.$disconnect();
}
