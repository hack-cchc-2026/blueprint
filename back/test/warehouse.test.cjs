const test = require('node:test');
const assert = require('node:assert/strict');
const { Reflector } = require('@nestjs/core');
const { RolesGuard } = require('../api/dist/common/guards/roles.guard');
const { ProjectsController } = require('../api/dist/projects/projects.controller');
const { ProjectsService } = require('../api/dist/projects/projects.service');

const keeper = { tenantId: 'a', userId: 'k', tenantRole: 'MEMBER',
  projectRoles: [{ projectId: 'north', role: 'WAREHOUSE_KEEPER' }] };
const guard = new RolesGuard(new Reflector());
const check = (handler, user = keeper) => guard.canActivate({
  getHandler: () => ProjectsController.prototype[handler], getClass: () => ProjectsController,
  switchToHttp: () => ({ getRequest: () => ({ user }) }),
});

test('the tenant guard defers receipts to the site check but keeps supplier and admin actions private', () => {
  assert.equal(check('receiveMaterial'), true);
  for (const method of ['dispatchPreview','requestDispatch','updateProject','addBuilding','updateWorkingHours']) {
    assert.throws(() => check(method), { status: 403 });
  }
});

test('a keeper cannot receive on another site or add a catalog item, and a chief cannot receive', async () => {
  const service = new ProjectsService();
  const goods = { quantity: 3, idempotencyKey: crypto.randomUUID(), material: { kind: 'existing', resourceId: 'wc' } };
  const chief = { ...keeper, projectRoles: [{ projectId: 'north', role: 'SITE_CHIEF' }] };
  await assert.rejects(service.receiveMaterial(keeper, 'south', goods), { status: 403 });
  await assert.rejects(service.receiveMaterial(chief, 'north', goods), { status: 403 });
  await assert.rejects(service.receiveMaterial(keeper, 'north', { ...goods,
    material: { kind: 'new', sku:'W', name:'WC', unit:'unidad' } }), { status: 403 });
  await assert.rejects(service.receiveMaterial(keeper, 'north', { ...goods, idempotencyKey: undefined }), { status: 400 });
});

test('dispatch only consumes unreserved units in the requested unit and respects the remaining demand', () => {
  const { issueBalance } = require('../api/dist/projects/warehouse.service');
  const stock = { onHandQty: 8, reservedQty: 3, availableQty: 5 };
  assert.deepEqual(issueBalance(stock, 'unidad', 4, 2), { onHandQty: 6, availableQty: 3 });
  assert.throws(() => issueBalance(stock, 'unidad', 4, 0.5), { status: 400 });
  assert.throws(() => issueBalance(stock, 'unidad', 4, 5), { status: 409 });
  assert.throws(() => issueBalance({ ...stock, availableQty: 7 }, 'unidad', 8, 6), { status: 409 });
  assert.throws(() => issueBalance({ ...stock, availableQty: 1 }, 'unidad', 8, 2), { status: 409 });
  assert.deepEqual(issueBalance({ onHandQty: 0.3, reservedQty: 0.1, availableQty: 0.2 }, 'kg', 0.2, 0.2),
    { onHandQty: 0.1, availableQty: 0 });
});
