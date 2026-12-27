#!/usr/bin/env bash
# Disposable Linux rehearsal. The normal edge policy and production release stay static.
set -euo pipefail
umask 077
unset DOCKER_CONTEXT BUILDKIT_HOST BUILDX_CONFIG COMPOSE_BUILDER COMPOSE_PROFILES
export DOCKER_HOST=unix:///var/run/docker.sock BUILDX_BUILDER=default COMPOSE_BAKE=false
test -S /var/run/docker.sock
export NDV_TAG="$(git rev-parse HEAD)"
lab=$(mktemp -d)
export NDV_SECRET_DIR="$lab"
project="ndv43-$(openssl rand -hex 10)"
docker info >/dev/null
test -z "$(docker ps -aq --filter label=com.docker.compose.project="$project")"
test -z "$(docker volume ls -q --filter label=com.docker.compose.project="$project")"
for file in owner migrator runtime; do
  openssl rand -hex 32 > "$lab/$file"
  sudo chown root:19040 "$lab/$file"
  sudo chmod 0440 "$lab/$file"
done
npm --prefix server run migration:export -- --out="$lab/export"
export NDV_ARCHIVE_DIGEST="$(jq -er .archiveDigest "$lab/export/report.json")"
mkdir "$lab/output"
sudo chown 1000 "$lab/output"
sudo chown 1000 "$lab/export/history.json"
# Scope the extra read routes to this throwaway instance with its own internal CA.
python3 - "$lab/Caddyfile" <<'PY'
from pathlib import Path
import sys
src = Path('production/Caddyfile').read_text()
assert src.count('handle @public {') == 1
Path(sys.argv[1]).write_text(src.replace('handle @public {', '''@catalog path /api/v1/catalog /media/v1/*
        handle @catalog {
            reverse_proxy api:3000 {
                header_up -Cookie
                header_up -Authorization
            }
        }
        handle @public {'''))
PY
chmod 644 "$lab/Caddyfile"
cat > "$lab/lab.yml" <<'YAML'
services:
  web:
    build:
      args:
        VITE_CATALOG_MODE: migration
  maintenance:
    environment:
      NDV_ARCHIVE_DIGEST: ${NDV_ARCHIVE_DIGEST}
    volumes:
      - ${NDV_SECRET_DIR}/export/history.json:/review/history.json:ro
      - ${NDV_SECRET_DIR}/output:/reports
  caddy:
    environment:
      NDV_ISSUER: internal
    ports: !override ["127.0.0.1::443"]
    volumes:
      - ${NDV_SECRET_DIR}/Caddyfile:/etc/caddy/Caddyfile:ro
YAML
stack() {
  docker compose --env-file scripts/acceptance.env -p "$project" -f compose.production.yaml -f compose.edge.yaml -f "$lab/lab.yml" "$@"
}
clean() {
  stack --profile maintenance down -v --remove-orphans
  sudo rm -f -- "$lab/owner" "$lab/runtime" "$lab/migrator"
}
trap clean EXIT
stack config --format json | jq -e '.services.caddy.environment.NDV_ISSUER=="internal" and ([.services[].ports[]?.host_ip]==["127.0.0.1"])'
stack --profile maintenance build
stack up -d --wait --wait-timeout 120 caddy
stack run --rm --no-deps -T maintenance init
migration() {
  local name=$1
  shift
  stack run --rm --no-deps -T --entrypoint node maintenance --import tsx scripts/migration/cli.mjs "$@" --out="/reports/$name"
}
migration p plan
digest=$(sudo jq -er .token "$lab/output/p/report.json")
migration v verify --plan=/reports/p/report.json --expect="$digest"
migration a apply --plan=/reports/v/report.json --expect="$digest"
migration r reconcile
backup() {
  stack run --rm --no-deps -T --entrypoint node \
    -v "$PWD/server/scripts/backup:/opt/server/scripts/backup:ro" \
    -v "$PWD/server/test/fixture-locale.mjs:/opt/server/test/fixture-locale.mjs:ro" \
    -e NDV_BACKUP_ROOT=/reports/vault maintenance --import tsx scripts/backup/cli.mjs "$@" --json
}
generation=$(backup create | jq -er .result.id)
backup verify --id "$generation"
stack exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$lab/ca.crt"
get() {
  curl --noproxy '*' --fail --silent --show-error --cacert "$lab/ca.crt" --connect-to "ndverse.net:443:$port" "https://ndverse.net/$1"
}
probe() {
  # A restart can reassign an ephemeral host port. Keep the original CA.
  local port
  port=$(stack port caddy 443)
  [[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]]
  get '' > "$lab/home.html"
  grep -q 'rel="canonical" href="https://ndverse.net/"' "$lab/home.html"
  get api/v1/catalog > "$lab/api.json"
  jq -er '.catalog.works[].variants[].url' "$lab/api.json" > "$lab/files"
  while read -r path; do
    [[ $path =~ ^/media/v1/[0-9]+-(thumb|preview|download)-[0-9]+-([a-f0-9]{64})\.webp$ ]]
    sum=${BASH_REMATCH[2]}
    get "${path#/}" | sha256sum | grep -q "^$sum "
  done < "$lab/files"
}
probe
cp "$lab/api.json" "$lab/confirmed.json"
stack stop db
if migration unavailable status; then
  echo "Unexpected success without PostgreSQL" >&2
  exit 1
fi
sudo jq -e '.result=="blocked" and .conflicts==["postgres_unavailable"]' "$lab/output/unavailable/report.json"
stack up -d --wait --wait-timeout 120 --no-deps db
stack restart api web caddy
stack up -d --wait --wait-timeout 120 --no-deps api web caddy
probe
cmp "$lab/confirmed.json" "$lab/api.json"
migration repeat apply --plan=/reports/v/report.json --expect="$digest"
sudo jq -e '.result=="unchanged" and .created==0' "$lab/output/repeat/report.json"
migration final reconcile
sudo jq -er .projection "$lab/output/r/report.json" "$lab/output/final/report.json" | uniq -c | grep -Eq '^ *2 '
echo 'Verified loopback HTTPS after DB, API, nginx and Caddy restarts'
