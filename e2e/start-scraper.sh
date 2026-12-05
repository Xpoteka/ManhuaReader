#!/usr/bin/env bash
# Seeds a fresh test library and runs ManhuaScraper on :8787 for the end-to-end tests.
set -euo pipefail
PY="${MANHUASCRAPER_PYTHON:-python3}"
ROOT="${E2E_ROOT:-/tmp/manhuareader-e2e}"
"$PY" "$(dirname "$0")/seed.py" "$ROOT"
export MANHUASCRAPER_DATA="$ROOT/config" MANHUASCRAPER_LIBRARY="$ROOT/library"
exec "$PY" -m manhuascraper serve --host 127.0.0.1 --port "${MANHUASCRAPER_PORT:-8787}"
