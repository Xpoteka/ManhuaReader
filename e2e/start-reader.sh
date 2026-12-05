#!/usr/bin/env bash
# Runs ManhuaReader's server on :8788 for the end-to-end tests: the web build (dist/) and a fresh
# database, connected to the ManhuaScraper of start-scraper.sh with its API key.
set -euo pipefail
ROOT="${E2E_ROOT:-/tmp/manhuareader-e2e}"
# after start-scraper.sh has seeded a new library (and so a new API key) and ManhuaScraper answers
for _ in $(seq 1 90); do curl -fs "http://127.0.0.1:${MANHUASCRAPER_PORT:-8787}/api/health" >/dev/null && break; sleep 1; done
rm -rf "$ROOT/reader"
export MANHUASCRAPER_API_KEY
MANHUASCRAPER_API_KEY=$(node -p "require('$ROOT/config/auth.json').api_key")
export MANHUASCRAPER_URL="http://127.0.0.1:${MANHUASCRAPER_PORT:-8787}"
export MANHUAREADER_DATA="$ROOT/reader" MANHUAREADER_WEB="${MANHUAREADER_WEB:-dist}" PORT=8788 HOST=127.0.0.1
exec node --disable-warning=ExperimentalWarning server/main.ts
