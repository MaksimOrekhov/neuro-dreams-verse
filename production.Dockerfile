ARG ACTIVE_WEB=scratch
ARG PRIOR_WEB=scratch
FROM postgres:17-bookworm AS database
COPY --chmod=0555 production/db.sh /usr/local/bin/ndv-db
USER postgres
ENTRYPOINT ["ndv-db"]
CMD ["start"]
STOPSIGNAL SIGINT

FROM node:22.22.0-bookworm-slim AS node
RUN mkdir -p /opt/server /opt/app /data/media && chown node:node /opt/server /opt/app /data/media
USER node
WORKDIR /opt/server

FROM node AS server-build
COPY server/package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY server/tsconfig*.json ./
COPY server/src src
RUN npm run build

FROM node AS api
COPY server/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit && npm cache clean --force
COPY --from=server-build /opt/server/dist dist
COPY server/drizzle drizzle
ENV NODE_ENV=production
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
CMD ["node", "dist/main.js"]

FROM node AS frontend
WORKDIR /opt/app
COPY app/package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY app/ ./
COPY production/static.mjs ./
ARG REVISION
ARG VITE_PUBLIC_SITE=https://ndverse.net/
ARG VITE_CATALOG_MODE=static
# Reuse the Pages preview channel only for the public static site.
# A first tracked Desktop edition needs its own reviewed origin policy.
RUN set -eu; \
    export GITHUB_SHA="$REVISION"; \
    if [ "$VITE_CATALOG_MODE" = static ]; then \
      test ! -f desktop/catalog.json || { echo "Review Desktop publication before replacing previews"; exit 1; }; \
      VITE_DESKTOP_WALLPAPERS=true VITE_DESKTOP_SOURCE=preview ./node_modules/.bin/vite build --mode production; \
    else \
      ./node_modules/.bin/vite build --mode origin; \
    fi; \
    node --experimental-strip-types static.mjs

FROM node AS maintenance
COPY --from=server-build /opt/server /opt/server
COPY --from=frontend /opt/app/node_modules /opt/app/node_modules
COPY --from=frontend /opt/app/origin/releases /opt/app/public/releases
COPY app/package.json /opt/app/
COPY app/src /opt/app/src
COPY app/scripts /opt/app/scripts
COPY server/scripts/catalog scripts/catalog
COPY server/scripts/migration/*.mjs scripts/migration/
COPY server/drizzle drizzle
COPY production/seed.mjs ./
ARG REVISION
ENV NDV_SOURCE_REVISION=$REVISION
ENV NODE_ENV=production
ENTRYPOINT ["node","--import","tsx","seed.mjs"]
CMD ["verify"]

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS edge
# A plain copy has no inherited file capabilities. Named volumes inherit
# ownership on first use. Neither the binary nor the policy is writable.
RUN cp /usr/bin/caddy /usr/local/bin/ndv-edge && \
    mkdir -p /data/caddy /config/caddy && chown -R 19041:19041 /data /config
COPY production/Caddyfile /etc/caddy/Caddyfile
USER 19041:19041
ENTRYPOINT ["/usr/local/bin/ndv-edge"]
CMD ["run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]
STOPSIGNAL SIGTERM

FROM ${PRIOR_WEB} AS prior
FROM ${ACTIVE_WEB} AS compatible
COPY --from=prior /srv/assets/ /previous/assets/
COPY --from=prior /srv/social/ /previous/social/

FROM nginx:stable-alpine AS web
COPY production/nginx.conf /etc/nginx/nginx.conf
COPY --from=frontend /opt/app/origin/ /srv/
USER nginx
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
ENTRYPOINT ["nginx","-g","daemon off;"]
STOPSIGNAL SIGQUIT
