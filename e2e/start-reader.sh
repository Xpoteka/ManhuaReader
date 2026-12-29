#!/usr/bin/env bash
# Runs ManhuaReader's server on :8788 (E2E_PORT) for the end-to-end tests: the web build (dist/), a seeded
# library folder and a database from 0.9 (upgraded on start), with the stand-in ManhuaScraper on :8787.
set -euo pipefail
ROOT="${E2E_ROOT:-/tmp/manhuareader-e2e}"
node --disable-warning=ExperimentalWarning e2e/seed.mts "$ROOT"
export MANHUAREADER_DATA="$ROOT/reader" MANHUAREADER_LIBRARY="$ROOT/library" MANHUAREADER_BOOKS="$ROOT/books" MANHUAREADER_WEB="${MANHUAREADER_WEB:-dist}" PORT="${E2E_PORT:-8788}" HOST=127.0.0.1
export MANHUASCRAPER_URL="http://127.0.0.1:${MANHUASCRAPER_PORT:-8787}" MANHUASCRAPER_API_KEY="e2e-scraper-key-0123456789abcdef"
export MANHUAREADER_LIBRARY_ROOTS="$ROOT/library:$ROOT/books" MANHUAREADER_MOUNTINFO=/nonexistent # only the seeded folders in Settings › Library
export MANHUAREADER_METADATA=off # no look-ups on the real AniList and MangaUpdates
exec node --disable-warning=ExperimentalWarning server/main.ts
