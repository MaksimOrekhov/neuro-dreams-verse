# Verified local media · NDV-029

The static Vue gallery and Pages keep their relative URLs. The opt-in Vite proxy matches only /media/v1/ under the media directory. Neither the gallery nor Studio needs a running API.

```mermaid
flowchart LR
  Git[Declared public WebP] --> Import[Catalog import]
  Import --> DB[(PostgreSQL 17)]
  Git --> Sync[Media CLI]
  DB --> Sync
  Sync --> Stage[Private staging]
  Stage -->|exclusive link| Volume[(SHA-256 objects)]
  Volume -->|verify| Sync
  Sync -->|transaction| Set[(published_media + media_binding)]
  Browser --> Vite --> Media[Nest MediaModule]
  Media --> Set
  Media -->|read only| Volume
```

## Run on Windows

Use Node 22.22.0 and PostgreSQL 17. From the repository root install both trees with `npm ci --prefix app --ignore-scripts` and `npm ci --prefix server --ignore-scripts`. Back up the local database and matching media volume before upgrading. Keep one dedicated media root per database. Do not mix host paths and Docker volumes.

On the existing E: workstation use a fresh terminal without PG overrides. The untracked helper starts the loopback cluster and migrates ndv when you choose to upgrade. No password is needed on the command line. The owner CLI defaults to the same .local/pg27 configuration, including its media directory. On other installations supply the five PG variables as in [the local guide](README.md) with an owner, loopback host, database ndv and an existing absolute NDV_MEDIA_ROOT. Keep owner credentials out of the API process.

```powershell
node .local/pg27/local.cjs db
# For an empty store and an already imported catalog
npm --prefix server run media:init
npm --prefix server run media:sync -- --dry-run --json
npm --prefix server run media:sync -- --apply --expect=<token-from-dry-run>
npm --prefix server run media:verify -- --json
npm --prefix server run media:cleanup -- --dry-run
node .local/pg27/local.cjs
```

Replace the placeholder including brackets. Use [catalog:import](catalog-import.md) first for an empty database or a new manifest. In another terminal run

```powershell
$env:NDV_DEV_API = 'http://127.0.0.1:3000'
npm --prefix app run dev
curl.exe -I http://127.0.0.1:5173/media/v1/10001-download-1-075b28346f1576235f49c9b6237893fde48e8fbe1a5d8891a5b5cd922f006e6e.webp
```

## Docker Compose

Follow [initial setup](README.md) including secrets. Start the regular stack first to populate the Linux dependency volumes. Only one-off CLI commands mount the extra read-only source tree and web dependencies. No host database port is required. The migration service owns writes and the API mounts media read-only. Only Vite publishes a loopback port.

```sh
docker compose up --build --wait
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run catalog:import -- --apply
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:init
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --dry-run
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --apply
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:verify
```

## Upgrade, identity and recovery

Stop API and writers and take matching backups. Run migrations through 0005_media_binding. It adds one empty singleton table with revision and storage UUID. Migrations 0000–0004 and existing publication rows are preserved. Runtime has SELECT on this table. An old publication has no binding and HTTP returns 503 for its references until the first verified apply. Do not mix old binaries with the upgraded database.

