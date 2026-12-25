# ManhuaReader: its own server (library scanner, metadata, accounts, reading progress) and the web app, in one image.
# docker run -p 8788:8080 -v ./data:/data -v /path/to/manga:/library:ro ghcr.io/xpoteka/manhuareader
#
# The server is plain TypeScript run by Node (type stripping, node:sqlite) with one library, wasm-vips
# (pictures made smaller, 1.25.0), which is WebAssembly: no native modules, the same files on every
# machine, so the final stage only copies files (no RUN: it builds for arm64 without QEMU).

# Node 24 LTS: security fixes until April 2028 (Node 22: April 2027).
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx expo export -p web \
 && mkdir -p /out/root/data && chmod 777 /out/root/data

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    MANHUAREADER_DATA=/data \
    MANHUAREADER_WEB=/app/dist \
    MANHUAREADER_LIBRARY=/library \
    MANHUAREADER_LIBRARY_ROOTS=/library \
    MANHUASCRAPER_URL="" \
    MANHUASCRAPER_API_KEY=""
COPY package.json ./
COPY server/*.ts server/package.json ./server/
COPY server/routes/*.ts ./server/routes/
COPY --from=build /app/node_modules/wasm-vips ./node_modules/wasm-vips
# every language's texts (1.24.0), shared with the apps
COPY locales/*.json ./locales/
COPY --from=build /app/dist ./dist
# /data writable by any user (TrueNAS runs apps as 568); mount a volume here to keep the database.
# 777 on purpose: the image can't know which user an orchestrator runs it as. Only the empty folder in
# the image is 777; a mounted volume keeps its own owner and modes, which is what protects the data.
# Copied as part of a tree: COPY of the folder itself would create /data as root 755.
COPY --from=build /out/root/ /
VOLUME /data
USER node
EXPOSE 8080
# the port the server listens on: PORT may be changed when the container starts
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- "http://127.0.0.1:${PORT:-8080}/healthz" || exit 1
# a stop lets requests under way finish for up to 10 seconds (server/main.ts); docker stop waits 10 by default
STOPSIGNAL SIGTERM
# Bound V8's old-space heap so GC collects promptly on high-RAM NAS hosts instead of drifting toward gigabytes.
CMD ["node", "--disable-warning=ExperimentalWarning", "--max-old-space-size=160", "server/main.ts"]
