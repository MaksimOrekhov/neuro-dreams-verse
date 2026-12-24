# NDV-028 · Local catalog import

The only CLI input is the approved [live.ts](../../app/src/content/live.ts) public projection. It combines the demos with published editions, including Winter Watch. Neither draft folders nor Studio exports are CLI inputs. The command does not change application files, publish content or switch Vue to HTTP.

## Run locally

Use Node 22.22+, PostgreSQL 17 and a trusted checkout. Install both lockfiles from the root with npm ci --prefix app --ignore-scripts and npm ci --prefix server --ignore-scripts. The app supplies its existing validators and sharp. Server install scripts stay disabled. Use a fresh terminal separate from Nest. Never pass the owner environment to the API.

For the existing Windows workstation only, start the ignored native cluster and apply migrations with `node .local/pg27/local.cjs db`. The CLI uses this checkout's ignored credential file on loopback port 55479 only when none of the five PG connection settings are present. No local helper or password is committed. On another machine follow [database.md](database.md) through the migration step with PGDATABASE=ndv and keep that owner terminal for the CLI only.

```powershell
npm --prefix server run catalog:import
npm --prefix server run catalog:import -- --dry-run
$plan = npm --silent --prefix server run catalog:import -- --dry-run --json | ConvertFrom-Json
if ($LASTEXITCODE -or !$plan.canApply) { throw 'Review the import plan' }
npm --prefix server run catalog:import -- --apply --expect=$($plan.token)
npm --silent --prefix server run catalog:import -- --apply --json
```

Apply requires the literal --apply option. The optional token binds the reviewed source and actual database state. Other or conflicting flags are rejected. Use --silent to suppress npm banners for JSON. A conflict or failed check returns nonzero. The CLI accepts only database ndv on 127.0.0.1. Keep author work in a separate database or cluster. An empty ndv is the only supported initial target.

For Docker Compose use the checked-in [loopback overlay](../../compose.db.yaml) and run the CLI on the host. This keeps private credentials and the app validator tree out of the API image. Start with a private .env per [local setup](README.md) and stop any full stack first. With default ports, in a dedicated PowerShell window:

```powershell
docker compose -f compose.yaml -f compose.db.yaml up -d --wait db
docker compose -f compose.yaml -f compose.db.yaml run --build --rm migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
$env:PGHOST='127.0.0.1'
$env:PGPORT='55432'
$env:PGUSER='ndv'
$env:PGDATABASE='ndv'
$env:PGPASSWORD=(Get-Content .env | Where-Object { $_ -match '^NDV_DB_PASSWORD=' }) -replace '^NDV_DB_PASSWORD=', ''
npm --prefix server run catalog:import -- --dry-run
npm --prefix server run catalog:import -- --apply
docker compose -f compose.yaml -f compose.db.yaml down
```

Close the terminal to clear credentials. The normal down command retains volumes. Adjust PGPORT for a custom NDV_DB_PORT. Do not mix the native and Compose targets.

### Example reports

Abbreviated revision 1 reports for the pinned V1 baseline. Counts in the importer come from the source.

```json
{"mode":"dry-run","result":"planned","workCount":9,"releaseCount":5,"themes":4,"uniqueFiles":27,"conflicts":[],"canApply":true}
{"mode":"apply","result":"applied","revision":"1","changes":17,"media":"source_verified"}
{"mode":"apply","result":"unchanged","revision":"1","changes":0,"newFiles":0}
```

Digest 0191d6e7c9828adc0bfd7243fe3063603f6ffc64ce17847019e23a4bf4b10b3b. The full report lists added, updated and missing public IDs, unchanged counts, link changes by owner and timing. Changes count affected works and editions plus one each for changed layout (source order or latest count), featured and collection lists. Child rows and files are detailed separately. For quarantined data the comparison assumes no trusted prior manifest. No proposed writes are allowed.

## Data flow and authority

