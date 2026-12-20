#!/bin/sh
# Requires the two named historical revisions. The database is disposable and
# contains only synthetic plans. Both the duplicate and mismatch are intentional.
set -eu
cd "$(dirname "$0")/.."
override=$(mktemp "${TMPDIR:-/tmp}/blueprint-pg18.XXXXXXXX")
cat >"$override" <<'YAML'
services:
  db:
    image: ghcr.io/railwayapp-templates/postgres-ssl:18
    environment:
      PGDATA: /var/lib/postgresql/data/pgdata
      PGPORT: 5432
    entrypoint: [/usr/local/bin/docker-entrypoint.sh]
    command: [postgres]
YAML
compose_upgrade() { docker compose --env-file /dev/null -p "lookahead-upgrade-$$" -f qa/compose.yaml -f "$override" "$@"; }
trap 'compose_upgrade down; unlink "$override"' EXIT
compose_upgrade up -d --wait db
compose_upgrade build api
git archive 854e8fc back/packages/database/prisma | compose_upgrade run --no-deps -T --rm --entrypoint sh api -ec '
mkdir /tmp/shared
tar xf - -C /tmp/shared
./node_modules/.bin/prisma migrate deploy --schema /tmp/shared/back/packages/database/prisma/schema.prisma
'
compose_upgrade exec -T db psql -U qa -d qa -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO "Tenant" (id, slug, name, "updatedAt") VALUES ('migration', 'migration', 'QA', CURRENT_TIMESTAMP);
INSERT INTO "Project" (id,"tenantId",code,name,"workingHoursJson","updatedAt") VALUES
  ('no-building','migration','QA1','No building','{}',now()),
  ('two-buildings','migration','QA2','Buildings','{}',now());
INSERT INTO "ProjectBuilding" (id, "tenantId","projectId",code,name,"updatedAt") VALUES
  ('north','migration','two-buildings','AAA','North',now()),('south','migration','two-buildings','BBB','South',now());
INSERT INTO "LookaheadState" ("tenantId","projectId","planId",version,payload) VALUES
  ('migration','no-building','p1',2,'{"id":"p1","title":"Plan 1","tasks":[],"uploadedAt":"2026-12-01T14:00:00.000Z"}'),
  ('migration','two-buildings','p2',5,'{"id":"p2","buildingId":"south","title":"Plan 2","tasks":[],"uploadedAt":"2026-12-02T14:00:00.000Z"}');
SQL
# Simulate the old db push. Prisma must report a duplicate column on deploy.
git show d3d3c20:back/packages/database/prisma/migrations/0013_lookahead_plans/migration.sql | compose_upgrade exec -T db psql -U qa -d qa -v ON_ERROR_STOP=1
if git archive d3d3c20 back/packages/database/prisma | compose_upgrade run --no-deps -T --rm --entrypoint sh api -ec '
mkdir /tmp/merged
tar xf - -C /tmp/merged
./node_modules/.bin/prisma migrate deploy --schema /tmp/merged/back/packages/database/prisma/schema.prisma
'; then echo "Expected a duplicate existing column"; exit 1; fi
test "$(compose_upgrade exec -T db psql -U qa -d qa -At -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL AND migration_name='0013_lookahead_plans'")" = 1
compose_upgrade exec -T db psql -U qa -d qa -v ON_ERROR_STOP=1 <<'SQL'
ALTER TABLE "LookaheadTemplate" ALTER COLUMN "learnedCount" SET DEFAULT 77;
DROP INDEX "LookaheadTemplate_tenantId_idx";
SQL
if compose_upgrade run --no-deps -T --rm --entrypoint sh api -ec 'npm run db:migrate'; then echo 'Failed to reject incompatible schema'; exit 1; fi
compose_upgrade exec -T db psql -U qa -d qa -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='LookaheadTemplate_tenantId_idx') THEN RAISE EXCEPTION 'Rollback expected'; END IF;
END $$;
ALTER TABLE "LookaheadTemplate" ALTER COLUMN "learnedCount" SET DEFAULT 0;
SQL
compose_upgrade run --no-deps -T --rm --entrypoint sh api -ec 'npm run db:migrate && npm run db:migrate'
compose_upgrade exec -T db psql -U qa -d qa -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
 IF (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL) < 21 OR
 EXISTS (SELECT 1 FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL) OR
 NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='LookaheadTemplate_tenantId_idx') OR
 (SELECT count(*) FROM "LookaheadState" WHERE ("planId"='p1' AND "buildingId" IS NULL AND version=2)
    OR ("planId"='p2' AND "buildingId"='south' AND version=5)) <> 2 OR
 (SELECT count(*) FROM "LookaheadPlan") <> 2 OR
 (SELECT count(*) FROM blueprint_recovery.lookahead_before_buildings) <> 2 OR
 (SELECT count(*) FROM pg_extension WHERE extname='vector') <> 1 THEN RAISE EXCEPTION 'Upgrade failed'; END IF;
END $$;
SELECT count(*) from "SupplyCase";
SELECT count(*) from "WeeklyUpload";
SELECT count(*) from "LookaheadPlan";
SELECT 'PASS upgrade from 854e8fc, 21 migrations, pgvector and both legacy plans preserved, repeat migration' AS result;
SQL
