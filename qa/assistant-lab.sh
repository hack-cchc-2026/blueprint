#!/bin/sh
# Explicit opt-in. Uses the real provider on a fresh, disposable database.
set -eu
cd "$(dirname "$0")/.."
project="destraba-assistant-$$"
export QA_UI_PORT=55588
compose() {
  docker compose --env-file "${QA_ENV_FILE:-.env}" -p "$project" \
    -f qa/compose.yaml -f qa/browser.yaml -f docker-compose.erp.yml \
    -f qa/erp.yaml -f qa/assistant-lab.yaml "$@"
}
trap 'compose down' EXIT
compose up --build -d --wait web erp
compose exec -T api node < qa/assistant-fixtures.cjs
compose restart api
compose up -d --wait api
node qa/assistant-check.mjs --lab "$@"
