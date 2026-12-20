#!/bin/sh
# Uses two fresh databases because the original API checks mutate the demo seed.
set -eu
cd "$(dirname "$0")/.."
project="destraba-regression-$$"
export QA_UI_PORT=0
compose() {
  docker compose --env-file /dev/null -p "$project" -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml -f qa/erp.yaml "$@"
}
trap 'compose down' EXIT
compose up --build -d --wait web model worker erp
compose run --rm --no-deps checks
compose exec -T db createdb -U qa supply_pilot
portfolio_db=postgresql://qa:fixture@db:5432/supply_pilot
compose exec -T -e DATABASE_URL="$portfolio_db" api npm run db:migrate
compose cp qa/private-supply-setup.cjs api:/app/private-supply-setup.cjs
compose exec -T -e DATABASE_URL="$portfolio_db" api node < qa/private-supply-portfolio.cjs
compose down
compose up -d --wait web model worker erp
compose exec -T api npm run db:seed
compose exec -T -e HSE_PHASE=publish api node --input-type=module < qa/hse-restart.mjs
compose exec -T -e HISTORY_PHASE=write api node --input-type=module < qa/history-restart.mjs
compose exec -T -e SUPPLY_PHASE=start api node --input-type=module < qa/continuous-supply.mjs
compose restart api
compose up -d --wait api
compose exec -T -e SUPPLY_PHASE=resume api node --input-type=module < qa/continuous-supply.mjs
compose exec -T -e HISTORY_PHASE=read api node --input-type=module < qa/history-restart.mjs
compose exec -T -e HSE_PHASE=verify api node --input-type=module < qa/hse-restart.mjs
compose exec -T api node < qa/d03-scope.cjs
for suite in backoffice-scope d03 projects warehouse decisions weekly erp automations dispatch-browser-fixture; do
  compose exec -T api node --input-type=module < "qa/$suite.mjs"
done
QA_ERP_ORIGIN="http://$(compose port erp 3910)" node qa/regression-browser.mjs "http://$(compose port web 80)"
for suite in lifecycle hse-gates hse-follow-up finance-parity dispatch communications-signals projects-seed lookahead-control; do
  compose exec -T api node --input-type=module < "qa/$suite.mjs"
done
# Fail without printing a credential. The marker was supplied by the decisions test.
if compose logs web api | grep -Eq 'QA_QUERY_MARKER|events/stream[?]token='; then
  echo 'An event subscription query was logged' >&2
  exit 1
fi
echo 'HTTP, database, browser, communications and access log checks passed'