- Fresh root: create an empty dedicated directory if necessary and run `npm --prefix server run media:init`. The driver creates a private random UUID v4 in .ndv-media with a version field using a flushed temporary file and an exclusive hard link. Concurrent callers converge on the first marker. Repeating init reads it without writing.
- Existing pre-binding volume: inspect the root and run `npm --prefix server run media:init -- --adopt` instead. This verifies every recognized object's content address, including retained objects. It cannot change a binding or repair damaged data. Quarantine corrupt files offline before retrying. Unknown files never become public. Init alone grants no HTTP access.
- Next run dry-run, review the report, apply using its token, then verify. First successful publication binds this ID and revision in the same transaction. Normal sync never rebinds another ID. Once bound, a lost marker requires restoring the original from a trusted paired backup. Keep API offline during recovery. Use the same CLI flags on the Compose migrate service.
- To move a store between native paths or Docker volumes, stop all clients and writers. Back up the DB and copy the complete root including its hidden marker into an empty private destination. Preserve ownership and permissions. Mount at the desired path, run verify against the paired database before serving, then retire the old mount offline. If a new import is pending, complete sync and verify before resuming. In case of failure reconnect the original pair. Never operate two live writable clones. A byte-for-byte clone with the marker has the same logical identity. The marker is neither a secret nor proof of physical uniqueness.
- For an independent copy provision a fresh local database and empty root. Import the reviewed source and initialize a new ID, sync and verify. Alternatively copy just the objects into a fresh unbound root and explicitly adopt them against the fresh database. Never delete or regenerate an active marker to change a binding. There is no force switch.
- Storage.identity validates the marker on each use. CLI blocks on initialization_required, storage_unavailable, invalid_marker, unsupported_storage or storage_mismatch. Dry-run creates no files, directories or DB records. JSON reports use result=blocked, ready=false and a safe code for failures. An intact plan reports status=unpublished, missing_objects or ready. A changed receipt returns revision. Local table drift returns catalog. A mismatched token returns stale. Cleanup requires a binding and checks it again under lock. Its token includes the operation, ID, receipt and candidate stamps. The adapter checks identity immediately before each unlink. It never inventories the marker.
- Runtime reads the binding with the exact published variant. Wrong or invalid storage returns 503 before sending bytes or 304. Missing public objects return 404. The infrastructure health check does not assert publication readiness. The marker is checked both before and after byte verification. No storage UUID is returned to the browser.
- A disconnected PostgreSQL session releases advisory locks. A lost commit acknowledgement is ambiguous. Reconnect and verify before retrying. Completed links can be reused. Abandoned stages are eligible only after the grace period. A concurrent finalization can remove a listed stage before stat. Inventory skips that specific ENOENT. File identity checks and repeated marker reads narrow the time-of-check/time-of-use window. They cannot make filesystem operations transactional with PostgreSQL or stop an operator from remounting a root at the last instant. Require exclusive administrative control of mounts and trusted filesystem writers.

## Lifecycle and failure boundaries

1. NDV-028 records source_verified for app/public only. Under a repeatable-read snapshot the CLI checks migration history, active import fingerprint, projected manifest and digest including the SHA-256 per role. Logical media_files.object_key and asset_versions.public_key stay intact. Shared bytes use one physical object. Source paths come exclusively from the validated projection, including the three published Holly Archer files. Studio inputs and other Audit files are never copied.
2. Both sync modes reuse the catalog storage and editorial checks, validateAssets and the Sharp decoder in validateFiles. These check actual VP8 WebP, metadata, dimensions, sizes and digest. Keep 48 MP master, 16 MP download, 12 MP JPEG, 8192 px JPEG edge. This adapter also caps each prepared file at 64 MiB. No transcoding or upscaling. Dry-run reads and hashes existing objects without creating directories. Its token binds the sync operation, storage ID, revision, digest and missing hashes. An apply with a stale token fails. A successful apply changes the missing set, so refresh the token before retrying.
3. Reader exposes stat (undefined on absence), verify and read. Storage adds stage returning commit/abort, inventory and conditional remove. LocalStorage streams to staging/<random-id>.part with exclusive creation, hashes the actual stream, flushes and checks the temporary bytes twice including just before linking. objects/ab/cd/<sha256>.webp spreads directories by the first two digest bytes. Hard links on the same filesystem provide create-if-absent on NTFS and Linux. Unsupported volumes fail closed. Concurrent losers verify the winner. Abort unlinks only the operation's own temporary name.
4. Sync rechecks the sources and all final objects outside the publication transaction. Shared advisory lease 25003 covers staged writes only and excludes cleanup. No catalog lock covers file copies or decoding. All three modes finalize in a short transaction with shared advisory 25001 then exclusive 25002. SHARE locks cover every relation in snapshot.relations in importer order and catalog_imports. SHARE ROW EXCLUSIVE locks protect publication and binding. Under UTC the transaction recomputes the full 14-table fingerprint against the immutable receipt and checks publication membership. Direct updates must finish before the check or wait until commit. A lock timeout aborts the operation. Only marker validation touches storage under these locks. A trigger-based generation counter could shorten the check but adds write hooks for every table and operation including TRUNCATE. The measured subsecond repeated check favors using the existing canonical fingerprint. It replaces published_media only on change. Its foreign keys bind each row to an immutable asset version and import. MVCC readers see the previous delivery set until commit. Runtime has SELECT only and no receipt access. A newer import alone does not publish new bytes or revoke the previous complete set.
5. The database and disk have no joint commit. Rollback or a crash after linking leaves reusable verified files. Retry sync to fill missing files. An existing damaged hash blocks sync. Stop writers, isolate the damaged file outside the root, restore trusted source and rerun dry-run, apply and verify. Never overwrite immutable bytes. Keep staging and object trees private to trusted writers. Component lstat, no-follow where supported, descriptor identity and hash checks reject symlinks and ordinary replacement. Node path operations cannot defend against a hostile local administrator racing directory renames. A sudden loss of power can lose a directory entry even after file sync. Verification is a point-in-time check.
6. media:verify checks the current imported set against storage and publication independently of app/public. Missing or unpublished results exit nonzero. Readiness of /health/ready is infrastructure only. NDV-030 must match the published revision and check all bytes before returning a consistent catalog, returning unavailable on a mismatch. Import receipts do not contain historical catalog snapshots. This change exposes no catalog endpoint.
7. Cleanup defaults to a plan. All media_files hashes are retained, including shared and historical links. Only recognized unreferenced files and abandoned stages older than 24 hours qualify. For disposable tests only, pass --apply --expect=<cleanup-token>. The CLI recomputes the plan, excludes concurrent writers, rechecks revision, references and file identity before unlinking. An interrupted deletion cannot roll back filesystem changes. Replan and retry. Never run cleanup on a shared root.
8. To roll back, stop the CLI and API, disable NDV_DEV_API and keep the static gallery. For an older backend restore the paired pre-upgrade database and volume in isolation. Older binaries reject a newer migration journal. Never edit receipts, migration history or delete volumes to downgrade.

