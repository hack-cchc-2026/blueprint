#!/bin/sh
# The last published main applied 0007 before the dispatch branch landed.
set -eu
cd "$(dirname "$0")/.."
project="destraba-dispatch-upgrade-$$"
compose() { docker compose --env-file /dev/null -p "$project" -f qa/compose.yaml "$@"; }
sql() { compose exec -T db psql -qAt -v ON_ERROR_STOP=1 -U qa -d qa; }
trap 'compose down' EXIT
compose up -d --wait db
compose build api
compose run --rm --no-deps -e FROM_0008="${FROM_0008:-0}" -e FROM_0015="${FROM_0015:-0}" --entrypoint sh api -ec '
  prev=$(mktemp -d)
  mkdir "$prev/migrations"
  cp packages/database/prisma/schema.prisma "$prev/"
  if [ "$FROM_0015" = 1 ]; then
    # Building locations shipped independently, before the two planning migrations.
    cp -R packages/database/prisma/migrations/000[1-9]_* packages/database/prisma/migrations/001[0125]_* "$prev/migrations/"
  elif [ "$FROM_0008" = 1 ]; then
    cp -R packages/database/prisma/migrations/000[1-8]_* "$prev/migrations/"
  else
    cp -R packages/database/prisma/migrations/000[1-57]_* "$prev/migrations/"
  fi
  ./node_modules/.bin/prisma migrate deploy --schema "$prev/schema.prisma"
'
sql <<'SQL'
INSERT INTO "Tenant" (id,slug,name,"updatedAt") VALUES ('t','legacy','Constructora',now());
INSERT INTO "Project" (id,"tenantId",code,name,"workingHoursJson","updatedAt")
  VALUES ('p','t','CORD-01','Obra','{}',now());
INSERT INTO "ResourceItem" (id,"tenantId","projectId",sku,name,"resourceType",unit)
  VALUES ('r','t','p','SKU','Material','MATERIAL','kg');
INSERT INTO "PurchaseOrder" (id,"tenantId","projectId","resourceId","poNumber","supplierName",
  "orderedQty","dispatchedQty","remainingQty","dispatchRequested")
  SELECT 'po' || n,'t','p','r','OC' || n,'Proveedor',10,2,8,n=2 FROM generate_series(1,2) n;
SQL
if [ "${FROM_0008:-0}" = 1 ]; then
  # Keep both the archive and restored database on disposable storage inside the QA container.
  compose exec -T db sh -ec '
    pg_dump -U qa -Fc -f /tmp/pre-upgrade.dump qa
    createdb -U qa restored
    pg_restore -U qa --exit-on-error -d restored /tmp/pre-upgrade.dump
  '
  restored() { compose exec -T db psql -qAt -v ON_ERROR_STOP=1 -U qa -d restored; }
  test "$(echo 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL' | restored)" = 8
  test "$(echo 'SELECT id,"remainingQty" FROM "PurchaseOrder" ORDER BY id' | restored)" = 'po1|8
po2|8'
  echo "Synthetic 0008 backup restored and verified"
fi
if [ "${FROM_0015:-0}" = 1 ]; then
  sql <<'SQL'
INSERT INTO "PlanningConstraint" (id,"tenantId","projectId","wbsCode","taskName",cause,
  "sourceRef","sourceText","requiredQty","shortageQty","slipDays","updatedAt")
  VALUES ('c','t','p','SEM-01','Material','Faltante','SEM-01','Material',10,8,3,now());
SQL
fi
for run in 1 2; do
  compose run --rm --no-deps -e AUTO_SEED_DEMO=false --entrypoint npm api run db:migrate
done
test "$(echo 'SELECT count(*) FROM _prisma_migrations WHERE migration_name IN ($$0006_dispatch_whatsapp$$,$$0007_mission_delivery$$) AND finished_at IS NOT NULL' | sql)" = 2
test "$(echo 'SELECT id,"dispatchRequested","remainingQty" FROM "PurchaseOrder" WHERE "dispatchWaJobId" IS NULL AND "dispatchWaStatus" IS NULL ORDER BY id' | sql)" = 'po1|f|8
po2|t|8'
sql <<'SQL'
UPDATE "PurchaseOrder" SET "dispatchWaJobId"='job' WHERE id='po1';
DO $$ BEGIN
  UPDATE "PurchaseOrder" SET "dispatchWaJobId"='job' WHERE id='po2';
  RAISE EXCEPTION 'Duplicate dispatch job accepted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;
SQL
if [ "${FROM_0015:-0}" = 1 ]; then
  test "$(echo 'SELECT "slipKnown","supplyState","shortageQty" FROM "PlanningConstraint" WHERE id=$$c$$' | sql)" = 'f|PENDING|8'
  echo "Upgrade with 0015 already deployed, repeat deploy and unverified historical delay passed"
elif [ "${FROM_0008:-0}" = 1 ]; then
  test "$(echo 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL' | sql)" = "$(find back/packages/database/prisma/migrations -name migration.sql | wc -l | tr -d ' ')"
  sql <<'SQL'
SELECT "pendingErpReceiptQty" FROM "InventoryStock" LIMIT 0;
SELECT "supplyJson" FROM "PlanVersion" LIMIT 0;
SELECT "lookaheadConstraintId" FROM "HseAlert" LIMIT 0;
SELECT "payload" FROM "LookaheadState" LIMIT 0;
SELECT "payload" FROM "WeeklyUpload" LIMIT 0;
SELECT "supplyState" FROM "PlanningConstraint" LIMIT 0;
SELECT "verificationEvidence" FROM "ActionItem" LIMIT 0;
SELECT "fulfilledQty" FROM "InternalDispatch" LIMIT 0;
SQL
  echo "Upgrade from 0008, repeat deploy and order preservation passed"
else
  echo "Dispatch upgrade from 0007, repeat deploy and order preservation passed"
fi
