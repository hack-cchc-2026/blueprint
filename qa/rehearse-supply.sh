#!/bin/sh
# The private directory and optional worksite scenario arrive on stdin.
# The API container sees only qa/compose.yaml's internal network and fake providers.
set -eu
cd "$(dirname "$0")/.."
project="destraba-rehearsal-$(node -p 'crypto.randomUUID()')"
compose() {
  docker compose --env-file /dev/null -p "$project" -f qa/compose.yaml "$@"
}
trap 'compose down --volumes </dev/null' EXIT
compose up --build -d --wait api model worker </dev/null
compose exec -T -e SUPPLY_PRIVATE=1 api node --input-type=module --eval "$(cat qa/continuous-supply.mjs)"
