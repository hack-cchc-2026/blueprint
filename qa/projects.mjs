// Run in the disposable QA API container with node --input-type=module < qa/projects.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@destraba/database';

assert.equal(process.env.NODE_ENV, 'test');
assert.equal(process.env.WA_CLIENT_ID, 'isolated-qa');
const db = new PrismaClient();
const suffix = randomUUID();
const password = 'ProjectQA2026!';
async function request(token, path, data, method = data ? 'POST' : 'GET', expected = method === 'POST' ? 201 : 200) {
  const r = await fetch('http://localhost:3000/api/v1/' + path, {
    method, signal: AbortSignal.timeout(10000), body: JSON.stringify(data),
    headers: { 'Content-Type':'application/json', ...(token && { Authorization:'Bearer ' + token }) },
  });
  const result = await r.json();
  if (expected === null) return r.status;
  assert.equal(r.status, expected, method + ' ' + path + ' returned ' + r.status + ' ' + result.message);
  return result;
}
async function race(calls, statuses) {
  assert.deepEqual((await Promise.all(calls)).sort(), statuses);
}
try {
  const { accessToken: admin, user } = await request(null, 'auth/register-tenant', {
    companySlug: 'pr-' + suffix, companyName:'Constructora QA', fullName:'Admin QA',
    email:suffix + '@example.test', password,
  });
  const initial = user.projectRoles[0].projectId;
  const initialPath = 'projects/' + initial;
  const plan = 'planning/projects/' + initial;
  await request(admin, plan + '/plans', {
    expectedVersion:0, calendar: 'CALENDAR_DAYS', siteFixedDailyClp:'1234000',
    startDate:'2027-03-01', valuationDate:'2027-03-02', ufRate:null,
    tasks:[{wbs:'A',name:'Excavación',durationDays:3,predecessors:[]}],
  });
  await request(admin, initialPath, { siteFixedDailyClp:0, name:'Nueva obra' }, 'PATCH');
  assert.equal((await request(admin, plan)).current.siteFixedDailyClp, '1234000');
  const workingHours = { days:['FRI'], start:'07:00', end:'16:00', holidays:['2027-03-12'], timezone:'Europe/Berlin' };
  const project = await request(admin,'projects',{code:'PR-02', name:'Obra secundaria',workingHours});
  const scope = {tenantId:user.tenant.id, projectId:project.id};
  const path = 'projects/' + project.id;
  const read = async () => (await request(admin,'projects')).find(p => p.id === project.id);
  const patch = (suffix,data,expected = 200) => request(admin,path+suffix,data,'PATCH',expected);
  // The opening hours and general editor both read the same project revision.
  const expectedUpdatedAt = project.updatedAt;
  await race([
    patch('',{ expectedUpdatedAt, name:'Otra obra' },null),
    patch('/working-hours',{ expectedUpdatedAt, start:'06:30' },null),
  ],[200,409]);
  await Promise.all([patch('/working-hours',{start:'05:40'}),patch('/working-hours',{end:'16:40'})]);
  assert.deepEqual((await read()).workingHoursJson, {...workingHours,start:'05:40',end:'16:40'});
  console.log('Projects · published costs, concurrent project edits and partial schedule changes passed');

  const building = {code:' QA ',name:'Torre A',floors:5,location:' Acceso norte ',latitude:-33.45,longitude:-70.65};
  await request(admin,path+'/buildings',{...building,longitude:null},'POST',400);
  await race([' QA ','qa'].map(code => request(admin,path+'/buildings',{...building,code},'POST',null)), [201,409]);
  const [tower] = (await read()).buildings;
  assert.deepEqual([tower.location,tower.latitude,tower.longitude],['Acceso norte',-33.45,-70.65]);
  const buildingPath = '/buildings/' + tower.id;
  for (const invalid of [{latitude:null},{longitude:0},{latitude:86,longitude:0},{latitude:0,longitude:181}]) {
    await patch(buildingPath,invalid,400);
  }
  await race([6,7].map(floors => patch(buildingPath,{floors,expectedUpdatedAt:tower.updatedAt},null)), [200,409]);
  const remove = (href, stamp, code) => request(admin, href + '?expectedUpdatedAt=' + encodeURIComponent(stamp),
    undefined, 'DELETE', code);
  await remove(path + buildingPath,tower.updatedAt,409);
  const [edited] = (await read()).buildings;
  assert.deepEqual([edited.latitude,edited.longitude],[-33.45,-70.65]);
  await patch(buildingPath,{latitude:0,longitude:0});
  const [moved] = (await read()).buildings;
  assert.deepEqual([moved.latitude,moved.longitude,moved.location],[0,0,'Acceso norte']);
  await patch(buildingPath,{latitude:null,longitude:null,location:null});
  const [updated] = (await read()).buildings;
  assert.deepEqual([updated.latitude,updated.longitude,updated.location],[null,null,null]);
  await remove(initialPath + buildingPath,updated.updatedAt,404);
  await remove(path + buildingPath,updated.updatedAt,200);
  assert.deepEqual((await read()).buildings,[]);
  console.log('Projects · duplicate building races, conflicting edits and stale/wrong-site deletion passed');

  const stock = '/material-receipts';
  const receive = (body,code=201) => request(admin,path+stock,body,'POST',code);
  const material = {kind:'new',sku:' QA-MAT ',name:'Acero',unit:'kg'};
  const original = {quantity:4.5,material,idempotencyKey:randomUUID()};
  const [first, replay] = await Promise.all([receive(original),receive(original)]);
  assert.deepEqual(first,replay);
  const resourceId = first.resourceId;
  await db.inventoryStock.update({where:{id:first.id},data:{availableQty:3,reservedQty:1.5}});
  const addition = {material:{kind:'existing',resourceId},quantity:0.125,idempotencyKey:randomUUID()};
  await Promise.all([receive(addition), receive(addition), receive({...addition,idempotencyKey:randomUUID()})]);
  await receive({...addition,quantity:1},409);
  await receive({...addition,idempotencyKey:'invalid'},400);
  await receive({...addition,quantity:1e-8},400);
  assert.deepEqual(await receive(original),first);
  const persisted = await read();
  assert.equal(persisted.stocks.length,1);
  const [balance] = persisted.stocks;
  assert.deepEqual([balance.onHandQty,balance.availableQty,balance.reservedQty],[4.75,3.25,1.5]);
  await request(admin,initialPath+stock,addition,'POST',404);
  const other = await request(admin,initialPath+stock,original);
  assert.notEqual(other.resourceId,resourceId);
  console.log('Projects · receipt replay, reservation integrity, simultaneous increments and per-site keys passed');

  const foreign = (await request(null,'auth/login',{email:'admin@litoral.cl',password:'Destraba2026!'})).accessToken;
  for (const [endpoint,data,method] of [['', {name:'Otra obra'}, 'PATCH'], ['/buildings',building,'POST'],
    ['/working-hours',{start:'06:15'},'PATCH'], [stock,original,'POST']]) {
    await request(foreign,path+endpoint,data,method,404);
  }
  await db.project.update({where:{id:project.id},data:{status:'ARCHIVED'}});
  assert.equal(await read(),undefined);
  await patch('',{name:'Nueva obra'},404);
  await patch('/working-hours',{days:['WED']},404);
  await request(admin,path+'/buildings',building,'POST',404);
  await receive(original,404);
  const entries = await db.auditLog.findMany({where:scope,orderBy:{createdAt:'asc'}});
  assert.equal(entries.filter(e => e.action === 'MATERIAL_RECEIVED').length,3);
  assert.equal(entries.length,12);
  for (const [i,entry] of entries.entries()) {
    assert.equal(entry.prevHash,i ? entries[i-1].entryHash : 'GENESIS');
    assert.ok(entry.entryHash && entry.folio && entry.actorUserId === user.id);
  }
  console.log('Projects · cross-tenant writes, archived sites and single ordered audit per change passed');
} finally {
  await db.$disconnect();
}
