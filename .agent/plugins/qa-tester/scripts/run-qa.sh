#!/usr/bin/env bash
# QA Tester — 6-layer runner. Usage (from repo root):
#   bash .agent/plugins/qa-tester/scripts/run-qa.sh          # all layers
#   bash .agent/plugins/qa-tester/scripts/run-qa.sh 1 2 5    # selected layers
# Output: qa-reports/<RUN_ID>/{logs/*, summary.json}. Never touches prisma/dev.db.
set -u

PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$PLUGIN_DIR/../../.." && pwd)"
cd "$ROOT" || exit 1

LAYERS=("$@")
[ ${#LAYERS[@]} -eq 0 ] && LAYERS=(1 2 3 4 5 6)
want() { for l in "${LAYERS[@]}"; do [ "$l" = "$1" ] && return 0; done; return 1; }

RUN_ID="${QA_RUN_ID:-$(date +%Y-%m-%d_%H%M)}"
RUN_DIR="$ROOT/qa-reports/$RUN_ID"
LOG="$RUN_DIR/logs"
mkdir -p "$LOG"
export QA_RUN_DIR="$RUN_DIR"
PORT="${QA_PORT:-3100}"
export QA_BASE_URL="http://localhost:$PORT"
TEST_DB_URL="file:./qa-test.db"

SUMMARY="$RUN_DIR/summary.json"
echo "{\"runId\":\"$RUN_ID\",\"gitSha\":\"$(git rev-parse --short HEAD 2>/dev/null)\",\"dirty\":$([ -n "$(git status --porcelain 2>/dev/null)" ] && echo true || echo false),\"steps\":[" > "$SUMMARY"
FIRST=1
step() { # step <layer> <name> <logfile> <cmd...>
  local layer="$1" name="$2" logf="$3"; shift 3
  local t0=$(date +%s)
  echo "▶ [L$layer] $name"
  "$@" > "$LOG/$logf" 2>&1
  local code=$?
  local dt=$(( $(date +%s) - t0 ))
  echo "  ↳ exit=$code (${dt}s) → logs/$logf"
  [ $FIRST -eq 0 ] && echo "," >> "$SUMMARY"; FIRST=0
  printf '{"layer":%s,"name":"%s","exit":%s,"seconds":%s,"log":"logs/%s"}' "$layer" "$name" "$code" "$dt" "$logf" >> "$SUMMARY"
  return $code
}

SERVER_PID=""
start_server() {
  [ -n "$SERVER_PID" ] && return 0
  echo "▶ Preparing isolated test DB (prisma/qa-test.db) + server on :$PORT"
  rm -f prisma/qa-test.db prisma/qa-test.db-journal
  DATABASE_URL="$TEST_DB_URL" npx prisma db push --skip-generate --accept-data-loss > "$LOG/test-db.log" 2>&1 &&
  DATABASE_URL="$TEST_DB_URL" npx tsx prisma/seed.ts >> "$LOG/test-db.log" 2>&1 || { echo "  ↳ test DB setup failed"; return 1; }
  if [ -d .next ] && [ -f .next/BUILD_ID ]; then
    DATABASE_URL="$TEST_DB_URL" SESSION_SECRET="${SESSION_SECRET:-qa-ephemeral-session-secret-2026}" npx next start -p "$PORT" > "$LOG/server.log" 2>&1 &
  else
    DATABASE_URL="$TEST_DB_URL" SESSION_SECRET="${SESSION_SECRET:-qa-ephemeral-session-secret-2026}" npx next dev -p "$PORT" > "$LOG/server.log" 2>&1 &
  fi
  SERVER_PID=$!
  for _ in $(seq 1 90); do
    curl -s -o /dev/null "http://localhost:$PORT/api/auth/session" && { echo "  ↳ server up (pid $SERVER_PID)"; return 0; }
    sleep 1
  done
  echo "  ↳ server failed to start (see logs/server.log)"; return 1
}
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  pkill -f "next (start|dev) -p $PORT" 2>/dev/null
  rm -f prisma/qa-test.db prisma/qa-test.db-journal prisma/qa-test.db-shm prisma/qa-test.db-wal
}
trap cleanup EXIT

if want 1; then
  step 1 "typecheck" "l1-typecheck.log" npx tsc --noEmit
  step 1 "prisma-validate" "l1-prisma.log" npx prisma validate
  step 1 "lint" "l1-lint.log" bash -c 'if compgen -G "eslint.config.*" >/dev/null || compgen -G ".eslintrc*" >/dev/null; then npm run lint; else echo "NO_ESLINT_CONFIG: lint layer not configured"; exit 3; fi'
  step 1 "npm-audit" "l1-audit.log" npm audit --omit=dev
fi
if want 2; then
  step 2 "unit+coverage" "l2-unit.log" npx vitest run --coverage --coverage.provider=v8 --coverage.include='src/engines/**' --coverage.include='src/lib/**' --coverage.reporter=text --coverage.reporter=json-summary --coverage.reportsDirectory="$RUN_DIR/coverage"
fi
if want 3; then
  step 3 "next-build" "l3-build.log" npx next build
fi
if want 5; then
  step 5 "engine-invariants" "l5-invariants.log" npx vitest run --config "$PLUGIN_DIR/qa.vitest.config.ts"
fi
if want 4 || want 5; then
  if start_server; then
    step 4 "api-smoke+business-invariants" "l45-api.log" env DATABASE_URL="$TEST_DB_URL" npx tsx "$PLUGIN_DIR/tests/api/api-smoke.ts" "$LOG/api-results.json"
  fi
fi
if want 6; then
  if start_server; then
    # fresh DB for UI tests
    cleanup; SERVER_PID=""; start_server && \
    step 6 "playwright-e2e" "l6-e2e.log" npx playwright test --config "$PLUGIN_DIR/playwright.config.ts"
  fi
fi

echo "]}" >> "$SUMMARY"
echo "✔ QA run finished → $RUN_DIR"