## HTTP and portability

mediaUrl maps public work ID, role, positive version and digest to /media/v1/{id}-{role}-{version}-{sha256}.webp. This is separate from the static URL and disk layout. See [OpenAPI](../../server/openapi.json). The raw name must match exactly. No listings, uploads, query parameters, arbitrary paths or encoded aliases. The database authorizes the tuple in one indexed lookup. Missing, invalid and corrupt objects return a safe 404, infrastructure failures 503. Errors omit paths, credentials and SQL.

GET verifies before headers, then streams from the same descriptor with 128 KiB block hashes and backpressure. A change during delivery interrupts the response. Disconnects cancel work and close the descriptor. HEAD and matching If-None-Match skip block digest construction but verify the entire object's bytes before returning headers or 304. Successful responses use image/webp, exact length, nosniff, quoted SHA-256 ETag and public, max-age=31536000, immutable. Old cached public bytes may survive for a year. A new version gets a new URL and changed bytes get a new validator. An uncached retired URL returns 404.

A future S3/R2 adapter must supply a persistent logical store identity, atomic initialization, independent namespace validation and conditional deletion tied to that identity and object version. Only a trusted immutable version guarantee would justify reusing an earlier verification. For S3/R2 implement the same contract with private multipart staging, conditional creation, SHA-256 verification independent of provider ETags, version-pinned streaming and conditional deletion. Keep origin selection separate from mediaUrl. Re-run test/storage-contract.mjs, fault and same-origin browser tests before changing adapters. No cloud services or new runtime packages are required.

## Evidence on Windows, Node 22.22.0, local PostgreSQL 17

Use the disposable ndv_test environment from [database.md](database.md) with a temporary NDV_MEDIA_ROOT, both clean dependency trees and Playwright Chromium installed. Run these from server. Each runner creates its own database, runtime role and temporary directory. Never point them at ndv.

```sh
npm run migrate
npm run check
npm run media:browser
npm run media:benchmark
```

The current manifest round trip includes Moonveil (0), Holly Archer (10001) and Winter Watch #5. Example apply output, selected fields only

```json
{"mode":"apply","revision":"1","works":9,"releases":5,"variants":27,"unique":27,"bytes":3444692,"missing":27,"created":27,"ready":true}
```

Missing counts objects before the run. Repeat created zero. Browser via Vite loaded 254×384, 1059×1600 and 1440×2176. The existing exportJpeg produced readable JPEGs at 1004×2176, 979×2176, 1224×2176 and 1088×2176 for 9:19.5, 9:20, 9:16 and 9:18. Missing images failed and the five subsequent download reads transferred zero network bytes.

## PR #54 review reproduction

