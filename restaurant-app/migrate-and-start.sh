#!/bin/sh
# Lokaler Fallback: config/env.LOCAL, falls DATABASE_URL nicht gesetzt ist
if [ -z "$DATABASE_URL" ]; then
  set -a; . ./config/env.LOCAL; set +a
fi
npm run build
./node_modules/.bin/prisma generate
./node_modules/.bin/prisma migrate deploy
node ./scripts/set-role-passwords.cjs
node ./dist/index.js
