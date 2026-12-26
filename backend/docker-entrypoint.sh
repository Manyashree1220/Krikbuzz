#!/bin/sh
set -eu

echo "[entrypoint] Running Prisma migrations (deploy)..."
node ./node_modules/prisma/build/index.js migrate deploy

echo "[entrypoint] Running idempotent database seed..."
node ./dist/prisma/seed.js

echo "[entrypoint] Starting KrikBuzz Live backend..."
exec node ./dist/src/server.js
