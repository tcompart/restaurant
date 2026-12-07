#!/bin/sh
if [ ! -f .env ]; then
  cp config/env.LOCAL .env
fi
npm run build
npx prisma generate --ignore-scripts
npx prisma migrate deploy --ignore-scripts
node ./dist/index.js