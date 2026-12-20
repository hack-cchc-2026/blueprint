const { PrismaClient } = require('@prisma/client');
const { execFileSync } = require('node:child_process');
const prisma = new PrismaClient();
const { reconcileLookahead, migration } = require('./reconcile-lookahead.cjs');

function migrate(...args) {
  execFileSync('prisma', ['migrate', ...args], { stdio: 'inherit' });
}

async function main() {
  // Installations through D04 used db push. Only baseline that known layout;
  // unknown nonempty databases must be inspected before deploying migrations.
  const tables = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`;
  const names = tables.map(t => t.table_name);
  if (names.length && !names.includes('_prisma_migrations')) {
    const legacy = ['Tenant','User','Project','ProjectBuilding','UserProjectRole','BudgetAccount',
      'ResourceItem','InventoryStock','PurchaseOrder','SiteEvent','AuditLog','RefreshToken'];
    const fromMain = [...legacy, 'ExternalContact','QrPoint','PlanVersion','GanttTask','UfDailyRate',
      'PlanningConstraint','PlanningDecision','ActionItem','NotificationRule','AutomationRule',
      'AutomationRun','AgentMission','MissionAttempt'];
    const matches = layout => names.length === layout.length && layout.every(name => names.includes(name));
    if (!matches(legacy) && !matches(fromMain)) {
      throw new Error('Esquema sin historial desconocido. Se requiere revisión antes de migrar.');
    }
    const role = await prisma.$queryRaw`SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name='User' AND column_name='tenantRole'`;
    if (!role.length) throw new Error('Falta el rol de empresa del esquema anterior.');
    migrate('resolve', '--applied', '0001_baseline');
    if (matches(fromMain)) migrate('resolve', '--applied', '0002_main');
  }
  if (names.includes('_prisma_migrations') && await reconcileLookahead(prisma)) {
    migrate('resolve', '--applied', migration);
  }
  migrate('deploy');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
