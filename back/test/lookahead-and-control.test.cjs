const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const {
  LookaheadService,
  computeIsoWeekNumber,
} = require('../api/dist/planning/lookahead.service');

const { AutomationsService } = require('../api/dist/automations/automations.service');
const { ContactsService } = require('../api/dist/contacts/contacts.service');

function createMockDependencies() {
  const plansTable = [];
  const templatesTable = [];
  const missionsTable = [];
  const sentWhatsapp = [];
  const auditEntries = [];

  const project = {
    id: 'proj_cord', status: 'ACTIVE',
    tenantId: 'ten_andes',
    code: 'CORD-01',
    name: 'Conjunto Cordillera',
    siteFixedDailyClp: 1200000,
    buildings: [
      { id: 'bld_norte', code: 'ED-N', name: 'Edificio Norte', floors: 7 },
      { id: 'bld_sur', code: 'ED-S', name: 'Edificio Sur', floors: 7 },
    ],
  };

  // The current projection, building revisions and mission reservations share
  // the same transaction. Keep returned values detached like the real client.
  const states = [];
  const prisma = {
    $transaction: async fn => fn(prisma),
    auditCounter: { upsert: async () => ({}) },
    hseAlert: { findMany: async () => [] },
    notificationRule: { findFirst: async () => null },
    userProjectRole: { findFirst: async ({ where }) => {
      const user = (await prisma.user.findMany()).find(u => u.id === where.userId);
      return user ? { user } : null;
    } },
    lookaheadLibrary: { findUnique: async () => null },
    lookaheadState: {
      create: async ({ data }) => {
        assert.ok(!states.some(r => r.buildingId === data.buildingId));
        states.push(structuredClone(data));
      },
      update: async ({ where, data }) => Object.assign(
        states.find(r => r.planId === where.tenantId_planId.planId), structuredClone(data)),
      updateMany: async ({ where, data }) => {
        const state = states.find(r => r.buildingId === where.buildingId && r.version === where.version);
        if (!state) return { count: 0 };
        Object.assign(state, structuredClone(data));
        return { count: 1 };
      },
      findFirst: async ({ where }) => structuredClone(states.find(r => r.tenantId === where.tenantId &&
        (!where.planId || where.planId === r.planId) && (!where.buildingId || where.buildingId === r.buildingId)) ?? null),
      findMany: async () => structuredClone(states),
    },
    missionAttempt: { create: async ({ data }) => {
      const m = missionsTable.find(m => m.id === data.missionId);
      const attempt = { ...data, id: 'a-' + m.id, createdAt: new Date() };
      m.attempts.push(attempt);
      return attempt;
    } },
    project: {
      findFirst: async ({ where }) =>
        where.id === project.id && where.tenantId === project.tenantId ? { ...project, lookaheadStates: structuredClone(states) } : null,
    },
    projectBuilding: {
      findFirst: async ({ where }) =>
        project.buildings.find((b) => where.projectId === project.id && b.id) || project.buildings[0],
    },
    resourceItem: {
      findMany: async () => [
        {
          sku: 'CER-6060',
          name: 'Porcelanato Rectificado 60x60 cm',
          unit: 'm2',
          stocks: [{ onHandQty: 10, availableQty: 10 }],
          purchaseOrders: [
            {
              poNumber: 'OC-901',
              supplierName: 'Cerámicas Santiago',
              remainingQty: 40,
              status: 'OPEN',
            },
          ],
        },
        {
          sku: 'ADH-25',
          name: 'Adhesivo Cerámico Flexible 25kg',
          unit: 'saco',
          stocks: [{ onHandQty: 30, availableQty: 30 }],
          purchaseOrders: [],
        },
      ],
    },
    budgetAccount: {
      findMany: async () => [
        { accountType: 'MATERIALES', budgetClp: 50000000, spentClp: 10000000, committedClp: 5000000 },
      ],
    },
    externalContact: {
      findMany: async () => [
        {
          id: 'cnt_sup_1',
          name: 'Carlos Proveedor',
          company: 'Cerámicas Santiago',
          contactType: 'SUPPLIER',
          roleLabel: 'Ejecutivo Despachos',
          phone: '+56911112222',
          email: 'despachos@ceramicassantiago.cl',
          preferredChannel: 'WHATSAPP',
          erpSupplierMatch: 'Cerámicas Santiago',
          isActive: true,
        },
        {
          id: 'cnt_sub_1',
          name: 'Pedro Subcontrato',
          company: 'Instalaciones Sanitarias Sur',
          contactType: 'SUBCONTRACTOR',
          roleLabel: 'Jefe Cuadrilla',
          phone: '+56933334444',
          email: 'pedro@sanitariassur.cl',
          preferredChannel: 'WHATSAPP',
          isActive: true,
        },
      ],
    },
    user: {
      findMany: async () => [
        {
          id: 'usr_chief',
          fullName: 'Juan Jefe de Obra',
          email: 'jefe@andes.cl',
          phone: '+56988887777',
          projectRoles: [{ role: 'FIELD_CHIEF' }, { role: 'SITE_CHIEF' }],
        },
        {
          id: 'usr_wh',
          fullName: 'Mario Bodeguero',
          email: 'bodega@andes.cl',
          phone: '+56955556666',
          projectRoles: [{ role: 'WAREHOUSE_KEEPER' }],
        },
      ],
    },
    lookaheadTemplate: {
      findMany: async ({ where }) => templatesTable.filter((t) => t.tenantId === where.tenantId),
      createMany: async ({ data }) => {
        for (const item of data) {
          const exists = templatesTable.some(
            (t) => t.tenantId === item.tenantId && t.key === item.key,
          );
          if (!exists) {
            templatesTable.push({
              id: `lt_${templatesTable.length + 1}`,
              ...item,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }
        }
        return { count: data.length };
      },
      upsert: async ({ where, update, create }) => {
        const idx = templatesTable.findIndex(
          (t) => t.tenantId === where.tenantId_key.tenantId && t.key === where.tenantId_key.key,
        );
        if (idx >= 0) {
          templatesTable[idx] = { ...templatesTable[idx], ...update, updatedAt: new Date() };
          return templatesTable[idx];
        }
        const row = { id: `lt_${templatesTable.length + 1}`, ...create, createdAt: new Date(), updatedAt: new Date() };
        templatesTable.push(row);
        return row;
      },
    },
    lookaheadPlan: {
      upsert: async ({where, create, update}) => plansTable.some(p => p.id === create.id)
        ? prisma.lookaheadPlan.update({ where, data: update })
        : prisma.lookaheadPlan.create({ data: create }),
      updateMany: async ({ where, data }) => {
        const plan = plansTable.find(p => p.id === where.id && p.tenantId === where.tenantId &&
          p.projectId === where.projectId && +p.updatedAt === +where.updatedAt);
        if (!plan) return { count: 0 };
        Object.assign(plan, structuredClone(data), { updatedAt: new Date(+plan.updatedAt + 1) });
        return { count: 1 };
      },
      create: async ({ data }) => {
        const row = { ...data, createdAt: new Date(), updatedAt: new Date(), project: { name: project.name, code: project.code } };
        plansTable.unshift(row);
        return row;
      },
      update: async ({ where, data }) => {
        const idx = plansTable.findIndex(
          (p) => p.id === where.tenantId_id.id && p.tenantId === where.tenantId_id.tenantId,
        );
        assert.ok(idx >= 0);
        plansTable[idx] = { ...plansTable[idx], ...data, updatedAt: new Date() };
        return plansTable[idx];
      },
      findFirst: async ({ where }) =>
        structuredClone(plansTable.find((p) => p.id === where.id && p.tenantId === where.tenantId) || null),
      findMany: async ({ where }) =>
        plansTable.filter((p) => {
          if (p.tenantId !== where.tenantId) return false;
          if (where.projectId && p.projectId !== where.projectId) return false;
          if (where.buildingId && p.buildingId !== where.buildingId) return false;
          if (where.OR) {
            return where.OR.some((cond) =>
              'buildingId' in cond ? p.buildingId === cond.buildingId : false,
            );
          }
          return true;
        }),
    },
    agentMission: {
      findFirst: async ({ where }) => {
        const m = missionsTable.find(m => Object.entries(where).every(([key, value]) => m[key] === value));
        return m ? { ...structuredClone(m), project, rule: null } : null;
      },
      updateMany: async ({ where, data }) => {
        const m = missionsTable.find(m => m.id === where.id && m.status === where.status && m.actorUserId === where.actorUserId);
        if (!m) return { count: 0 };
        Object.assign(m, data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        const m = {
          currentStepIndex: 0, slaMinutes: 30,
          id: `mis_${missionsTable.length + 1}`,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
          attempts: data.attempts?.create
            ? [{ id: `att_${missionsTable.length + 1}`, ...data.attempts.create, createdAt: new Date() }]
            : [],
        };
        missionsTable.unshift(m);
        return m;
      },
      findMany: async () => missionsTable,
      update: async ({ where, data }) => {
        const m = missionsTable.find((x) => x.id === where.id);
        if (m) Object.assign(m, data, { updatedAt: new Date() });
        return m;
      },
    },
    planningDecision: {
      findMany: async () => [],
    },
  };

  const aiService = {
    suggestChecklistConstraints: async () => null,
    generateTaskAutomationProposal: async () => ({
      name: 'Consultar lote y modelo de cerámica con Arquitectura',
      description: 'Validación técnica generada por IA',
      objectivePrompt: 'Confirmar modelo exacto de cerámica y tono de fragüe para piso 3.',
      channels: ['WHATSAPP', 'EMAIL'],
      targetType: 'ROLE',
      targetRole: 'FIELD_CHIEF',
      expectedFields: ['modelo_ceramica', 'tono_frague'],
    }),
  };

  const governance = {
    appendAuditEntry: async (_p, entry) => {
      auditEntries.push(entry);
    },
  };
  const voiceService = {
    createOutboundCall: async () => ({ status: 'SIMULATED', summary: 'Llamada agendada' }),
  };
  const whatsappService = {
    sendMessage: async (_ctx, payload) => {
      sentWhatsapp.push(payload);
      return { queued: true, jobId: `wa_${sentWhatsapp.length}` };
    },
  };

  const service = new LookaheadService(
    prisma,
    aiService,
    governance,
    voiceService,
    whatsappService,
    undefined,
    new AutomationsService(prisma, new ContactsService(prisma), governance, { emit() {} },
      {}, {}, voiceService, whatsappService),
  );

  const ctx = {
    userId: 'usr_chief',
    tenantId: 'ten_andes',
    tenantSlug: 'andes',
    tenantName: 'Constructora Andes SpA',
    email: 'jefe@andes.cl',
    fullName: 'Juan Jefe de Obra',
    tenantRole: 'TENANT_ADMIN',
    projectRoles: [{ projectId: 'proj_cord', role: 'SITE_ADMIN' }],
  };

  return { service, ctx, missionsTable, sentWhatsapp, auditEntries };
}

test('Lookahead preserves building history, supports N dynamic weeks, editable task automations, AgentMission activation and Control Summary', async () => {
  const { service, ctx, missionsTable, sentWhatsapp } = createMockDependencies();

  // 1. Upload first 4-week plan to Edificio Norte with explicit startDate
  const wb1 = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['semana', 'wbs', 'tarea', 'zona', 'modalidad', 'material', 'cantidad', 'unidad'],
    ['21', 'N-01', 'Instalar cerámica en baño piso 3', 'Piso 3', 'Por la casa', 'porcelanato', '28', 'm2'],
    ['22', 'N-02', 'Instalar WC sanitario', 'Piso 3', 'Subcontratista', 'wc', '12', 'unidad'],
    ['24', 'N-04', 'Pintura y sellos finales', 'Piso 3', 'Por la casa', '', '', ''],
  ]);
  XLSX.utils.book_append_sheet(wb1, ws1, 'Plan');
  const buf1 = XLSX.write(wb1, { type: 'buffer', bookType: 'xlsx' });

  const plan1 = await service.uploadLookaheadPlan(
    ctx,
    'proj_cord',
    { originalname: 'plan-edificio-norte-1.xlsx', buffer: buf1 },
    { buildingId: 'bld_norte', startDate: '2026-07-20' },
  );

  assert.equal(plan1.buildingId, 'bld_norte');
  assert.equal(plan1.buildingName, 'Edificio Norte');
  assert.equal(plan1.startWeekNumber, 21);
  assert.equal(plan1.endWeekNumber, 24);
  assert.equal(plan1.horizonWeeks, 4);
  assert.equal(computeIsoWeekNumber('2026-07-20'), 30);

  // Ceramic task has satisfied Adhesive (30 available >= 12) and unsatisfied Porcelain (10 < 28)
  const ceramicTask = plan1.tasks[0];
  const adhesiveCst = ceramicTask.constraints.find((c) => c.title.toLowerCase().includes('adhesivo'));
  const porcelainCst = ceramicTask.constraints.find((c) => c.title.toLowerCase().includes('porcelanato'));
  assert.equal(adhesiveCst.releaseStatus, 'LIBERADA');
  assert.equal(porcelainCst.releaseStatus, 'BLOQUEADA');
  assert.ok(ceramicTask.automations.length >= 2);
  // Satisfied adhesive constraint does NOT generate an unnecessary automation
  assert.equal(
    ceramicTask.automations.some((a) => a.constraintId === adhesiveCst.id),
    false,
  );

  // 2. Upload a second plan to Edificio Norte and one to Edificio Sur -> history is preserved and isolated
  const plan2 = await service.createBathroomDemoPlan(ctx, 'proj_cord', {
    buildingId: 'bld_norte',
    startDate: '2026-08-17',
  });
  await service.createBathroomDemoPlan(ctx, 'proj_cord', {
    buildingId: 'bld_sur',
    startDate: '2026-08-17',
  });

  const norteHistory = await service.listPlans(ctx, 'proj_cord', 'bld_norte');
  const surHistory = await service.listPlans(ctx, 'proj_cord', 'bld_sur');
  assert.equal(norteHistory.length, 2);
  assert.equal(surHistory.length, 1);

  // 3. Edit an existing task automation + switch another to FIELD_CHIEF_REMINDER + create a custom AI task automation
  const firstAuto = ceramicTask.automations[0];
  let editedPlan = await service.updateTaskAutomation(
    ctx,
    plan1.id,
    ceramicTask.id,
    firstAuto.id,
    {
      name: 'Consultar despacho urgente OC-901 y lote cerámica',
      objectivePrompt: 'Confirmar camión del viernes y lote rectificado 60x60.',
      channels: ['WHATSAPP', 'CALL'],
    },
  );

  const secondAuto = editedPlan.tasks[0].automations[1];
  editedPlan = await service.updateTaskAutomation(
    ctx,
    plan1.id,
    ceramicTask.id,
    secondAuto.id,
    {
      executionOwner: 'FIELD_CHIEF_REMINDER',
    },
  );

  editedPlan = await service.createTaskAutomation(ctx, plan1.id, ceramicTask.id, {
    name: 'Validar tipo de cerámica con inmobiliaria',
    generateWithAi: true,
  });
  assert.equal(
    editedPlan.tasks[0].automations[0].name,
    'Consultar despacho urgente OC-901 y lote cerámica',
  );

  // 4. Activate plan -> launches real AgentMissions independent of global AutomationRules (ruleId === null)
  const member = { ...ctx, tenantRole: 'MEMBER', projectRoles: [{ projectId: 'proj_cord', role: 'FIELD_CHIEF' }] };
  await assert.rejects(service.activatePlan(member, plan1.id), { status: 403 });
  assert.equal(missionsTable.length, 0);
  const activation = await service.activatePlan(ctx, plan1.id);
  assert.equal(activation.plan.status, 'ACTIVE');
  assert.ok(activation.launchedCount >= 3);
  assert.equal(missionsTable.length, activation.launchedCount);
  assert.ok(missionsTable.every((m) => m.ruleId === null && m.lookaheadPlanId === plan1.id));
  assert.ok(sentWhatsapp.length >= 2);
  assert.ok(sentWhatsapp.every(s => s.transportMode === 'sim'));
  assert.equal((await service.activatePlan(ctx, plan1.id)).launchedCount, 0);
  assert.equal(missionsTable.length, activation.launchedCount);
  assert.notEqual((await service.listPlans(ctx, 'proj_cord'))[0].id, plan1.id);
  await assert.rejects(service.getControlSummary(ctx, {
    projectId: 'proj_cord', buildingId: 'bld_sur', planId: plan1.id,
  }), { status: 404 });

  // 5. Control Summary separates Agent-Managed vs Chief-Reminder, quantifies CLP risk, and tracks weekly chart + HITL reprogramming
  let control = await service.getControlSummary(ctx, {
    projectId: 'proj_cord',
    buildingId: 'bld_norte',
    planId: plan1.id,
  });
  assert.ok(control.openRestrictions.agentManaged.length >= 2);
  assert.equal(control.openRestrictions.humanManaged.length, 1);
  assert.ok(control.financialImpact.preventiveRiskClp > 0);
  assert.equal(control.weeklyProgress.length, 4);

  // Mark task 1 completed and task 2 delayed + reprogrammed to next week with human approval
  await service.updateTaskCompletion(ctx, plan1.id, ceramicTask.id, {
    completionStatus: 'COMPLETED',
  });
  await service.updateTaskCompletion(ctx, plan1.id, plan1.tasks[1].id, {
    completionStatus: 'DELAYED',
    delayReason: 'Subcontratista atrasado en obra previa',
    moveToNextWeek: true,
  });
  const checkin = await service.triggerWeeklyCheckin(ctx, plan1.id, 1);
  assert.ok(checkin.messageSent.includes('Check-in Cierre Semanal'));
  assert.equal((await service.triggerWeeklyCheckin(ctx, plan1.id, 1)).launchedCount, 0);

  control = await service.getControlSummary(ctx, {
    projectId: 'proj_cord',
    buildingId: 'bld_norte',
    planId: plan1.id,
  });
  assert.equal(control.weeklyProgress[0].completedTasks, 1);
  assert.equal(control.financialImpact.delayedTasksCount, 1);
  assert.ok(control.financialImpact.actualDelayClp >= 2400000);
  assert.equal(control.weeklyCheckins.length, 1);
  void plan2;
});