The two new tests in test/integration/media-review.test.mjs first ran on c28ca88 with no implementation changes. Both failed. The title change returned ready=true, 27 publication rows, HEAD 200 and a later catalog verification error. An empty store B accepted A's token, reported ready=true with 27 rows, while A returned HEAD 404 and verify false. Both now reject before commit (catalog and stale respectively) with zero rows and HEAD 404 on first use. Additional tests cover retained publication, advisory wait and direct SQL fences, upgrades, volume changes and cleanup. The disappearing stage regression separately reproduced ENOENT before the inventory fix.

## Measurements before and after the review

Windows, Node 22.22.0, PostgreSQL 17. Paired values show c28ca88 / revised implementation with the same benchmark instrumentation. Repeat and verify are medians of three runs per dataset, first and one are single samples. Database setup and import excluded. Durations in ms. Lock measures 25002 acquisition return through commit. Recheck is the final fingerprint SQL inside that interval (absent on c28ca88). Lease is shared 25003 time. SQL counts client calls. RSS and cumulative peak in MiB include the harness and earlier phases. Differences from earlier runs reflect local load and cache variation.

|Works|Phase|Total|Lock|Recheck|Lease|SQL|RSS|Peak|Source B/pass|Object reads|Object B read|Unique|Disk B|
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|9|first|2777.6 / 530.6|4.6 / 5.5|1.8|1869.7 / 173.3|24 / 29|245 / 238|284 / 270|3444692|156|13778768|27|3444692|
|9|repeat|756.9 / 376.1|1.6 / 5.4|2.2|0.0 / 0.0|20 / 25|249 / 231|284 / 273|3444692|78|6889384|27|3444692|
|9|verify|111.3 / 41.5|0.0 / 4.4|2.2|0.0 / 0.0|17 / 25|245 / 232|284 / 274|0|39|3444692|27|3444692|
|9|one|582.3 / 368.8|1.5 / 5.7|2.6|12.2 / 5.8|22 / 27|246 / 238|284 / 274|3444692|80|6934632|27|3444692|
|1000|first|532.2 / 600.8|41.8 / 74.4|37.4|8.8 / 15.2|24 / 29|224 / 270|284 / 274|22624000|4|90496|1|22624|
|1000|repeat|486.2 / 552.3|6.5 / 42.5|37.8|0.0 / 0.0|20 / 25|228 / 272|284 / 283|22624000|2|45248|1|22624|
|1000|verify|112.7 / 162.5|0.0 / 44.6|40.0|0.0 / 0.0|17 / 25|232 / 285|284 / 285|0|1|22624|1|22624|
|1000|one|592.7 / 589.8|44.6 / 77.4|38.1|5.9 / 7.4|24 / 29|245 / 305|284 / 306|22679862|6|268696|2|78486|
|10000|first|5241.6 / 5172.0|437.3 / 582.4|177.9|10.1 / 14.9|24 / 29|314 / 304|349 / 322|226240000|4|90496|1|22624|
|10000|repeat|4567.3 / 4545.3|58.7 / 190.9|166.9|0.0 / 0.0|20 / 25|320 / 287|349 / 324|226240000|2|45248|1|22624|
|10000|verify|999.4 / 1070.4|0.0 / 193.7|166.0|0.0 / 0.0|17 / 25|429 / 276|451 / 324|0|1|22624|1|22624|
|10000|one|4859.2 / 5001.9|461.2 / 555.1|167.7|5.0 / 15.6|24 / 29|437 / 392|456 / 423|226295862|6|268696|2|78486|

Object I/O is measured positional reads of staged and final files. Counts and bytes were unchanged between implementations. Source bytes are counted once per distinct declared URL per pass. Sync performs three source passes (header, decode or hash, final recheck), plus one stream per missing object. Disk shows WebP payload without allocation overhead or the 43-byte marker. First writes that payload once. Repeat and verify write zero media bytes. The real one case restores one missing 22,624-byte Holly thumb. Each synthetic work uses a separate hard-linked name and three identical roles backed by one 22,624-byte object. For 10,000 works that is 226,240,000 source bytes per pass and 678,720,000 logical role bytes. The new synthetic preview adds 55,862 bytes, giving two distinct objects. This workload does not predict 10,000 unique full-size images. Budget memory for PostgreSQL, Sharp and OS caching separately.

### HTTP

