#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
project="destraba-wa-$(node -p 'crypto.randomUUID()')"
compose() { docker compose --env-file /dev/null -f qa/compose.yaml -p "$project" "$@"; }
trap 'compose down --volumes </dev/null' EXIT
compose build worker
compose up -d redis
compose run --rm --no-deps -T -v "$PWD/qa/worker-rounds.cjs:/app/worker-rounds.cjs:ro" worker node worker-rounds.cjs
