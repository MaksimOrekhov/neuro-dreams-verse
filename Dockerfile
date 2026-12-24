FROM node:22.22.0-bookworm-slim AS base
WORKDIR /workspace
RUN mkdir -p /workspace/node_modules /data/media /install && chown -R node:node /workspace /data/media /install
COPY scripts/dependencies.mjs /dependencies.mjs
USER node
ENTRYPOINT ["node", "/dependencies.mjs"]

FROM base AS server
WORKDIR /install
COPY --chown=node:node server/package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
WORKDIR /workspace
COPY --chown=node:node server/ ./
CMD ["npm", "run", "dev"]

FROM base AS web
WORKDIR /install
COPY --chown=node:node app/package*.json ./
RUN npm ci --no-fund --no-audit
WORKDIR /workspace
COPY --chown=node:node app/ ./
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--strictPort"]
