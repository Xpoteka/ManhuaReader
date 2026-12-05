# ManhuaReader web app: the Expo web build served by nginx.
# docker run -p 8788:8080 -e MANHUASCRAPER_URL=http://nas:8787 ghcr.io/xpoteka/manhuareader

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx expo export -p web

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/write-config.sh /docker-entrypoint.d/40-manhuareader-config.sh
COPY --from=build /app/dist /usr/share/nginx/html
USER root
# config.json is written at start-up from MANHUASCRAPER_URL; the app runs as any user (TrueNAS: 568)
RUN chmod 755 /docker-entrypoint.d/40-manhuareader-config.sh \
 && touch /usr/share/nginx/html/config.json && chmod 666 /usr/share/nginx/html/config.json
USER 101
ENV MANHUASCRAPER_URL=""
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
