#!/bin/sh
# sh qa/preproduction.sh · ensayo local de T2 sin credenciales ni red de producción.
# Requiere Docker Compose v2. No publica puertos. El API y la base se descartan al salir.
set -eu
cd "$(dirname "$0")/.."
project="destraba-preproduction-$$"
export ERP_CLIENT=destraba-demo ERP_USER=simulator ERP_PASSWORD=fixture-only
compose() {
  docker compose --env-file /dev/null -p "$project" -f qa/compose.yaml -f docker-compose.erp.yml -f - "$@" <<'YAML'
services:
  api:
    environment:
      QA_DISPOSABLE_ERP: "true"
      WA_TRANSPORT: sim
      EMAIL_TRANSPORT: sim
      VOICE_TRANSPORT: sim
    volumes:
      - ./preproduction.mjs:/app/preproduction.mjs:ro
      - ../datasets/planificacion-semanal-cordillera.csv:/qa/week.csv:ro
      - ../datasets/planificacion-bano-3-semanas.csv:/qa/lookahead.csv:ro
  erp:
    build: ../erp
    networks: [erp]
networks:
  erp: !override { internal: true }
YAML
}
trap 'compose down' EXIT
compose up --build --wait -d web model worker erp
compose exec -T api node preproduction.mjs
