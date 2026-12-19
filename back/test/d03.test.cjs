const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('@destraba/database');
const { projectContext } = require('../api/dist/auth/project.guard');
const { demoEnabled } = require('../api/dist/auth/demo-session');

const principal = { tenantId: 'andes', userId: 'jefe', rolesVersion: 5,
  tenantRole: 'MEMBER', projectRoles: [{ projectId: 'norte', role: 'SITE_ADMIN' }, { projectId: 'sur', role: 'AUDITOR_ITO' }] };

test('context is immutable and checks only roles on the selected project', () => {
  const ctx = projectContext(principal, 'norte', 'plan.publish');
  assert.equal(ctx.actorId, 'jefe');
  assert.ok(Object.isFrozen(ctx) && Object.isFrozen(ctx.permissions));
  assert.throws(() => projectContext(principal, 'sur', 'plan.publish'), { status: 403 });
  assert.throws(() => projectContext(principal, 'puerto', 'plan.read'), { status: 404 });
  assert.throws(() => projectContext(principal, 'norte', 'other'), { status: 403 });
  for (const tenantRole of ['OPERATIONS_MANAGER','TENANT_ADMIN']) {
    const portfolio = { ...principal, tenantRole, projectRoles: [] };
    assert.ok(projectContext(portfolio, 'sur', 'plan.read'));
    assert.throws(() => projectContext(portfolio, 'sur', 'plan.publish'), { status: 403 });
  }
});

test('project scope does not leak between concurrent async operations or outside them', async () => {
  assert.throws(() => db.currentProject(), /contexto/i);
  await Promise.all(['norte','sur'].map(id => {
    const ctx = projectContext(principal, id, 'plan.read');
    return db.inProject(ctx, async () => {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(db.currentProject().projectId, id);
    });
  }));
  assert.throws(() => db.currentProject(), /contexto/i);
});

test('demo mode requires an explicit flag and a demo or test environment', () => {
  assert.equal(demoEnabled({}), false);
  assert.equal(demoEnabled({NODE_ENV:'demo'}), false);
  for (const NODE_ENV of ['demo', 'test']) assert.equal(demoEnabled({NODE_ENV, AUTO_SEED_DEMO:'true'}), true);
  for (const NODE_ENV of [undefined, 'production', 'development']) {
    assert.throws(() => demoEnabled({NODE_ENV, AUTO_SEED_DEMO:'true'}), /demo/i);
  }
});

test('a seeded identity cannot log in, renew, or reuse a JWT outside demo mode', async t => {
  const { AuthService } = require('../api/dist/auth/auth.service');
  const { JwtAuthGuard } = require('../api/dist/common/guards/jwt-auth.guard');
  const previous = process.env.AUTO_SEED_DEMO;
  t.after(() => {
    if (previous === undefined) delete process.env.AUTO_SEED_DEMO;
    else process.env.AUTO_SEED_DEMO = previous;
  });
  process.env.AUTO_SEED_DEMO = 'false';
  const user = { isActive: true, isDemo: true, tenant: { status: 'ACTIVE' },
    membership: { role: 'TENANT_ADMIN', rolesVersion: 1 }, projectRoles: [] };
  const store = {
    user: { findUnique: async () => user, findFirst: async () => user },
    refreshToken: { findUnique: async () => ({ user, expiresAt: new Date(Date.now() + 60000) }) },
  };
  const service = new AuthService(store, {});
  await assert.rejects(service.login({email:'admin@andes.cl', password:'Destraba2026!'}), { status:401 });
  await assert.rejects(service.refresh('previous-session'), { status:401 });
  const guard = new JwtAuthGuard({ verifyAsync: async () => ({ sub:'seed', tenantId:'andes' }) }, store);
  await assert.rejects(guard.canActivate({
    switchToHttp: () => ({ getRequest: () => ({ headers: { authorization:'Bearer old' } }) }),
  }), { status:401 });
});

test('the live event stream rechecks project access per event, including after revocation', async () => {
  const { EventsController } = require('../api/dist/governance/events.controller');
  const { RealtimeEventsService } = require('../api/dist/governance/realtime-events.service');
  const events = new RealtimeEventsService();
  const { HseAlertsService } = require('../api/dist/governance/hse-alerts.service');
  const rows = [];
  const db = { $transaction: fn => fn({ hseAlert: {
    findMany: ({ where }) => rows.filter(row => where.projectId.in.includes(row.projectId) && where.status.not === 'RESOLVED'),
    findFirst: ({ where }) => rows.find(row => where.id === row.id && where.projectId.in.includes(row.projectId)),
  } }) };
  let roles = [{ projectId: 'north', role: 'AUDITOR_ITO' }];
  const controller = new EventsController(events, {
    verifyAsync: async () => ({ sub: 'a', tenantId: 't', exp: Date.now() / 1000 + 60 }),
  }, { user: { findFirst: async () => ({
    isDemo: false, membership: { role: 'MEMBER' }, projectRoles: roles,
  }) } }, new HseAlertsService(db, {}, events));
  const seen = [];
  await assert.rejects(controller.stream('session'), {status: 401});
  const subscription = (await controller.stream('Bearer session')).subscribe(({ data }) => seen.push(data.projectId));
  try {
    const alert = projectId => events.emit({ type: 'hse_alert', projectId, tenantId: 't', title:'QA', detail:'QA' });
    const north = alert('north');
    rows.push(north, alert('south'));
    await new Promise(resolve => setImmediate(resolve));
    const viewer = { tenantRole: 'MEMBER', tenantId: 't', projectRoles: roles };
    assert.deepEqual((await controller.recentHse(viewer)).map(e => e.id), [north.id]);
    await assert.rejects(controller.ackHse(viewer, north.id), { status: 403 });
    roles = [];
    alert('north');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(seen, ['north']);
  } finally {
    subscription.unsubscribe();
  }
});

