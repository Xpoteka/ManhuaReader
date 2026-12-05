#!/bin/sh
# Writes config.json for the web app: the ManhuaScraper address the sign-in screen suggests.
set -e
url=$(printf '%s' "${MANHUASCRAPER_URL:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
printf '{"server": "%s"}\n' "$url" > /usr/share/nginx/html/config.json
