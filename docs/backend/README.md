# Local development

For the isolated Git cutover rehearsal, see [NDV-043](catalog-migration.md) and the [operator runbook](catalog-migration-runbook.md).

For the isolated Linux production stack, file credentials, startup, measurements and rollback see [NDV-040](production.md).

For the optional Caddy overlay, isolated HTTPS tests, Netcup DNS plan and live approval gates see [NDV-041](edge.md).

Run the [Docker acceptance suite](acceptance.md) from a clean checkout. See [Windows prerequisites](docker-windows.md) and [VPS readiness](vps-readiness.md) before choosing a host.

See [private backups](backup.md), [disaster recovery](disaster-recovery.md) and [operational diagnostics and benchmarks](operations.md).

For Windows without Docker see [native PostgreSQL and catalog migrations](database.md). Docker is optional for development.

This is a development stack for Linux containers. It keeps GitHub Pages, Studio and the production catalog unchanged. By default the gallery reads its bundled manifest. NestJS serves health checks and [API capabilities](http://127.0.0.1:5173/api/v1/capabilities). See [ADR 001](adr-001-api.md) for the public contract and backend testing. Use the [local catalog import CLI](catalog-import.md) for a verified database snapshot. Use [verified media](media-storage.md) to populate the named volume and test GET/HEAD through Vite. The [revisioned catalog API](catalog-api.md) is available after verified apply. See [Vue integration](frontend-integration.md) for the opt-in local gallery.

For optional private viewer accounts see [loopback identity](identity.md) and [transactional viewer libraries](library.md). The default stack keeps registration and session routes disabled.

## Start

Install Docker Desktop with Linux containers (or Docker Engine with a current Compose v2 plugin), Git and Node 22.22+. From the repository root, including a Windows path with spaces, run the following in PowerShell or a POSIX shell.

```sh
node scripts/init-local.mjs
docker compose up --build --wait --wait-timeout 180
```

The first command copies .env.example to .env and generates two independent 32-byte random local passwords. It refuses to overwrite an existing file. If you already copied the template, fill NDV_DB_PASSWORD with a unique random password from a password manager. Keep .env private. Do not paste expanded Compose configuration or credentials into reports. No cloud account is required. The initial build downloads public images and npm dependencies.

Open [the gallery](http://127.0.0.1:5173/) and [readiness](http://127.0.0.1:5173/health/ready). Expect a JSON status of ready. The [live probe](http://127.0.0.1:5173/health/live) reports alive independently of storage. The UI proxies /health, /media/v1/ and /api to the internal API. The only published port is the loopback web port.

For an existing NDV-025/026 volume keep the original NDV_DB_PASSWORD. Add NDV_RUNTIME_PASSWORD to the private .env with a **different** random 64-character hex value before upgrading. Fresh setups generate both. Back up the database and media first.

## Runtime

1. PostgreSQL 17 checks TCP availability with pg_isready. The development account initializes an isolated cluster.
2. The one-shot migrate service as ndv applies reviewed catalog SQL under a transaction lock and provisions ndv_runtime. Rebuild after migration changes.
3. NestJS as ndv_runtime waits for migration success. Readiness verifies bootstrap, migration history, catalog access and the media directory. Liveness remains independent.
4. Vite waits for readiness. Compose waits for Vite and the proxied API. A running process alone does not satisfy startup.

Named volumes pgdata and media retain state. The independent server_deps and web_deps volumes use Linux dependencies from npm ci, refreshed on lockfile, package or runtime changes. Source mounts are read-only to the containers. Edits under app/src use Vue HMR and server/src changes restart Nest via tsx watch. Polling supports Docker Desktop bind mounts. Re-run the startup command after changing dependencies, configuration or public assets. Never store private material under app/public.

## Operate

```sh
docker compose ps -a
docker compose logs --tail 60 db migrate api web
docker compose exec api npm test
docker compose exec api npm run build
docker compose exec db psql -U ndv -d ndv -c "SELECT * FROM ndv_bootstrap"
docker compose down
docker compose up --build --wait --wait-timeout 180
```

Normal down preserves all named volumes. For a second checkout use a unique project name with -p and a different NDV_WEB_PORT on **every** command, for example docker compose -p ndv-secondary up --build --wait. Default project name is ndv-local. Never share a project between checkouts.

- Missing password or an empty template stops Compose before startup. Restore the original .env if a reused database rejects the credentials. Changing the password in .env alone cannot change an initialized cluster.
- If port 5173 is occupied, set NDV_WEB_PORT in .env to an unused port, run up again and adjust the URL. No automatic port switching.
- If PostgreSQL reports an incompatible data directory or the migration rejects a version, stop the project, preserve the volume and recover with the matching version and a logical backup. Do not downgrade an existing data directory. For a fresh sandbox select a new project name.
- On Docker Desktop check Linux container mode, drive sharing and the Compose version. Use docker compose logs migrate if dependencies never become ready.
- To return to the standalone UI run docker compose down, then the existing app commands in the [root guide](../../README.md). No change to deployment settings is needed.

**Destructive reset for a disposable project only.** Check the project name and back up any data first. The following deletes the database, media and dependency volumes belonging to ndv-scratch only.

```sh
docker compose -p ndv-scratch down --volumes
```

## Acceptance rehearsal

After npm ci and npm exec -- playwright install --only-shell chromium in app, run the following from the repository root on Windows Docker Desktop or Linux.

```sh
node scripts/compose-smoke.mjs
```

The test copies tracked sources into a temporary Unicode path with spaces and uses an isolated random project, fresh credentials and loopback port. It deliberately tests missing configuration and incompatible storage, so expect diagnostics for those cases. It checks Vue HMR in Chromium without a page reload, Nest restart, API readiness, persisted SQL and media values after down/up and failure without modifying an incompatible marker. Cleanup removes only the generated project volumes and temporary copy. CI runs this on Linux. Record Docker Desktop version and command output separately for a Windows run.

## Optional native loop

For frontend-only work the existing app npm run dev remains sufficient. For a host-native server, stop the full stack first and expose PostgreSQL only on loopback. From the root in PowerShell run

```powershell
docker compose -f compose.yaml -f compose.db.yaml up -d --wait db
$env:PGHOST = '127.0.0.1'
$env:PGPORT = '55432'
$env:PGUSER = 'ndv'
$env:PGDATABASE = 'ndv'
$env:NDV_RUNTIME_PASSWORD = (Get-Content .env | Where-Object { $_ -match '^NDV_RUNTIME_PASSWORD=' }) -replace '^NDV_RUNTIME_PASSWORD=', ''
$env:PGPASSWORD = (Get-Content .env | Where-Object { $_ -match '^NDV_DB_PASSWORD=' }) -replace '^NDV_DB_PASSWORD=', ''
$env:NDV_MEDIA_ROOT = (New-Item -ItemType Directory -Force .local/media).FullName
Set-Location server
npm ci
npm run migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
$env:PGUSER = 'ndv_runtime'
$env:PGPASSWORD = $env:NDV_RUNTIME_PASSWORD
Remove-Item Env:NDV_RUNTIME_PASSWORD
npm run dev
```

This uses a separate host media directory and the same project database. In a separate PowerShell terminal from the root run

```powershell
$env:NDV_DEV_API = 'http://127.0.0.1:3000'
Set-Location app
npm ci
npm run dev
```

Stop the native processes, close the terminals to clear session variables and run docker compose -f compose.yaml -f compose.db.yaml down from the root. No host database port remains open.
