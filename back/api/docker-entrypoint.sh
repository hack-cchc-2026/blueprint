#!/bin/sh
set -e

node -e "require('@destraba/database').demoEnabled()"
npm run db:migrate
if [ "$AUTO_SEED_DEMO" = "true" ]; then
  npm run seed --workspace=@destraba/database
fi
exec node api/dist/main.js
