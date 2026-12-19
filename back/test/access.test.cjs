const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AuthService } = require('../api/dist/auth/auth.service');
const { UsersService } = require('../api/dist/users/users.service');
const { AiService } = require('../api/dist/ai/ai.service');

function auth(status) {
  let revoked = false;
  return new AuthService({
    refreshToken: {
      findUnique: async () => ({
        id: 'token', revokedAt: null, expiresAt: new Date(Date.now() + 60000),
        user: { isActive: true, tenant: { status }, membership: { role: 'MEMBER' }, isDemo: false },
      }),
      update: async () => (revoked = true),
      updateMany: async ({ where }) => {
        if (where.revokedAt === null && revoked) return { count: 0 };
        revoked = true;
        return { count: 1 };
      },
      create: async () => {},
    },
  }, { signAsync: async () => 'new' });
}

test('two parallel requests cannot rotate the same refresh token twice', async () => {
  const service = auth('ACTIVE');
  const results = await Promise.allSettled([service.refresh('same'), service.refresh('same')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 401);
});

test('an inactive tenant cannot renew a session', async () => {
  await assert.rejects(auth('DISABLED').refresh('old'), { status: 401 });
});

test('operations managers cannot create administrator accounts to obtain pairing access', async () => {
  const service = new UsersService({ user: { findUnique: async () => null }, $transaction: async () => ({}) });
  await assert.rejects(service.create({ tenantRole: 'OPERATIONS_MANAGER' }, {
    email: 'test@example.org', password: 'test-password', fullName: 'Admin', tenantRole: 'TENANT_ADMIN',
  }), { status: 403 });
});

test('a project-specific question cannot pull events from unassigned projects', async () => {
  const queries = [];
  const service = new AiService({
    project: { findMany: async ({ where }) => { queries.push(where); return [{ id: 'one', name: 'Obra', code: 'A1' }]; } },
    planVersion: { findMany: async ({ where }) => { queries.push(where); return []; } },
    siteEvent: { findMany: async ({ where }) => { queries.push(where); throw Error('stop before model'); } },
  });
  service.getModel = () => ({});
  const user = { tenantId: 'a', tenantRole: 'MEMBER', projectRoles: [{projectId:'one'}, {projectId:'two'}] };
  await assert.rejects(service.ask(user, { question: 'Avisos', projectId: 'one' }), /stop before model/);
  assert.deepEqual(queries, [
    { tenantId: 'a', id: 'one', status: 'ACTIVE' },
    { tenantId: 'a', projectId: { in: ['one'] }, kind: 'WEEKLY_UPLOAD' },
    { tenantId: 'a', projectId: { in: ['one'] } },
  ]);
  await assert.rejects(service.ask(user, { question: 'Avisos', projectId: 'foreign' }), { status: 403 });
});
