// Exclusively via the disposable regression stack. No provider access.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@destraba/database';
assert.equal(process.env.NODE_ENV,'test');
assert.equal(process.env.WA_CLIENT_ID,'isolated-qa');
const db = new PrismaClient();
const slug = 'fl-' + randomUUID();
const password = 'QA-Destraba2026!';
async function api(path, session, data, status = data ? 201 : 200) {
  const form = data instanceof FormData;
  const res = await fetch('http://web/api/v1/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { ...(session && { authorization:'Bearer ' + session.accessToken }), ...(!form && {'content-type':'application/json'}) },
    body: form ? data : JSON.stringify(data),
  });
  const result = await res.json();
  assert.equal(res.status,status, path + ' ' + result.message);
  return result;
}
try {
  const admin = await api('auth/register-tenant',null,{companyName:'Ensayo de abastecimiento',companySlug:slug,
    fullName:'Administración',email:slug+'@example.test',password});
  const projectId = admin.user.projectRoles[0].projectId;
  const scope = {tenantId:admin.user.tenant.id, projectId};
  const path = 'planning/projects/'+projectId;
  const read = () => api(path,admin);
  const receive = (body, status) => api('projects/'+projectId+'/material-receipts', admin, body,status);
  const steel = await receive({quantity:5,material:{kind:'new',name:'Acero',sku:'AC-01',unit:'kg'},idempotencyKey:randomUUID()});
  const po = await db.purchaseOrder.create({data:{...scope,resourceId:steel.resourceId,poNumber:'OC-123',supplierName:'Proveedor',orderedQty:15,remainingQty:15}});
  await api(path+'/plans',admin,{expectedVersion:0,calendar:'CALENDAR_DAYS',startDate:'2026-12-14',valuationDate:'2026-12-16',
    siteFixedDailyClp:'1200000',ufRate:null,tasks:[{wbs:'B',name:'Losa',durationDays:4,predecessors:[]}]});
  const upload = (row, automatic, status) => {
    const form = new FormData();
    form.set('projectId',projectId);
    if(automatic !== undefined) form.set('autoDispatch',String(automatic));
    form.set('file',new Blob(['WBS,Partida,Fecha_Inicio,Material,Cantidad,Unidad,atraso_dias\n'+row+'\n']),'week.csv');
    return api('planning/weekly/upload',admin,form,status);
  };
  const row='B,Losa,2026-12-16,Acero,20,kg,3';
  const first = await upload(row);
  const a = first.alerts[0];
  assert.equal(a.shortageQty,15);
  const approve = 'planning/weekly/alerts/'+a.id+'/action';
  await api(approve,admin,{action:'approve'});
  let detail = await read();
  assert.equal(detail.scenario.totalClp,'3600000','Authorizing dispatch alone must not erase risk');
  assert.equal(detail.constraints[0].supplyState,'AUTHORIZED');
  assert.equal(detail.actionItems.length,1);
  const task = path+'/tasks/'+detail.actionItems[0].id;
  const confirm = {action:'commit', evidence:'Proveedor confirma entrega el martes',promisedDate:'2026-12-15'};
  await api(task,admin,confirm);
  assert.equal((await read()).constraints[0].supplyState,'COMMITTED');
  const repeat=await upload(row,false);
  assert.equal(repeat.alerts[0].constraintId,a.constraintId);
  await api('planning/weekly/alerts/'+repeat.alerts[0].id+'/action',admin,{action:'approve'},409);
  const complete={action:'complete',evidence:'Guía y entrega comprobadas'};
  const verify={action:'verify',evidence:'Jefatura verificó el material en el frente'};
  await api(task,admin,complete,409);
  const partial={quantity:6,material:{kind:'existing',resourceId:steel.resourceId},purchaseOrderId:po.id,guide:'G-214',idempotencyKey:randomUUID()};
  const one = await receive(partial);
  assert.equal((await receive(partial)).folio,one.folio);
  await receive({...partial,guide:'Otra'},409);
  await receive({...partial,idempotencyKey:randomUUID()},409);
  await receive({...partial,guide:'G-215',quantity:10,idempotencyKey:randomUUID()},409);
  detail = await read();
  assert.equal(detail.constraints.length,1);
  assert.deepEqual([detail.constraints[0].supplyState,detail.constraints[0].shortageQty,detail.scenario.totalClp],['PARTIAL',9,'3600000']);
  const order = () => db.purchaseOrder.findUniqueOrThrow({where:{id:po.id}});
  assert.equal((await order()).remainingQty,9);
  await receive({...partial,guide:'G-215',quantity:9,idempotencyKey:randomUUID()});
  assert.equal((await order()).remainingQty,0);
  assert.equal((await upload(row,false)).alertCount,0);
  detail = await read();
  assert.deepEqual([detail.constraints[0].supplyState,detail.constraints[0].shortageQty,detail.scenario.totalClp],['RECEIVED',0,'0']);
  assert.equal(detail.actionItems.length,1);
  const member = async role => {
    const email=role+'-'+slug+'@example.test';
    await api('users',admin,{email,password,fullName:'QA '+role,projectAssignments:[{projectId,role}]});
    return api('auth/login',null,{email,password});
  };
  const buyer=await member('PROCUREMENT'), chief=await member('SITE_CHIEF'), auditor=await member('AUDITOR_ITO');
  await api(task,auditor,complete,403);
  await api(task,chief,verify,409);
  await api(task,buyer,{action:'complete',evidence:' '},400);
  await api(task,buyer,complete);
  await api(task,buyer,verify,403);
  await api(task,chief,verify);
  await api(task,chief,verify,409);
  detail=await read();
  assert.deepEqual([detail.actionItems[0].status,detail.constraints[0].status,detail.constraints[0].supplyState],['VERIFIED','RESOLVED','VERIFIED']);
  assert.deepEqual(detail.actionItems[0].receipts.map(r => [r.guide,r.poNumber,r.quantity]),[
    ['G-214','OC-123',6], ['G-215','OC-123',9],
  ]);
  assert.equal(detail.actionItems[0].completionEvidence,complete.evidence);
  assert.equal(detail.actionItems[0].verificationEvidence,verify.evidence);
  const missing=await upload('D,Entrega,2026-12-21,,,,');
  assert.deepEqual(missing.unverifiedWbs,['D']);
  const incomplete=await upload('Z,Malla,2026-12-21,Acero,1,,0');
  assert.deepEqual([incomplete.unverifiedWbs,incomplete.alertCount],[['Z'],0]);
  await upload(row+'0.3',false,400);
  const next=await upload('SEM,Acero,2026-12-20,Acero,50,kg,');
  const id=next.alerts[0].constraintId;
  detail=await read();
  assert.ok(detail.scenario.unmodeledConstraintIds.includes(id));
  const revise=path+'/constraints/'+id+'/estimate';
  const update={wbsCode:'B',slipDays:3,evidence:'Confirmación de plazo por proveedor',expectedUpdatedAt:detail.constraints.find(c=>c.id===id).updatedAt};
  await api(revise,auditor,update,403);
  await api(revise,admin,update);
  await api(revise,admin,update,409);
  assert.equal((await read()).scenario.totalClp,'3600000');
  const proposal={constraintId:id,costClp:'400000',recoverDays:3};
  const simulation=await api(path+'/simulate',admin,proposal);
  const approved=await api(path+'/decisions',admin,{...proposal,status:'APPROVED',expectedRevision:simulation.revision,idempotencyKey:randomUUID()});
  assert.equal(approved.constraints.find(c=>c.id===id).status,'CONFIRMED');
  assert.equal(approved.scenario.totalClp,'400000');
  assert.equal(approved.actionItems.find(t=>t.decisionId===approved.receipt.id).constraintId,id);
  // Split a receipt in chronological order. A stale approval cannot act on the old balance.
  const copper=await receive({quantity:1,material:{kind:'new',name:'Cobre',sku:'CU-01',unit:'kg'},idempotencyKey:randomUUID()});
  const split=await upload('T2,Losa,2026-12-20,Cobre,6,kg,1\nT1,Malla,2026-12-19,Cobre,4,kg,2');
  const [t1,t2]=split.alerts;
  assert.equal(t1.wbsCode,'T1');
  const applied=await receive({quantity:5,material:{kind:'existing',resourceId:copper.resourceId},guide:'CU-1',idempotencyKey:randomUUID()});
  assert.deepEqual(applied.allocations.map(x=>[x.constraintId,x.quantity,x.shortageQty]),[[t1.constraintId,3,0],[t2.constraintId,2,4]]);
  const act='planning/weekly/alerts/'+t2.id+'/action';
  await api(act,admin,{action:'approve'},409);
  await api(act,admin,{action:'approve',expectedShortageQty:4});
  assert.equal((await read()).constraints.find(c=>c.id===t2.constraintId).shortageQty,4);
  console.log('Lifecycle · stock, order, partial receipts, retry, reimport, evidence, role gates, CPM and full recovery passed');
} finally { await db.$disconnect(); }