1. [source.mts](../../server/scripts/catalog/source.mts) calls validateManifest, fields, safeText, validateAssets and the existing release validateFiles. The live module also runs validateEditorial. Only declared public fields pass. Symlinked descendants are rejected. Every distinct URL gets a size, format, dimensions and SHA-256 check. One complete decode per distinct byte sequence checks the public metadata policy. Images are processed serially. The source digest uses SHA-256 over UTF-8 JSON with sorted object keys, original arrays and per-role file hashes in schema role order.
2. [snapshot.mts](../../server/scripts/catalog/snapshot.mts) fingerprints the actual relations with ordered row hashes in UTC, including retired identities, allocator, ranks, revisions and old variants. On a nonempty target, a matching active receipt is mandatory. Drift, including changes to child rows only, blocks writes. The receipt is immutable and references a revision with its operation timestamp. The digest alone never authorizes overwrite. Only successful changes create receipts. Blocked attempts, dry runs and unchanged replays return reports without persistent audit writes.
3. [plan.mts](../../server/scripts/catalog/plan.mts) compares full reconstructed parents and ordered children. Changed titles, editorial dates, colors, traits and focus are explicit metadata updates. Release IDs are case sensitive. IDs, slugs and edition numbers are permanent. Missing works or releases block the whole operation. Replace membership and placements only for a valid complete source. Historical media versions and reservations remain. Changed variants require a strictly higher version. Bytes under any known URL cannot change. Shared SHA-256 values reuse one media_files row with an optional public_key on asset_versions to retain the manifest URL.
4. [import.mts](../../server/scripts/catalog/import.mts) opens a repeatable-read read-only transaction for planning. Apply records the initial revision, verifies media outside the write transaction, then takes transaction locks 25001 and 25002 in that order. SHARE ROW EXCLUSIVE locks cover all imported tables and receipts while plain readers continue. The importer rereads the journal, revision, fingerprint and references under lock at READ COMMITTED. Identical concurrent imports coalesce. A different winner invalidates the plan. Use --expect for separate dry-run and apply processes.
5. [write.mts](../../server/scripts/catalog/write.mts) binds batches of up to 1,000 records. It inserts the highest new work ID first to advance the allocator once. Public source order is independent of physical insertion. It handles zero-row identity replays without relying on RETURNING. It clears affected pins before memberships, writes parents, replaces affected ordered children, restores pins, appends files and versions and checks deferred constraints. No blanket conflict suppression.
6. Reconstruct the manifest from typed SQL reads, explicit source ID arrays, child positions and highest version per role. Compare arrays directly, then compare buildCatalog and buildVolumes including related works, covers, latest order, featured and URLs. Home ties use ascending ID, Newest uses descending ID, edition ties use ascending number. Recheck the file hashes before changing the active revision. Commit the receipt and activation together. readSnapshot uses one repeatable-read view.

## Recovery and media boundary

The snapshot is active locally only after verification against app/public. **source_verified** does not certify a separate storage volume. No file is copied by the importer. NDV-029 must verify bytes in its own adapter before serving any media. Do not change files during a run. External filesystem changes after verification cannot be rolled back by PostgreSQL.

Back up the database and matching checkout before changes. A validation, FK, 23505 or 23514 error, lock timeout or disconnect before commit leaves the previous snapshot readable. An aborted PostgreSQL identity allocation may leave a revision number gap. Reinspect with dry-run after a disconnect during commit. Resolve missing files from the reviewed checkout. For identity conflicts check history. Preserve unexpected local edits separately, never erase them to make a plan pass. Retry from a new plan. Receipts and previous markers do not contain historical snapshots. Use a paired backup for restoration after an unwanted committed update.

## Reproduction and sizing

Use the disposable ndv_test environment from [database.md](database.md), run npm --prefix server run migrate, npm --prefix server run check and npm --prefix server run catalog:benchmark. Never benchmark against author data. The benchmark allocates its own fixture databases and temporary files. Test data uses 25 works per release and one public WebP sample copied into isolated fixture groups with temporary hard links. Each work has its own URL shared among three roles. Media timing therefore measures repeated content and does not predict decoding 10,000 distinct full-size images. No synthetic image generation.

Windows x64, native PostgreSQL 17.12. One observed run per phase. Times in ms include media validation and the final byte check on writes. PG measures driver wait including transport. The remaining time includes JS mapping and comparisons. Queries count client database calls including transaction control, excluding the sizing probe and trigger internals. RSS is sampled after the phase, including Node and sharp. Database MiB includes system catalogs and indexes and excludes WebP bytes and WAL.

| Works | Phase | Total | Media | PG | Queries | RSS MiB | DB MiB |
|---:|---|---:|---:|---:|---:|---:|---:|
| 9 | Dry | 306 | 291 | 14 | 11 | 193.5 | 8.51 |
| 9 | First | 334 | 299 | 31 | 42 | 196.9 | 8.90 |
| 9 | Repeat | 272 | 263 | 7 | 20 | 204.1 | 8.90 |
| 9 | Title | 318 | 301 | 15 | 32 | 197.8 | 8.90 |
| 1,000 | Dry | 272 | 261 | 9 | 11 | 199.5 | 8.51 |
| 1,000 | First | 707 | 419 | 228 | 45 | 206.6 | 10.41 |
| 1,000 | Repeat | 347 | 221 | 76 | 20 | 223.3 | 10.41 |
| 1,000 | Title | 562 | 357 | 151 | 32 | 222.8 | 10.41 |
| 10,000 | Dry | 2476 | 2448 | 9 | 11 | 179.3 | 8.36 |
| 10,000 | First | 7021 | 3399 | 2040 | 118 | 208.9 | 22.83 |
| 10,000 | Repeat | 3701 | 1953 | 484 | 20 | 228.8 | 22.83 |
| 10,000 | Title | 5223 | 3210 | 891 | 32 | 262.8 | 22.86 |

The process high-water RSS reached 266.6 MiB. Full metadata and fingerprints scale with catalog size. Allow separate headroom for PostgreSQL, the OS and image decoding. Measure realistic image diversity and storage bandwidth before sizing a VPS.
