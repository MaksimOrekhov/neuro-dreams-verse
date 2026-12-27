# Recover on a clean host

For complete VPS loss follow the [NDV-045 entry procedure](recovery-runbook.md) first. Use the independent pin, identity and `backup:fetch` to materialize exactly one verified generation. The database and media instructions below apply after that step. Keep legacy tar archives on the separate manual path.

```mermaid
flowchart TD
  A[Fence source and pause jobs] --> B[Trusted checkout and offline copy]
  B --> C[Verify manifest and payload]
  C --> D[Drill on isolated PostgreSQL 17]
  D --> E[New database and empty media path]
  E --> F[Migrate and restore transaction]
  F --> G[Compare rows, references, sequence and sessions]
  G --> H[Commit and enable runtime connections]
  H --> I[Check before writes]
  I --> J[Private API smoke test and cutover]
  F --> K[On failure quarantine target]
  G --> K
```

1. Stop routing and all writers including cleanup, import and publication. Isolate the failed machine. Preserve evidence and the last working pair. Never run volume cleanup or an import against a damaged source. On complete host loss provision a clean encrypted disk, dedicated PostgreSQL 17 with UTF-8 and ICU support. For v1 match the original locale and collation, and Node 22.22. Use an isolated loopback network, a fresh admin credential and an empty maintenance database `ndv_test`. Never point a drill at the working cluster.
2. Check out the recorded revision. Run `npm ci --prefix server --ignore-scripts` and `npm ci --prefix app --ignore-scripts`. Keep migration line endings unchanged. No global PostgreSQL dump tools are needed. Take the approved archive and separately held age identity to a trusted recovery host. Decrypt into private scratch with `age -d -i "$identity_file" -o "$scratch/recovery.tar" "$archive"`. Inspect the tar inventory. Reject unexpected roots, absolute paths, traversal, links and special files. Extract only the expected generation into a new owner-only vault, without restoring foreign owners or permissions. Reapply protected ACLs on Windows. Do not copy a live mutex.
3. Set the [backup environment](backup.md) for the **new** cluster. Keep `NDV_MEDIA_ROOT` as an absolute reserved source path distinct from both new paths. It can be absent on a lost host. Set `NDV_DB_VOLUME` to an accessible directory on the actual database filesystem if the server data directory is private or containerized. Confirm free space and quotas independently. Each destination filesystem must have more than 32 MiB plus twice the dump and media payload plus twice the source database size. Budget separately for WAL, temporary files, filesystem overhead and concurrent growth.
4. Check the generation, drill and restore as below. Use a new strong runtime password of at least 16 characters, different from the administrator password. Stop on any nonzero exit. The restore parent must already exist and the final path must be absent.

For a cross-platform move follow the [Windows to Linux checklist](windows-to-linux.md) first. Check the returned `compatibility` and `destination` fields before starting the API.

## Windows PowerShell

```powershell
$env:PGDATABASE='ndv_test'
$env:NDV_DB_VOLUME='D:\Recovery'
npm --prefix server run backup:list
$id=Read-Host 'Trusted generation ID'
npm --prefix server run backup:verify -- --id $id
if ($LASTEXITCODE) { throw 'Verification failed' }
npm --prefix server run backup:drill -- --id $id
if ($LASTEXITCODE) { throw 'Drill failed' }
$env:NDV_RESTORE_ROOT='D:\Recovery\media-01'
$env:NDV_RESTORE_PASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'New runtime password' -AsSecureString)).Password
$report=npm --silent --prefix server run backup:restore -- --id $id --json
if ($LASTEXITCODE) { throw 'Restore failed' }
$env:PGDATABASE=($report | ConvertFrom-Json).result.database
$env:NDV_MEDIA_ROOT=$env:NDV_RESTORE_ROOT
npm --prefix server run backup:check -- --id $id
if ($LASTEXITCODE) { throw 'Validation failed' }
$env:PGUSER=$env:PGDATABASE+'_runtime'
$env:PGPASSWORD=$env:NDV_RESTORE_PASSWORD
Remove-Item Env:NDV_RESTORE_PASSWORD
npm --prefix server run build
npm --prefix server start
```

## Linux with native PostgreSQL or Docker Compose

