#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Reset bajo demanda — Condominio Mirador Sur (Constructora Mirador Sur SpA)
# Limpia alertas semanales, restricciones CPM, decisiones, lookahead, llamadas
# y restaura el stock de SAN-WC-01 a 1 en Cordillera ERP para re-testear E2E
# sin perder la empresa, usuarios, contactos ni la conexión WhatsApp/Twilio.
# ==============================================================================

TENANT_SLUG="${TENANT_SLUG:-constructora-mirador-sur-spa}"
ERP_URL="${ERP_URL:-http://127.0.0.1:3910}"

echo "1/4 Restaurando stock SAN-WC-01 = 1 en Cordillera ERP ($ERP_URL)..."
curl -sf -X PATCH "$ERP_URL/console/products/SAN-WC-01" \
  -H "Content-Type: application/json" \
  -H "x-erp-console: 1" \
  -H "Origin: $ERP_URL" \
  -d '{"stock":1,"reservedStock":0,"note":"Reset E2E Mirador Sur"}' >/dev/null

curl -sf -X PATCH "$ERP_URL/console/products/PTA-INT-80" \
  -H "Content-Type: application/json" \
  -H "x-erp-console: 1" \
  -H "Origin: $ERP_URL" \
  -d '{"stock":2,"reservedStock":0,"note":"Reset E2E Mirador Sur"}' >/dev/null || true

curl -sf -X PATCH "$ERP_URL/console/products/HER-TAL-01" \
  -H "Content-Type: application/json" \
  -H "x-erp-console: 1" \
  -H "Origin: $ERP_URL" \
  -d '{"stock":1,"reservedStock":0,"note":"Reset E2E Mirador Sur"}' >/dev/null || true

echo "2/4 Limpiando restricciones, decisiones y tareas previas en Postgres ($TENANT_SLUG)..."
docker exec destraba-postgres psql -U destraba -d destraba -v ON_ERROR_STOP=1 -c "
DO \$\$
DECLARE
  v_tenant_id text;
BEGIN
  SELECT id INTO v_tenant_id FROM \"Tenant\" WHERE slug = '$TENANT_SLUG' LIMIT 1;
  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Tenant % no encontrado en Postgres.', '$TENANT_SLUG';
  END IF;

  DELETE FROM \"ActionItem\" WHERE \"tenantId\" = v_tenant_id;
  DELETE FROM \"PlanningDecision\" WHERE \"tenantId\" = v_tenant_id;
  DELETE FROM \"PlanningConstraint\" WHERE \"tenantId\" = v_tenant_id;

  -- Asegurar reglas de notificación STOCK_SHORTAGE activas
  INSERT INTO \"NotificationRule\" (id, \"tenantId\", \"userId\", \"eventType\", channel, enabled, \"createdAt\", \"updatedAt\")
  SELECT
    'nr_' || substr(md5(u.id || r.channel), 1, 16),
    u.\"tenantId\",
    u.id,
    'STOCK_SHORTAGE',
    r.channel,
    true,
    NOW(),
    NOW()
  FROM \"User\" u
  JOIN (VALUES
    ('miguel@miradorsur.cl', 'CALL'),
    ('claudio@miradorsur.cl', 'WHATSAPP'),
    ('admin@miradorsur.cl', 'WHATSAPP')
  ) AS r(email, channel) ON u.email = r.email
  WHERE u.\"tenantId\" = v_tenant_id
  ON CONFLICT (\"userId\", \"eventType\", channel) DO UPDATE SET enabled = true, \"updatedAt\" = NOW();
END \$\$;
" >/dev/null

echo "3/4 Limpiando alertas semanales, lookahead y log de llamadas de $TENANT_SLUG en destraba-api..."
TENANT_ID="$(docker exec destraba-postgres psql -U destraba -d destraba -tAc "SELECT id FROM \"Tenant\" WHERE slug = '$TENANT_SLUG' LIMIT 1;")"
docker exec destraba-api node -e '
const fs = require("fs");
const tenantId = process.argv[1];
for (const file of ["/app/data/weekly-plan-alerts.json", "/app/data/lookahead-plans.json", "/app/data/voice-calls-log.json"]) {
  if (!fs.existsSync(file)) continue;
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (Array.isArray(raw)) {
    const kept = raw.filter(item => item.tenantId !== tenantId);
    fs.writeFileSync(file, JSON.stringify(kept, null, 2));
  } else if (raw && typeof raw === "object" && Array.isArray(raw.plans)) {
    raw.plans = raw.plans.filter(item => item.tenantId !== tenantId);
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
  }
}
' "$TENANT_ID"

echo "4/4 Reiniciando destraba-api para recargar estado limpio en memoria..."
(cd "$(dirname "$0")/.." && docker compose restart api >/dev/null)
for i in 1 2 3 4 5 6; do
  if curl -sf http://127.0.0.1:4000/api/v1/health >/dev/null; then
    echo "✅ Condominio Mirador Sur reseteado y listo para nueva prueba E2E."
    echo "   - ERP SAN-WC-01 = 1 u (OC-412 abierta)"
    echo "   - Reglas STOCK_SHORTAGE activas (Miguel CALL · Francisco/Claudio WHATSAPP)"
    echo "   - Excels listos en: blueprint/datasets/e2e-mirador-sur/"
    exit 0
  fi
  sleep 2
done
echo "⚠️ API tardando en responder; revisa docker logs destraba-api."
exit 1
