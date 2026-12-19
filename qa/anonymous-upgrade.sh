#!/bin/sh
# sh qa/anonymous-upgrade.sh /ruta/privada/postgres.dump
# Solo respaldos confiables de 0008. No acepta una URL ni utiliza la base del entorno.
set -eu
test "$#" = 1 && test -s "$1" || { echo 'Se requiere un respaldo pg_dump -Fc de 0008.' >&2; exit 2; }
dump=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
cd "$(dirname "$0")/.."
image=$(docker build -q -f back/api/Dockerfile back)
db=$(docker run --rm -d --network none --tmpfs /var/lib/postgresql --tmpfs /anon:mode=1777 \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine)
trap 'docker stop "$db" >/dev/null' EXIT
pg() { docker exec -i "$db" "$@"; }
sql() { pg psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d "$1"; }
pg sh -ec 'for i in $(seq 1 40); do pg_isready -q -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1'
pg createdb -U postgres source_copy
pg createdb -U postgres rehearsal
for name in source_copy rehearsal; do
  flags=''
  if [ "$name" = rehearsal ]; then flags='--schema-only'; fi
  pg pg_restore --no-owner --no-acl --exit-on-error $flags -U postgres -d "$name" < "$dump"
done
history() {
  echo "SELECT checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name" | sql "$1"
}
expected=$(shasum -a 256 back/packages/database/prisma/migrations/000[1-8]_*/migration.sql | cut -d ' ' -f1)
test "$(history source_copy)" = "$expected" || { echo 'El esquema no corresponde a 0008.' >&2; exit 1; }
sql source_copy < qa/anonymize-0008.sql
test "$(history rehearsal)" = "$expected"
counts() {
  sql "$1" <<'SQL'
SELECT (SELECT count(*) FROM "Tenant"), (SELECT count(*) FROM "User"),
       (SELECT count(*) FROM "Project"), (SELECT count(*) FROM "UserTenantRole"),
       (SELECT count(*) FROM "UserProjectRole"), (SELECT count(*) FROM "ResourceItem"),
       (SELECT count(*) FROM "InventoryStock"), (SELECT count(*) FROM "PurchaseOrder"),
       (SELECT count(*) FROM "PlanVersion"), (SELECT count(*) FROM "GanttTask");
SQL
}
totals=$(counts source_copy)
test "$totals" = "$(counts rehearsal)"
# El único servidor es efímero y está aislado. Se elimina la copia privada antes de ejecutar código de la app.
pg dropdb -U postgres source_copy
sql rehearsal <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT FROM "User" WHERE email !~ '^u[0-9]+@example\.invalid$' OR "isActive" OR phone IS NOT NULL OR "passwordHash" <> 'disabled')
      OR EXISTS (SELECT FROM "ExternalContact") OR EXISTS (SELECT FROM "RefreshToken")
      OR EXISTS (SELECT FROM "SiteEvent") OR EXISTS (SELECT FROM "AuditLog")
      OR EXISTS (SELECT FROM "QrPoint") OR EXISTS (SELECT FROM "MissionAttempt") THEN
    RAISE EXCEPTION 'No se completó la anonimización';
  END IF;
  IF NOT EXISTS (SELECT FROM "PlanVersion") OR NOT EXISTS (SELECT FROM "InventoryStock")
     OR NOT EXISTS (SELECT FROM "PurchaseOrder") THEN RAISE EXCEPTION 'Muestra insuficiente'; END IF;
END $$;
SQL
echo "Filas preservadas por entidad antes de migrar: $totals"
# Comparación íntegra de las filas anteriores, descontando solo las dos columnas nuevas.
snapshot() {
  sql rehearsal <<'SQL'
SELECT to_jsonb(s) - 'pendingErpReceiptQty' FROM "InventoryStock" s ORDER BY id;
SELECT to_jsonb(s) - 'supplyJson' FROM "PlanVersion" s ORDER BY id;
SELECT to_jsonb(s) FROM "PurchaseOrder" s ORDER BY id;
SELECT to_jsonb(s) FROM "GanttTask" s ORDER BY id;
SQL
}
before=$(snapshot)
for run in 1 2; do
  docker run --rm --network "container:$db" -e DATABASE_URL=postgresql://postgres@127.0.0.1:5432/rehearsal \
    --entrypoint npm "$image" run db:migrate
  test "$totals" = "$(counts rehearsal)"
  test "$before" = "$(snapshot)"
done
test "$(history rehearsal)" = "$(shasum -a 256 back/packages/database/prisma/migrations/00*/migration.sql | cut -d ' ' -f1)"
sql rehearsal <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT FROM "InventoryStock" WHERE "pendingErpReceiptQty" IS DISTINCT FROM 0)
     OR EXISTS (SELECT FROM "PlanVersion" WHERE "supplyJson" IS NOT NULL)
     OR EXISTS (SELECT "lookaheadConstraintId" FROM "HseAlert") OR EXISTS (SELECT FROM "InternalDispatch")
     OR EXISTS (SELECT FROM "LookaheadState") OR EXISTS (SELECT FROM "LookaheadLibrary") THEN
    RAISE EXCEPTION 'Se detectaron valores iniciales inesperados';
  END IF;
END $$;
SQL
echo 'Anonymous upgrade 0008 to 0012, row preservation and repeat deploy passed'
