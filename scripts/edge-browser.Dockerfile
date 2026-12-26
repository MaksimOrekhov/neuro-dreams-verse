FROM node:22.22.0-bookworm
WORKDIR /work/app
COPY app/package*.json ./
RUN npm ci --no-fund --no-audit --ignore-scripts && \
    npx playwright install --with-deps chromium firefox webkit && \
    apt-get install -y --no-install-recommends libnss3-tools ca-certificates
WORKDIR /work
COPY app/src app/src
COPY app/scripts/receipt.ts app/scripts/
COPY app/public/releases app/public/releases
COPY scripts/production-browser.mjs scripts/production-catalog.mjs scripts/production-exclusions.mjs scripts/edge-browser.mjs scripts/
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/ndv.crt
CMD ["sh","-ec","update-ca-certificates >/dev/null && exec node --experimental-strip-types scripts/edge-browser.mjs"]
