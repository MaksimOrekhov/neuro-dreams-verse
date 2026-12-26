# NDV-040 · Private production stack for ndverse.net

[Issue #73](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/73) · [Compose](../../compose.production.yaml) · [Build](../../production.Dockerfile) · [Linux checks](../../.github/workflows/production.yml) · [Host gates](vps-readiness.md)

This is the origin package for one Linux amd64 host. Host provisioning belongs to #72. Public traffic, DNS, certificates, account access, author access and a switch away from GitHub Pages require separate work. There is no public port or remote deployment step here.

## What changed after the readiness audit

The local stack uses a development server, a migration administrator that creates roles, inline environment credentials, source mounts and a mixed demonstration manifest. It remains available with its original commands. Production uses a separate build allowlist, compiled Nest, a per-release static edition and explicit role provisioning. The private maintenance image reuses the import and verification code but selects only `publicCatalog`. The catalog API verifies actual media bytes and the UUID. The Vue origin uses the bundled public projection independently of the database. Existing browser libraries stay scoped to their original browser origin. A new hostname cannot read Pages local storage.

```mermaid
flowchart LR
  future[Future edge on origin network] -. HTTP .-> web[web / nginx 8080]
  future -. future allowlist only .-> api[api / Nest 3000]
  db[(db / PostgreSQL 17)] --> data[(pgdata)]
  db -- healthy --> migrate[One-shot migrate]
  migrate -- exit 0 --> api
  api -- healthy --> web
  api -- runtime SQL --> db
  migrate -- schema SQL --> db
  job[Explicit maintenance] -- catalog SQL --> db
  job -- verified writes --> media[(media)]
  api -- read only --> media
  migrate -- read only --> media
```

All resources use project `ndv-production`. The internal `data` bridge carries DB traffic for db, migrate, api and the optional maintenance job. The internal `origin` bridge links web and api. No source tree, Docker socket or host ports are mounted. Containers drop capabilities and forbid privilege escalation. PostgreSQL runs as postgres, Node as node, nginx as nginx. Only db has a writable container root. Temporary runtime writes use bounded tmpfs. Docker host administrators remain trusted.

| Service | Role and lifetime | CPU cores | MiB | PIDs |
|---|---|---:|---:|---:|
| db | PostgreSQL, private Unix peer admin, TCP SCRAM, persistent `pgdata` | 0.65 | 1024 | 96 |
| migrate | Same image as api, locked migration journal, one transaction, no restart | 0.30 | 384 | 64 |
| api | Public read API, four pooled connections, read-only `media` | 0.65 | 640 | 80 |
| web | Static HTML, JS, CSS, fonts, WebP, social previews | 0.15 | 96 | 32 |
| maintenance | Explicit profile, import and integrity tools, sole writable `media` mount | 0.30 | 512 | 64 |

Steady service ceilings sum to 1.45 cores and 1760 MiB. With one maintenance job the ceiling is 1.75 cores and 2272 MiB. Keep jobs sequential. This leaves 0.25 core and over 1.5 GiB even on a decimal 4 GB host. Reserve that for Ubuntu, Docker, the future proxy and monitoring. Schedule backups outside imports and builds. PostgreSQL uses 192 MiB shared buffers, 32 connections, 4 MiB work memory per operation and 48 MiB maintenance memory. The extra process slots allow Node threads, health probes and background workers. CPU ceilings limit contention and can increase tail latency. BuildKit, the browser and the load generator are outside these budgets. Prefer building on a separate Linux machine. If building on the VPS, serialize targets and monitor actual free memory.

Plan the 80 GB SSD in decimal GB. Reserve 16 for OS and monitoring, 12 for images and build cache, 8 for PostgreSQL and WAL, 12 each for live media, a sealed local backup and a restore rehearsal, plus 8 free. These are planning thresholds. Volumes have no automatic quota. WAL's 1 GB target is soft. Docker's local driver rotates three 5 MB files per container. Check bytes and inodes before updates. Stop growth early if a full restore cannot fit. [NDV-037 projections](vps-readiness.md) already put a heavy 10k set with three copies and margin above this media allocation. Keep an encrypted, independently verified copy off-host.

## Configuration

| Setting | Source | Value or handling |
|---|---|---|
| `NDV_TAG` | required operator input | Unique immutable release tag, normally full Git SHA. Also the image revision and web `revision.json` value |
| `NDV_SECRET_DIR` | required operator input | Absolute Linux directory outside the repository, one generation per directory |
| `COMPOSE_PROJECT_NAME` | Compose | Fixed by `-p ndv-production`. Changing it selects different volumes and image names |
| `VITE_PUBLIC_SITE` | web build argument | `https://ndverse.net/` in origin mode. Normal Pages builds retain `https://maksimorekhov.github.io/neuro-dreams-verse/` |
| `NODE_ENV`, `NDV_BIND`, `NDV_IDENTITY` | service constants | `production`, `0.0.0.0` inside the container, `off`. Account sync is absent from the static build. No author module |
| `PGHOST`, `PGPORT`, `PGDATABASE` | service constants | `db`, `5432`, `ndv` |
| `PGUSER`, `PGPASSWORD_FILE` | service constants | `ndv_migrator` and `/run/secrets/migrator` for jobs, `ndv_runtime` and `/run/secrets/runtime` for api |
| `NDV_MEDIA_ROOT` | service constant | `/data/media` with `.ndv-media` UUID and immutable objects |
| `PGDATA` | PostgreSQL 17 image | `/var/lib/postgresql/data`. Never mount this volume into another major version |

## First start on a clean Linux host

Use a reviewed clean checkout, Docker Engine with Compose v2 and the built-in local BuildKit driver, Bash, OpenSSL and Git. Run these commands in the repository root in an administrative shell on that Linux machine only. Confirm the local socket and expected machine identity. Do not select a remote daemon. Keep the project name and the secret directory in the operator's release record. Never use development `.env` or `compose.override.yaml` here.

```bash
unset DOCKER_CONTEXT BUILDKIT_HOST BUILDX_CONFIG COMPOSE_BUILDER COMPOSE_PROFILES
export DOCKER_HOST=unix:///var/run/docker.sock BUILDX_BUILDER=default COMPOSE_BAKE=false
test -S /var/run/docker.sock
docker buildx inspect default
docker info --format '{{.Name}} {{.ID}} {{.Architecture}}'
docker compose version
git status --short
export NDV_TAG="$(git rev-parse HEAD)"
install -d -m 0700 /etc/ndv
export NDV_SECRET_DIR=/etc/ndv/generation-001
bash production/provision.sh "$NDV_SECRET_DIR"
dc() { docker compose --env-file scripts/acceptance.env -p ndv-production -f compose.production.yaml "$@"; }
dc config --quiet
dc --parallel 1 --profile maintenance build
dc --profile maintenance config --images
dc up -d --no-build --pull never --wait --wait-timeout 180
dc ps -a
dc logs --tail 20 migrate
```

Stop on any error. Confirm the builder driver is `docker` before building. The deliberately empty env file suppresses implicit dotenv loading. Use a fresh directory only for initial provisioning or a planned rotation. The helper creates three independent 32-byte random values as 64 lowercase hex characters with one LF. Files are root-owned mode 0440 with supplementary group 19040 inside the mounted services. Reserve this GID and protect the parent at mode 0700. This recipe assumes a standard rootful Linux Engine without user namespace remapping. Check the mapped group before using another configuration. Keep secrets in a separate secure store. Never supply passwords as CLI arguments, build args, environment variables, workflow outputs or tickets.

The postgres owner can create databases and roles. Only db receives all three files. A fresh cluster gets a private peer socket, a password-authenticated network policy, restricted CONNECT and a schema-owning migrator without CREATEROLE or CREATEDB. The runtime has SELECT only on the explicit public read set. No access to login hashes, sessions, user libraries or receipts. The API and migration job receive only their own credential. Health checks verify all three TCP logins. Existing clusters keep their credentials. Missing files, invalid format, repeated values, incomplete initialization or absent provisioning marker require operator intervention.

Readiness comes in two stages.

1. db accepts authenticated connections. migrate commits and exits zero. API `/health/live` and `/health/ready` return 200. Ready verifies the journal, schema, readable mount and any existing UUID binding. web serves the real static edition. `/api/v1/catalog` returns 503 until a verified projection is bound. No marker, demos or catalog rows are created by service startup.
2. On the intended **new** media volume, explicitly initialize and review each dry-run. Use the actual 64-character `token` from that step only after checking the source, IDs, counts, digest and target. Tokens are content plans, independent of credentials. Apply catalog before planning media. Today expect Steel, Flame and Sunlight with IDs 10002–10005 and twelve variants. No pilot or sample works.

```bash
job() { dc run --rm --no-deps -T maintenance "$@"; }
job init
job catalog
read -r -p 'Reviewed catalog token? ' plan
job catalog "$plan"
job media
read -r -p 'Reviewed media token? ' plan
job media "$plan"
job verify
dc exec -T api node -e "fetch('http://127.0.0.1:3000/api/v1/catalog').then(r=>console.log(r.status))"
```

Require `ready:true` and HTTP 200 after publication. A stale plan blocks writes. After interruption, recheck state and make a new plan. Never delete or synthesize the UUID, adopt an unexpected directory, rerun init on a replacement volume, or use sample import tools. The marker, database binding and object checks must agree.

## Credential rotation

Schedule downtime and verify a restorable copy first. Use the same image tag and project. Save the original directory securely until verification. A Compose file secret is a file mount. Recreate containers when changing files or generations.

```bash
dc stop web api
export NDV_SECRET_DIR=/etc/ndv/generation-002
bash production/provision.sh "$NDV_SECRET_DIR"
dc up -d --no-deps --force-recreate --no-build --pull never db
dc exec -T db pg_isready -h 127.0.0.1 -U postgres -d ndv
# Wait for "accepting connections" before the next command.
dc exec -T db ndv-db rotate
dc up -d --no-build --pull never --force-recreate --wait --wait-timeout 180
job verify
```

The DB health check will fail between remount and rotation. The explicit local peer operation changes the three passwords in one PostgreSQL statement. If interrupted before commit, remount the old set. After commit, finish recreating clients on the new set. To revert credentials, repeat the peer rotation with the previous generation. Retire obsolete files under the host secret-retention policy. Protect old backup generations and decryption keys separately.

## Release management

Keep one immutable tag per clean reviewed Git commit. All four images are local `ndv-production-{db,api,web,maintenance}:$NDV_TAG`. The migration service shares the API image. Record IDs before and after each release. For transfer, build Linux amd64 with the same tag, save the four images and verify the checksum and IDs on the receiving machine before use. Protect the release record separately from the archive.

```bash
images=$(dc --profile maintenance config --images | sort -u)
docker image inspect --format '{{.RepoTags}} {{.Id}} {{.RepoDigests}}' $images
docker image save -o "/var/tmp/ndv-$NDV_TAG.tar" $images
sha256sum "/var/tmp/ndv-$NDV_TAG.tar"
# On the intended machine after independent checksum verification
docker image load -i "/var/tmp/ndv-$NDV_TAG.tar"
```

A local image ID is the configuration digest. A registry manifest digest is separate and may be absent on local builds. Record both when available. Resolve and review upstream tag changes before rebuilding. Retain the previous exact images. Lockfiles constrain npm dependencies but do not freeze upstream base tags. Keep host build cache and release archives within the disk budget.

1. Save Git SHA, image IDs, migration versions and hashes, UUID, revision, receipt counts and a verified paired recovery point. See [NDV-036](backup.md) and [clean-host recovery](disaster-recovery.md). Its isolated CLI is not a scheduled production backup. Before accepting writes, provision independent encrypted retention and rehearse a restore on separate volumes. For a cold physical copy stop all writers, then stop PostgreSQL cleanly. Preserve both whole named volumes with numeric ownership, modes and hidden files, including the provisioning marker. Restore only to fresh volumes with the same PostgreSQL major and matching credentials.
2. Stage and verify the next set with an independent project and restored copies when migrations or media change. Never point a rehearsal at active volumes. Stop traffic and all jobs, run `dc stop web api`, select the reviewed checkout, export its `NDV_TAG`, load or build the four images. Run `dc up -d --no-build --pull never --force-recreate --wait --wait-timeout 180`. Check migration exit, health, `job verify`, API, IDs and web revision. A software upgrade does not import content.
3. For an **identical schema journal and compatible data contracts**, return to the previous checkout and tag, verify its image IDs and run `dc up -d --no-deps --no-build --pull never --force-recreate --wait api web`. Check the web revision and catalog again. This path leaves PostgreSQL and media in place. If the journal changed, the old readiness check intentionally refuses it. Freeze writes, recover the compatible pair separately and reconcile all acknowledged changes before switching. Never erase a migration row or reset an allocator to make an old image pass.
4. Normal shutdown uses `dc stop`. Clean recreation can use `dc down` followed by the same start command. Never add volume deletion or pruning. On termination nginx drains on QUIT, Nest closes listeners and pools on TERM, PostgreSQL fast-shuts down on INT with 60 seconds of grace. Long-running services restart unless stopped. Docker health status alone does not restart unhealthy processes. Investigate rather than loop on migration failure.

## Diagnosis

```bash
dc ps -a
dc logs --tail 50 db migrate api web
dc exec -T db psql -d ndv -c 'SELECT version,hash FROM ndv_migrations ORDER BY version'
dc exec -T db psql -d ndv -c 'SELECT storage_id,revision_id FROM media_binding'
dc exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>console.log(r.status))"
dc exec -T web wget -qO- http://127.0.0.1:8080/revision.json
docker stats --no-stream $(dc ps -q)
docker system df
df -h
df -i
```

| Symptom | Action |
|---|---|
| DB will not initialize | Check private directory, GID, canonical file format and distinct values. Quarantine partial or foreign storage. Recover a known pair or provision a separate new project on a confirmed empty host |
| db running but unhealthy | Check selected secret generation and rotation state. An existing cluster never automatically changes passwords |
| migrate exits nonzero | API startup is gated. Check role attributes, schema ownership, journal and immutable SQL bytes. Retry the correct image after repair. Terminate old writers before any migration |
| Ready 503, live 200 | Inspect DB health, credentials, journal, mount and bound UUID. The pool reconnects after a temporary outage |
| Ready 200, catalog 503 | Expected before seed. Otherwise stop publication, verify media and compare UUID with binding. Reconnect original volumes or recover a pair |
| Web stale or missing | Check selected tag, static revision, path slash, service health and later edge cache. The API has no static fallback |

## Edge contract for NDV-041

Join only `ndv-production_origin` plus a separate edge uplink. Use private HTTP `web:8080` for the static root. Preserve directory indexes, relative redirects, hash navigation, `robots.txt`, sitemap, social JPEGs and immutable variant names. Unknown paths remain 404. Keep `api:3000` private. Any later API exposure needs an explicit GET/HEAD allowlist for catalog and verified media, same-origin policy, bounded timeouts, rate limits and sanitized forwarded headers. Keep health, account, author and administration routes private. Verify TLS renewal, IPv4/IPv6 exposure, Host handling and rollback at the edge before accepting traffic.

## Reproducing the checks

Linux x86-64, Node 22.22.0, local Docker Engine with cgroup v2 and the built-in builder, from a clean disposable checkout.

```bash
npm ci --prefix app --no-fund
(cd app && npm exec -- playwright install --with-deps --only-shell chromium)
node --test scripts/acceptance-docker.test.mjs
node --experimental-strip-types scripts/production-smoke.mjs
```

PowerShell on Windows requires no Docker Desktop. Use a disposable checkout for dependency installs. Run Linux Docker only on the hosted runner. Inspect the PR's GitHub Actions checks with a signed-in GitHub CLI.

```powershell
npm.cmd ci --prefix app --no-fund
npm.cmd ci --prefix server --ignore-scripts --no-fund
Push-Location app
npm.cmd exec -- playwright install --only-shell chromium firefox webkit
Pop-Location
npm.cmd --prefix app run check
npm.cmd --prefix server run test:unit
npm.cmd --prefix server run contract:check
node --test scripts/acceptance-docker.test.mjs
gh pr checks 80 --watch
gh run list --workflow production.yml --limit 5
```

The driver reuses NDV-037's local endpoint, daemon identity, built-in builder and ownership checks. It chooses a random project and temporary synthetic secrets. Only the generated smoke override adds a disposable bridge and binds web to an ephemeral IPv4 loopback port. No DB or API publishing. Cleanup checks project labels before removing its own volumes. It never uses the production project or an existing media directory.

## Linux measurements

[GitHub Actions run 51932887969](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887969/job/160565701834) on `35ebea03d4209eefad668d70367a1f769738f4b5`, Ubuntu 24.04 x86-64, synthetic credentials and disposable volumes. The Netcup machine has not been measured. Each successful job prints its own `NDV040` JSON record, including the SHA-256 image IDs.

| Service | Image MiB | RAM MiB | CPU |
|---|---:|---:|---:|
| db | 434.33 | 85.88 | 7.37% |
| migrate | 247.53 shared | 63.28 RSS | 107.0 ms |
| api | 247.53 | 61.66 | 57.79% |
| web | 69.54 | 3.40 | 1.63% |
| maintenance catalog | 568.87 | 291.45 RSS | 1444.3 ms |
| maintenance media | 568.87 | 295.82 RSS | 1452.8 ms |

| Operation | Observed |
|---|---:|
| No-cache build of four images | 41.769 s |
| First up to healthy, empty cluster | 17.757 s |
| Second up after stop, seeded | 17.492 s |
| Forced recreation to healthy | 17.855 s |
| PostgreSQL start to first successful API readiness | 0.382 s |
| Database / media allocated by du | 47.96 / 3.24 MiB |
| Wallpaper HTML p50 / p95 | 0.39 / 0.56 ms |
| GET /api/v1/catalog p50 / p95 | 6.16 / 83.3 ms |

The smoke suite verified the running containers’ CPU, memory and process quotas within the 2-core / 4 GB budget. The host runner itself can have additional resources. Long-lived services show cgroup v2 memory.current including cache after the requests and CPU time divided by a 2.906 s observation window. One fully busy core is 100%. Probes and the in-container API client contribute overhead. The sample cannot establish peak memory or visitor capacity. Short-lived jobs report process peak RSS and accumulated user plus system CPU through completion of their work. Image sizes are Docker inspect sizes. Layer sharing reduces aggregate disk use. Build cache, logs, transfer archives and restore copies need separate space.

Startup includes Compose, the daemon guard and health polling. DB recovery includes the start command and a fresh readiness request on the original API process. HTTP samples are sequential full-body 200 responses with five warmups then 100 observations per URL, nearest-rank percentiles. HTML goes over loopback to nginx and catalog requests use API-container loopback. No WAN, TLS or proxy. The rollback drill builds two distinct revision-tagged API and web images from compatible sources and restores the original image IDs. It exercises no schema downgrade.

[NDV-037](acceptance.md) used the same cgroup CPU convention and full-response timing, but mixed a 13-work catalog, concurrent identity traffic and a separate client. Here four public works occupy 3.24 MiB allocated, consistent with the earlier 3,262,314-byte public payload plus block and directory overhead. The old 6.396 MiB figure is for 13 works. Its 26.05 s disaster recovery included fresh volumes, verification and restoration. A DB process restart answers a different question. Neither latency nor restoration speedup can be inferred.

## Verification record

| Gate | Coverage and evidence |
|---|---|
| [Production Compose](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887969) | No-cache build, secret rejection and rotation, boot, seed, missing marker, failure and recovery, recreation and image rollback. Chromium checks all four WebP and JPG downloads, direct navigation, refresh, old hashes, sharing, canonical URLs, cards and sitemap |
| [Gallery quality and Pages](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887974) | Lint, format, TypeScript, unit tests, release guard, default Pages build, asset inventory, Playwright across Chromium, Firefox and WebKit, accessibility, visual snapshots and preview comparison |
| [Backend contract and PostgreSQL](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887962) | Lint, format, types, unit, compiled OpenAPI contract, PostgreSQL integration, isolated identity and publication paths, backup tests and Windows-to-Linux restore |
| [Local Compose](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887970) | Existing development startup, isolation and real HMR |
| [NDV-037 gate](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51932887967) and [full dispatch](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51933037761) | Disposable recovery journey, resource checks, separate workload profiles and two stability trials |

The smoke test writes a synthetic user through a test harness in a one-shot migrator container. It uses the compiled library service to save, replay a receipt and perform Undo across recreation and rollback. No application login route is enabled. It compares identifiers, storage identity, catalog and library history, projection generation and original bytes. Credential canaries are checked in command output, rendered config, inspect, image history, the raw image archive, the served filesystem and logs. A raw scan alone cannot detect values inside compressed streams. The build context allowlist and separate secret directory keep the credential files out of builds. The CI parent directory is private with individually readable synthetic files. Confirm the production 0440 files and group mapping during host commissioning.

Public launch still requires host and firewall verification, edge TLS and forwarding tests, off-host recovery, monitoring, rate limits and latency measurements under real network conditions. No production credentials, DNS changes, publication or Pages deployment are part of the PR checks.