const { WeeklyPlanningService } = require('../api/dist/planning/weekly-planning.service');
const { VoiceService } = require('../api/dist/voice/voice.service');
const { projectScenario } = require('../api/dist/planning/projection');
const { PlanningApiService } = require('../api/dist/planning/planning-api.service');

function weekly(roles = []) {
  const service = Object.create(WeeklyPlanningService.prototype);
  const alert = { id:'a', projectId:'norte', managerContact:{phone:'old'}, warehouseContact:{phone:'old'}, actions:[], erpCheck:{} };
  service.uploads = [{ tenantId:'andes', alerts:[alert] }];
  service.persistToDisk = () => {};
  service.prisma = { userProjectRole: { findMany: async ({where}) =>
    roles.filter(r => !where.user?.isActive || r.user.isActive) } };
  return service;
}

test('weekly approval and dismissal require the assigned site administrator', async () => {
  for (const role of ['WAREHOUSE_KEEPER', 'SITE_CHIEF', 'OPERATIONS_MANAGER']) {
    const viewer = { ...principal, tenantRole:role === 'OPERATIONS_MANAGER' ? role : 'MEMBER',
      projectRoles:[{projectId:'norte', role}] };
    for (const action of ['approve','dismiss']) {
      await assert.rejects(weekly().executeAlertAction(viewer,'a',action), {status:403});
    }
  }
  assert.equal((await weekly().executeAlertAction(principal,'a','approve')).status, 'ok');
});

test('weekly dispatch never reuses removed, inactive or cleared recipients', async () => {
  for (const user of [null, {phone:'old',isActive:false}, {phone:null,isActive:true}]) {
    const service = weekly(user ? ['SITE_CHIEF','WAREHOUSE_KEEPER'].map(role => ({role,user})) : []);
    for (const action of ['whatsapp_manager','call_manager','call_warehouse']) {
      await assert.rejects(service.executeAlertAction(principal,'a',action), {status:400});
    }
  }
});

test('voice creation, history and hangup respect the current project roles', async () => {
  const service = Object.create(VoiceService.prototype);
  const { TransportModes } = require('../api/dist/omnichannel/transport-mode');
  Object.assign(service,{recentCalls:[],callContexts:new Map(),modes:new TransportModes('sim'),persistToDisk:()=>{},
    prisma:{project:{findFirst:async()=>({name:'Norte'})}}});
  const body = {projectId:'norte', to:'+56911112222', objective:'Solo norte'};
  const call = await service.createOutboundCall(principal,body);
  const revoked = {...principal,projectRoles:[]};
  assert.equal(service.getStatus(principal).recentCalls[0].projectId, 'norte');
  assert.deepEqual(service.getStatus(revoked).recentCalls, []);
  await assert.rejects(service.hangupByContextId(revoked,call.id), {status:404});
  await assert.rejects(service.createOutboundCall(revoked,body), {status:403});
  await assert.rejects(service.createOutboundCall(principal,{...body,projectId:'sur'}), {status:403});
});

const basePlan = {version:1,calendar:'CALENDAR_DAYS',startDate:'2026-12-16',valuationDate:'2026-12-16',
  siteFixedDailyClp:'1200000',tasks:[{wbs:'B',name:'Acero',durationDays:4,predecessors:[]}]};
test('a revision absorbing an open constraint does not count its slip twice', () => {
  const current = {...basePlan, version:3,startDate:'2026-12-19'};
  const c = {id:'a',status:'OPEN',wbsCode:'B',slipDays:3,planVersion:1};
  const project = (constraint,option) => projectScenario('p',basePlan,current,[constraint],[],option,[{...basePlan,version:2}]);
  assert.equal(project(c).totalClp,'3600000');
  assert.equal(project({...c,planVersion:2},{constraintId:'a',costClp:'0',recoverDays:3}).totalClp,'3600000');
  assert.throws(()=>project({...c,planVersion:2},{constraintId:'a',costClp:'0',recoverDays:4}), /excede/);
});

test('invalid legacy dates flag one project without breaking the rest of the portfolio', async () => {
  const plans = {read:async (_,id) => ({id,name:id,baseline:basePlan,
    current:id === 'old' ? {...basePlan,startDate:''} : basePlan,
    planningConstraints:[],planningDecisions:[],budgetAccounts:[],auditLogs:[]})};
  const api = new PlanningApiService({project:{findMany:async()=>[{id:'old'},{id:'valid'}]}},plans);
  const [valid,old] = await api.getPortfolio(principal);
  assert.ok(valid.scenario);
  assert.equal(old.scenario,null);
  assert.match(old.planError,/plan/i);
  const legacy = db.snapshot({versionNumber:1,createdAt:new Date(),siteFixedDailyClp:1n,tasks:[{plannedStart:null}]});
  assert.equal(legacy,null);
});

test('invalid publication data returns the same 422 as an invalid schedule', async () => {
  const { PlanRepository } = require('../api/dist/planning/plan-repository');
  const plans = Object.create(PlanRepository.prototype);
  plans.guard = {authorize:async()=>projectContext(principal,'norte','plan.publish')};
  await assert.rejects(plans.publish(principal,'norte',{expectedVersion:0, tasks:[]}), {status:422});
});
