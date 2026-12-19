#!/bin/sh
# Container start. Migrations and role passwords are NOT handled here (admin credentials must not
# reach the running app); run `npm run db:deploy` with the admin DATABASE_URL from CI/your machine.
set -e

node_env=$(printf '%s' "${NODE_ENV}" | tr '[:lower:]' '[:upper:]' | tr -d '[:space:]')

if [ "${node_env}" = "PROD" ]; then
  for name in RESERVATION_DATABASE_URL AUTH_DATABASE_URL; do
    eval "value=\${$name}"
    if [ -z "$(printf '%s' "${value}" | tr -d '[:space:]')" ]; then
      echo "${name} must be set when NODE_ENV is PROD" >&2
      exit 1
    fi
  done
  if [ -n "$(printf '%s' "${DATABASE_URL}" | tr -d '[:space:]')" ]; then
    echo "DATABASE_URL (admin) must not be set on the running app; remove the Fly secret" >&2
    exit 1
  fi
else
  echo "NODE_ENV is '${NODE_ENV}', not PROD: using in-memory repositories."
fi

exec node ./dist/index.js