For a separate disposable Compose project, save this as `recovery.yaml` in a new private directory outside the checkout. Supply `PGPASSWORD` via a protected environment. Use a unique project name and unused port. Use a local Docker data filesystem with known capacity.

```yaml
services:
  db:
    image: postgres:17-bookworm
    ports: ["127.0.0.1:55432:5432"]
    environment:
      POSTGRES_USER: ndv_ci
      POSTGRES_DB: ndv_test
      POSTGRES_PASSWORD: ${PGPASSWORD:?required}
    volumes: ["recovery_data:/var/lib/postgresql/data"]
volumes:
  recovery_data: {}
```

Run `docker compose -p ndv-drill-01 -f recovery.yaml up -d db` and wait for `docker compose -p ndv-drill-01 -f recovery.yaml exec db pg_isready -U ndv_ci -d ndv_test`. Use the host checkout for Node commands. Point `NDV_DB_VOLUME` at an accessible host path on the same filesystem as the new volume. Do not use a remote Docker daemon or guess a VM's free space. In native mode use the actual data mount. For capture from an already synchronized Linux Compose project, a private bind mount can be added to the one-off operator only using `docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps -v "$NDV_BACKUP_ROOT:/vault" -e NDV_BACKUP_ROOT=/vault migrate npm run backup:create`. Provision the mount 0700 owned by the container operator first. Transfer to the isolated recovery environment.

```bash
set -euo pipefail
export PGDATABASE=ndv_test
npm --prefix server run backup:verify -- --id "$id"
npm --prefix server run backup:drill -- --id "$id"
export NDV_RESTORE_ROOT=/srv/private/media-01
read -rsp 'New runtime password ' NDV_RESTORE_PASSWORD
export NDV_RESTORE_PASSWORD
npm --prefix server run backup:restore -- --id "$id"
read -rp 'Generated recovery database name ' PGDATABASE
export NDV_MEDIA_ROOT="$NDV_RESTORE_ROOT"
npm --prefix server run backup:check -- --id "$id"
export PGUSER="${PGDATABASE}_runtime" PGPASSWORD="$NDV_RESTORE_PASSWORD"
unset NDV_RESTORE_PASSWORD
npm --prefix server run build
npm --prefix server start
```

## What succeeds and what remains fenced

The admin connects only to a maintenance database (`postgres` or `ndv_test`, drills require the latter). Use a dedicated local superuser. The tool chooses a random `recovery_` database, denies public connections, sets a zero connection limit and provisions a separate runtime role. The drill owns and removes only its own random fixture and temporary media. Restrict access to temporary space and ensure it is encrypted. The permanent restore never removes a database.

Every restore starts with migration and archive checks. It copies into new storage, loads rows under constraints, resets the revision sequence, compares every ordered table digest and count, rechecks active projection and immutable files and verifies zero sessions before opening access. Allocator triggers are suspended during historical inserts and restored before commit. UUID normalization for comparison follows validation of the actual new binding. No library mutation or publication is replayed. A new storage UUID is the default for clones and moves to a new store. Use `--retain-identity` only for a fenced replacement of a lost volume with no other writer. Keep the two paths separate even then.

Run `backup:check` **before** logins or writes. It expects exactly the recovered state. Validate `/health/ready`, `/api/v1/catalog`, the expected revision and both download formats privately. For opt-in accounts follow [loopback sync](account-sync.md) with the recovered runtime role. Confirm an old session fails and sign in again using a controlled account. Keep sandbox publication endpoints disabled outside fixtures. The existing owner import commands remain restricted to their original target. Do not rename the recovered database or use those commands for cutover. Switch database, runtime secret and media path together only after approval. Start a new vault for the new identity.

**Rollback.** Before accepting writes stop the new API and restore the old configuration pair only if verified healthy. Invalidate old sessions on the original environment before reopening. After writes, fence both sides and preserve a fresh snapshot of the new side first. Reconcile any divergence explicitly. Never blindly switch to stale user data. If the source is lost, repeat into another fresh target using an earlier drilled generation. A failed or interrupted restore can leave a role, database and directory. Keep them quarantined, inventory their creation time and identity, and obtain explicit operator confirmation before any manual disposal. No automatic retry into those paths.
