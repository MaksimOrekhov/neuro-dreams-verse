FROM node:22.22.0-bookworm-slim AS load
WORKDIR /suite
RUN mkdir -p /state /vault && chown node:node /state /vault /suite
USER node
COPY --chown=node:node server/package*.json server/
COPY --chown=node:node app/package*.json app/
RUN npm ci --prefix server --ignore-scripts --no-fund --no-audit && npm ci --prefix app --ignore-scripts --no-fund --no-audit
COPY --chown=node:node server/ server/
COPY --chown=node:node app/ app/
WORKDIR /suite/server
CMD ["node","scripts/acceptance/relay.mjs"]

FROM load AS functional
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN cd ../app && node_modules/.bin/playwright install --with-deps chromium firefox webkit
USER node
