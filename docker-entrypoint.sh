#!/bin/sh
set -e

echo "[core-banking-trainer] Syncing Prisma schema with database..."
/opt/db-tools/node_modules/.bin/prisma db push --schema=/app/prisma/schema.prisma --skip-generate

echo "[core-banking-trainer] Running idempotent classroom seed..."
node /app/prisma/seed.cjs

echo "[core-banking-trainer] Starting Next.js standalone server on 0.0.0.0:${PORT:-3000}..."
exec node /app/server.js
