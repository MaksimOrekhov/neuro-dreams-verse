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
RUN GITHUB_SHA="$REVISION" ./node_modules/.bin/vite build --mode origin && node --experimental-strip-types static.mjs

FROM node AS maintenance
COPY --from=server-build /opt/server /opt/server
COPY --from=frontend /opt/app/node_modules /opt/app/node_modules
COPY --from=frontend /opt/app/origin/releases /opt/app/public/releases
COPY app/package.json /opt/app/
COPY app/src /opt/app/src
COPY app/scripts /opt/app/scripts
COPY server/scripts/catalog scripts/catalog
COPY server/drizzle drizzle
COPY production/seed.mjs ./
ENV NODE_ENV=production
ENTRYPOINT ["node","--import","tsx","seed.mjs"]
CMD ["verify"]

FROM nginx:stable-alpine AS web
COPY production/nginx.conf /etc/nginx/nginx.conf
COPY --from=frontend /opt/app/origin/ /srv/
USER nginx
ARG REVISION
LABEL org.opencontainers.image.revision=$REVISION
ENTRYPOINT ["nginx","-g","daemon off;"]
STOPSIGNAL SIGQUIT
