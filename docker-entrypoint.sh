#!/bin/sh
set -e

echo "[core-banking-trainer] Syncing Prisma schema with database..."
/opt/db-tools/node_modules/.bin/prisma db push --schema=/app/prisma/schema.prisma --skip-generate

echo "[core-banking-trainer] Running idempotent classroom seed..."
NODE_PATH=/app/node_modules /opt/db-tools/node_modules/.bin/tsx /app/prisma/seed.ts

echo "[core-banking-trainer] Starting Next.js standalone server on 0.0.0.0:${PORT:-3000}..."
exec node /app/server.js
