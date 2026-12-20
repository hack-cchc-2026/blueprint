// Run only in the isolated QA stack. Use the same login that the application uses.
import assert from 'node:assert/strict';
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
assert.equal(process.env.DATABASE_URL, 'postgresql://qa:fixture@db:5432/qa');
const base = 'http://localhost:3000/api/v1/';
const list = headers => fetch(base + 'backoffice/tenants', { headers });
assert.equal((await list({})).status, 401);
for (const email of ['admin@andes.cl', 'admin@litoral.cl', 'jefe@andes.cl']) {
  const login = await fetch(base + 'auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Destraba2026!' }),
  });
  assert.equal(login.status, 201);
  const { accessToken, user } = await login.json();
  const headers = { authorization: 'Bearer ' + accessToken };
  const response = await list(headers);
  if (email === 'jefe@andes.cl') {
    assert.equal(response.status, 401);
    continue;
  }
  assert.equal(response.status, 200);
  const access = await response.json();
  assert.equal(access.actorMode, 'TENANT_ADMIN');
  assert.deepEqual(access.tenants.map(t => t.id), [user.tenant.id]);
  const projects = await (await fetch(base + 'projects', { headers })).json();
  assert.ok(projects.length && projects.every(p => !('erpConfigJson' in p)));
}
console.log('PASS Backoffice · shared authentication, two isolated tenants, restricted field access and private ERP configuration');
