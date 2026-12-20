// Local preparation only. Use node qa/private-supply-setup.cjs after building
// back, or pipe this file to node - in /app of the API image. Supply env vars
// through the private launcher. stdout contains IDs, never phones or passwords.
'use strict';
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { existsSync } = require('node:fs');
const back = resolve(__dirname, '../back');
const api = createRequire(resolve(existsSync(back + '/api/dist') ? back : process.cwd(), 'package.json'));
const { z } = api('zod');
const { evaluateWorkingHoursWindow, WorkingHoursSchema } = api('@destraba/shared');

class SetupError extends Error {}
function check(condition, message) {
  if (!condition) throw new SetupError(message);
}

function options(env, now = new Date()) {
  check(env.AUTO_SEED_DEMO === 'false' && env.NODE_ENV !== 'demo', 'Desactiva la demo y su carga inicial.');
  for (const name of ['WA_TRANSPORT', 'VOICE_TRANSPORT', 'EMAIL_TRANSPORT']) {
    check(env[name] === 'sim', 'Para preparar la obra usa ' + name + '=sim.');
  }
  const url = new URL(env.DATABASE_URL);
  check(['postgresql:', 'postgres:'].includes(url.protocol) && url.pathname === '/supply_pilot' &&
    !url.searchParams.has('options') && (url.searchParams.get('schema') || 'public') === 'public',
    'Usa la base dedicada supply_pilot con el esquema public.');
  const defaults = { FIELD_WORKER: 'Cristopher', WAREHOUSE_KEEPER: 'Pancho', SITE_CHIEF: 'Claudio', SUPPLIER: 'Miguel' };
  const people = {};
  for (const [role, fallback] of Object.entries(defaults)) {
    const phone = env['SUPPLY_' + role + '_PHONE'];
    const name = env['SUPPLY_' + role + '_NAME'] || fallback;
    check(/^\+569\d{8}$/.test(phone) && /^[\p{L} .'-]{2,60}$/u.test(name), 'Revisa el contacto de ' + role + '.');
    people[role] = { phone, name };
  }
  check(new Set(Object.values(people).map(p => p.phone)).size === 4, 'Se requieren cuatro teléfonos distintos.');
  check(env.SUPPLY_WHATSAPP_SENDER === people.SUPPLIER.phone &&
    (!env.VOICE_ALLOWED_DESTINATION || env.VOICE_ALLOWED_DESTINATION === people.SUPPLIER.phone),
    'Verifica el emisor de WhatsApp y el único destino de voz del ensayo.');
  const timezone = 'America/Santiago';
  const local = evaluateWorkingHoursWindow(now, { timezone });
  const later = evaluateWorkingHoursWindow(new Date(+now + 3600000), { timezone });
  check(!!env.SUPPLY_START === !!env.SUPPLY_END, 'Define juntos SUPPLY_START y SUPPLY_END.');
  const workingHours = WorkingHoursSchema.parse({
    timezone, days: [local.localDay], start: env.SUPPLY_START || local.localTime, end: env.SUPPLY_END || later.localTime,
  });
  const label = z.string().trim().min(2).max(110).regex(/^[\p{L}\p{N} .()'_-]+$/u);
  const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/);
  const quantity = z.coerce.number().int().min(0).max(999999);
  const required = quantity.parse(env.SUPPLY_REQUIRED || 42);
  const stock = quantity.parse(env.SUPPLY_STOCK || 8);
  check(required > stock, 'La demanda debe superar el stock disponible.');
  return {
    people, workingHours, required, stock, shortage: required - stock,
    date: new Date(Date.parse(local.localDate) + 4 * 86400000).toISOString().slice(0, 10),
    tenantSlug: z.string().regex(/^[a-z0-9-]{2,40}$/).parse(env.WA_DEFAULT_TENANT_SLUG || 'piloto-obra'),
    projectCode: code.parse(env.WA_PROJECT_CODE || 'OBRA-01'),
    adminEmail: z.string().email().parse(env.SUPPLY_ADMIN_EMAIL || 'admin@piloto.example.test').toLowerCase(),
    password: z.string().min(16).refine(s => Buffer.byteLength(s) <= 72).parse(env.SUPPLY_ADMIN_PASSWORD),
    projectName: label.parse(env.SUPPLY_PROJECT_NAME || 'Edificio Alerce'),
    material: label.parse(env.SUPPLY_MATERIAL || 'Cerámicos esmaltados'),
    task: label.parse(env.SUPPLY_TASK || 'Revestimiento en segundo piso'),
    sku: code.parse(env.SUPPLY_SKU || 'CER-01'),
    order: code.parse(env.SUPPLY_ORDER || 'OC-PRUEBA-01'),
    wbs: code.parse(env.SUPPLY_WBS || 'REV-02'),
    weeklyRef: code.parse(env.SUPPLY_WEEKLY_REF || 'SEM-01'),
  };
}

async function prepare(tx, cfg) {
  const { initializeBudget } = api('@destraba/database');
  const bcrypt = api('bcryptjs');
  const { WeeklyPlanningService } = api('./api/dist/planning/weekly-planning.service');
  const { GovernanceService } = api('./api/dist/governance/governance.service');
  const { ContactsService } = api('./api/dist/contacts/contacts.service');
  const { candidates, definition, resolveAudience } = api('./api/dist/automations/supply-source');
  const { checkRule } = api('./api/dist/automations/supply-policy');

  const [state] = await tx.$queryRaw`
    SELECT current_database() AS db, current_schema() AS schema,
      EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = '0016_continuous_supply'
        AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrated`;
  check(state.db === 'supply_pilot' && state.schema === 'public' && state.migrated,
    'Se necesita la migración 0016 de la base de ensayo.');
  await tx.$executeRaw`LOCK TABLE "Tenant" IN EXCLUSIVE MODE`;
  check(await tx.tenant.count() === 0, 'La base ya contiene una constructora. No se modificó.');

  const { tenantSlug, projectCode, people, workingHours, adminEmail, required, stock, shortage } = cfg;
  const tenant = await tx.tenant.create({ data: { slug: tenantSlug, name: 'Ensayo privado de obra' } });
  const project = await tx.project.create({ data: {
    tenantId: tenant.id, name: cfg.projectName, code: projectCode, workingHoursJson: workingHours,
  } });
  const scope = { tenantId: tenant.id, projectId: project.id };
  await initializeBudget(tx, project);
  await tx.projectBuilding.create({ data: { ...scope, name: cfg.projectName, code: 'ED-01', floors: 5 } });
  async function member(role, fullName, email, phone, password) {
    const user = await tx.user.create({ data: {
      tenantId: tenant.id, fullName, email, phone,
      passwordHash: await bcrypt.hash(password ?? randomBytes(32).toString('hex'), 10),
      membership: { create: { role: role === 'SITE_ADMIN' ? 'TENANT_ADMIN' : 'MEMBER' } },
    }, include: { membership: true } });
    await tx.userProjectRole.create({ data: { ...scope, role, userId: user.id } });
    return user;
  }
  const admin = await member('SITE_ADMIN', 'Administración de obra', adminEmail, null, cfg.password);
  const ctx = {
    tenantId: tenant.id, tenantSlug, tenantName: tenant.name, userId: admin.id, email: adminEmail,
    tenantRole: admin.membership.role, rolesVersion: admin.membership.rolesVersion, fullName: admin.fullName,
    projectRoles: [{ projectId: project.id, role: 'SITE_ADMIN' }],
  };
  for (const role of ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SITE_CHIEF']) {
    await member(role, people[role].name, role.toLowerCase() + '@piloto.example.test', people[role].phone);
  }
  const supplierName = 'Insumos de prueba';
  await tx.externalContact.create({ data: {
    ...scope, ...people.SUPPLIER, company: supplierName, erpSupplierMatch: supplierName, contactType: 'SUPPLIER',
  } });
  const item = await tx.resourceItem.create({ data: {
    ...scope, sku: cfg.sku, name: cfg.material, unit: 'unidad', resourceType: 'MATERIAL',
  } });
  await tx.inventoryStock.create({ data: { ...scope, resourceId: item.id, onHandQty: stock, availableQty: stock } });
  const order = await tx.purchaseOrder.create({ data: {
    ...scope, resourceId: item.id, poNumber: cfg.order, supplierName,
    orderedQty: required, dispatchedQty: stock, remainingQty: shortage,
  } });
  const baseline = await tx.planVersion.create({ data: {
    ...scope, versionNumber: 1, authorId: admin.id, label: 'Línea base de ensayo', startDate: cfg.date,
    valuationDate: cfg.date, siteFixedDailyClp: project.siteFixedDailyClp,
    calendarJson: { calendar: 'CALENDAR_DAYS', workingHours },
  } });
  await tx.ganttTask.create({ data: {
    ...scope, planVersionId: baseline.id, wbsCode: cfg.wbs, name: cfg.task, durationDays: 3, predecessorsJson: [],
  } });
  // Keep the weekly import and its audit inside this same transaction. No ERP,
  // notification dispatcher, automation worker, voice or messaging client.
  const db = { project: tx.project, $transaction: async fn => fn(tx) };
  const audit = new GovernanceService(db);
  await audit.appendAuditEntry(tx, {
    ...scope, actorUserId: admin.id, actorEmail: adminEmail, action: 'SUPPLY_PILOT_CREATED',
    payload: { required, stock, version: 1, workingHours },
  });
  const weekly = new WeeklyPlanningService(db, audit, undefined, undefined, { weeklySupply: async () => null });
  const csv = 'WBS,gantt_ref,Partida,Fecha_Inicio,Material,Cantidad_Requerida,Unidad,Atraso_Dias\n' +
    [cfg.weeklyRef, cfg.wbs, cfg.task, cfg.date, cfg.material, required, 'unidad', 3].join(',') + '\n';
  const upload = await weekly.uploadWeeklyPlan(ctx, project.id, {
    originalname: 'semana-ensayo.csv', buffer: Buffer.from(csv),
  }, true);
  const [alert] = upload.alerts;
  check(upload.alerts.length === 1 && alert.shortageQty === shortage && alert.erpCheck.poNumber === cfg.order &&
    !alert.actions.length, 'No se pudo verificar la demanda de prueba.');
  const params = { targetMode: 'PO_SUPPLIER_MATCH', notifyChief: true, channelLadder: ['CALL', 'ESCALATE_INTERNAL'] };
  const rule = await tx.automationRule.create({ data: {
    ...scope, name: 'Coordinar abastecimiento de prueba', enabled: false, continuous: true,
    respectWorkingHours: true, triggerJson: { id: 'weekly', type: 'WEEKLY_PLAN_SHORTAGE', params: {} },
    conditionsJson: [], actionsJson: [{ id: 'supply', type: 'AGENTIC_CONTACT_MISSION', params }],
  } });
  checkRule(ctx, definition(rule));
  const matches = await candidates(tx, scope, definition(rule), new Date());
  check(matches.length === 1 && !matches[0].blocked && matches[0].remaining === shortage &&
    matches[0].constraintIds[0] === alert.constraintId && matches[0].orderId === order.id,
    'La regla debe seleccionar exactamente el faltante del ensayo.');
  const audience = await resolveAudience(tx, new ContactsService(tx), scope, supplierName, cfg.material, params);
  for (const [role, person] of Object.entries(people)) {
    check(!audience[role].reason && audience[role].phone === person.phone, 'Destinatario inválido para ' + role + '.');
  }
  return { ...scope, tenantSlug, projectCode, adminEmail, constraintId: alert.constraintId, ruleId: rule.id,
    orderId: order.id, resourceId: item.id, required, stock, shortage, workingHours, enabled: rule.enabled };
}

async function main() {
  const cfg = options(process.env);
  process.env.SUPPLY_PILOT = 'true';
  const { PrismaClient } = api('@destraba/database');
  const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  try {
    const result = await db.$transaction(tx => prepare(tx, cfg), { timeout: 30000 });
    console.log(JSON.stringify(result));
  } finally {
    await db.$disconnect();
  }
}

module.exports = { options };
if (require.main === module || module.id === '[stdin]') main().catch(error => {
  // Never include driver messages, which can contain input records or URLs.
  console.error(error instanceof SetupError ? error.message :
    'No se preparó el ensayo. Revisa variables, compilación y base de datos. ' +
      (/^P\d{4}$/.test(error.code) ? error.code : error.name));
  process.exitCode = 1;
});
