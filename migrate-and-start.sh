#!/bin/sh
if [ ! -f .env ]; then
  cp config/env.LOCAL .env
fi
npm run build
./node_modules/.bin/prisma generate
./node_modules/.bin/prisma migrate deploy
node ./dist/index.js