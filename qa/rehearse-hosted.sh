#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
project="destraba-hosted-$(node -p 'crypto.randomUUID()')"
compose() { docker compose --env-file /dev/null -f qa/compose.yaml -p "$project" "$@"; }
trap 'compose down --volumes </dev/null' EXIT
compose build api
compose up -d --wait db redis
compose run -T -e QA_SKIP_FIELD="${QA_SKIP_FIELD:-false}" -e QA_DEMO_REPLIES="${QA_DEMO_REPLIES:-false}" -e QA_CHIEF="${QA_CHIEF:-false}" -e QA_BUSY_RETRY="${QA_BUSY_RETRY:-false}" -e QA_LATE_REPLY="${QA_LATE_REPLY:-false}" --rm --no-deps --entrypoint node \
  -v "$PWD/pilot:/app/pilot:ro" -v "$PWD/qa/private-supply-setup.cjs:/app/qa/private-supply-setup.cjs:ro" \
  -v "$PWD/qa/hosted-supply.cjs:/app/hosted-supply.cjs:ro" api hosted-supply.cjs