Direct loopback Nest, Holly Download (558,154 bytes), 100 samples per row, ms. Cold starts a fresh application and pool per batch using new TCP connections. Warm primes one batch then reuses connections. OS file cache stays intact. TTFB is the response header event. Each timing column shows p50/p95. CPU per request is Node user and system time including the client harness and cold app setup, excluding PostgreSQL. FD counts peak simultaneous WebP descriptors observed during reads. Handles include the entire Windows process and sockets.

|Method|Parallel|State|TTFB before|TTFB after|Complete before|Complete after|CPU before / after|RSS MiB|Peak FD|Handles|
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
|GET|1|cold|36.39/133.42|28.08/135.82|37.81/134.92|29.35/137.2|25.47 / 21.09|193 / 189|1 / 1|325 / 312|
|GET|1|warm|3.63/8.71|4.02/9.6|4.96/10.24|5.17/12.1|11.71 / 10.94|211 / 177|1 / 1|325 / 313|
|GET|10|cold|51.79/69.23|54.77/71.63|57.49/72.3|59.97/74.34|9.69 / 10.78|216 / 196|9 / 10|327 / 315|
|GET|10|warm|18.38/23.2|19.38/26.66|25.95/29.24|26.18/33.4|4.84 / 5.78|220 / 208|10 / 10|346 / 332|
|GET|25|cold|87.06/108.34|77.78/92.47|100.33/115.97|85.88/96.88|7.81 / 4.84|223 / 208|22 / 23|327 / 313|
|GET|25|warm|39.93/60.82|45.63/61.67|55.85/64.93|56.34/64.96|4.07 / 6.57|227 / 214|25 / 25|376 / 362|
|HEAD|1|cold|27.85/138.19|25.41/133.44|27.89/138.22|25.45/133.49|11.40 / 9.84|225 / 221|1 / 1|324 / 310|
|HEAD|1|warm|2.19/3.88|2.65/3.38|2.23/3.91|2.68/3.41|2.35 / 2.96|224 / 226|1 / 1|325 / 311|
|HEAD|10|cold|48.35/59.01|41.51/45.77|48.38/59.05|41.53/45.79|5.15 / 3.45|224 / 227|8 / 7|319 / 313|
|HEAD|10|warm|13.41/22.59|10.92/12.47|13.43/22.61|10.94/12.5|4.06 / 1.87|200 / 231|10 / 10|338 / 332|
|HEAD|25|cold|72.87/77.98|58.92/63.06|72.9/78|58.94/63.08|5.78 / 3.13|204 / 233|16 / 13|320 / 305|
|HEAD|25|warm|28.78/32.76|27.93/31.66|28.8/32.77|27.94/31.67|1.72 / 2.03|218 / 238|20 / 15|368 / 354|
|304|1|cold|26.82/134.77|26.62/138.4|26.84/134.96|26.66/138.43|10.47 / 10.30|219 / 249|1 / 1|317 / 302|
|304|1|warm|1.8/3.36|2.54/3.08|1.82/3.39|2.56/3.1|3.44 / 2.50|219 / 250|1 / 1|318 / 303|
|304|10|cold|40.63/46.34|48.76/66.74|40.65/46.36|48.81/66.77|4.70 / 5.16|219 / 253|9 / 8|320 / 305|
|304|10|warm|10.81/13.44|10.75/12.28|10.83/13.46|10.76/12.3|2.80 / 1.88|219 / 256|10 / 10|339 / 324|
|304|25|cold|62.61/69.64|62.31/66.16|62.66/69.66|62.33/66.17|4.85 / 2.50|219 / 256|17 / 14|320 / 305|
|304|25|warm|28.36/33.84|26.64/32.69|28.38/33.85|26.66/32.7|2.04 / 2.66|224 / 232|18 / 13|369 / 354|

Per request before and after, GET reads 1,116,308 object bytes in 10 positional reads (two passes), HEAD and conditional 304 each read 558,154 bytes in five reads. The new marker is also read twice per successful request. HEAD and 304 now skip block digest generation. Keep the two GET passes for bounded streaming and detection of in-place edits after the initial verification. Size and timestamps cannot prove immutable content. A full buffer per request or a metadata-only cache would change these guarantees. Repeat on the deployment hardware before sizing. Both runs ended with zero tracked WebP descriptors after 1,800 measured requests each. A short benchmark cannot rule out slow leaks.
