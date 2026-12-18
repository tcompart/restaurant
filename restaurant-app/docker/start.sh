#!/bin/sh
# Container start: in PROD the database schema is migrated first, the app starts only afterwards.
set -e

node_env=$(printf '%s' "${NODE_ENV}" | tr '[:lower:]' '[:upper:]' | tr -d '[:space:]')

if [ "${node_env}" = "PROD" ]; then
  if [ -z "$(printf '%s' "${DATABASE_URL}" | tr -d '[:space:]')" ]; then
    echo "DATABASE_URL must be set when NODE_ENV is PROD" >&2
    exit 1
  fi
  echo "Applying database migrations..."
  ./node_modules/.bin/prisma migrate deploy
else
  echo "NODE_ENV is '${NODE_ENV}', not PROD: skipping database migrations, using in-memory repositories."
fi

# exec: node becomes PID 1 and receives SIGTERM directly for a clean shutdown
exec node ./dist/index.js
