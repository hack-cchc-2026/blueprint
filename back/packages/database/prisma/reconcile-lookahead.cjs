const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const migration = '0013_lookahead_plans';

// A prior db push can leave the Lookahead tables present without the Prisma
// migration entry. Never resolve a migration based on a single existing column.
// Compare against a copy of the checked-in DDL in the transaction's temp schema.
async function reconcileLookahead(prisma) {
  const [state] = await prisma.$queryRaw`
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'AgentMission'
       AND column_name = 'lookaheadPlanId') AS present,
      EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = ${migration}
        AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied,
      current_schema() AS schema`;
  if (!state.present || state.applied || state.schema !== 'public') return false;

  const statements = readFileSync(join(__dirname, 'migrations', migration, 'migration.sql'), 'utf8')
    .replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '10s'`;
    // All dynamic DDL comes directly from the static migration file. Add
    // only missing objects. An incompatible object rolls the transaction back.
    const keys = await tx.$queryRaw`
      SELECT cl.relname AS relation, c.conname AS name
      FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid
      WHERE cl.relnamespace = 'public'::regnamespace AND c.contype = 'f'`;
    for (const ddl of statements) {
      const key = /^ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)"/.exec(ddl);
      if (key && keys.some(k => k.relation === key[1] && k.name === key[2])) continue;
      const command = ddl.replace(/^CREATE (TABLE|UNIQUE INDEX|INDEX) /, 'CREATE $1 IF NOT EXISTS ')
        .replace('ADD COLUMN "lookaheadPlanId"', 'ADD COLUMN IF NOT EXISTS "lookaheadPlanId"');
      await tx.$executeRawUnsafe(command);
    }

    // Temporary stubs reproduce the referenced keys without copying site data.
    await tx.$executeRaw`CREATE TEMP TABLE "Tenant" (id text PRIMARY KEY) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "Project" ("tenantId" text, id text, PRIMARY KEY ("tenantId", id)) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "ProjectBuilding" (id text PRIMARY KEY) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "AgentMission" ("tenantId" text) ON COMMIT DROP`;
    await tx.$executeRaw`SET LOCAL search_path TO pg_temp, public`;
    for (const ddl of statements) {
      const command = ddl.startsWith('CREATE TABLE ')
        ? ddl.replace('CREATE TABLE ', 'CREATE TEMP TABLE ') + ' ON COMMIT DROP' : ddl;
      await tx.$executeRawUnsafe(command);
    }
    const missing = await tx.$queryRaw`
      WITH relations AS (
        SELECT oid, relname, relnamespace = pg_my_temp_schema() AS reference
        FROM pg_class WHERE relname IN ('LookaheadPlan','LookaheadTemplate','AgentMission')
        AND relnamespace IN (pg_my_temp_schema(), 'public'::regnamespace)
      ), objects AS (
        SELECT r.reference, r.relname, a.attname AS name,
          concat_ws(':', format_type(a.atttypid,a.atttypmod), a.attnotnull,
            pg_get_expr(d.adbin,d.adrelid)) AS definition
        FROM relations r JOIN pg_attribute a ON a.attrelid=r.oid
          LEFT JOIN pg_attrdef d ON d.adrelid=r.oid AND d.adnum=a.attnum
        WHERE a.attnum>0 AND NOT a.attisdropped AND (r.relname <> 'AgentMission' OR a.attname='lookaheadPlanId')
        UNION ALL
        SELECT r.reference, r.relname, c.conname, replace(pg_get_constraintdef(c.oid),'public.','')
        FROM relations r JOIN pg_constraint c ON c.conrelid=r.oid
        WHERE c.contype IN ('f','p') AND c.convalidated
        UNION ALL
        SELECT r.reference, r.relname, cl.relname,
          concat_ws(':', i.indisunique, split_part(pg_get_indexdef(i.indexrelid),' USING ',2))
        FROM relations r JOIN pg_index i ON i.indrelid=r.oid JOIN pg_class cl ON cl.oid=i.indexrelid
        WHERE i.indisvalid AND i.indisready
      )
      SELECT relname, name, definition FROM objects WHERE reference
      EXCEPT SELECT relname, name, definition FROM objects WHERE NOT reference`;
    if (missing.length) throw new Error('Incompatible Lookahead schema: ' +
      missing.map(m => m.relname + '.' + m.name).join(', '));
  }, { timeout: 45000 });
  console.log('Verified Lookahead columns, defaults, constraints and indexes against ' + migration);
  return true;
}

module.exports = { reconcileLookahead, migration };
