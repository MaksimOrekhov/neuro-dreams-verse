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
  Sync -->|transaction| Set[(published_media)]
  Browser --> Vite --> Media[Nest MediaModule]
  Media --> Set
  Media -->|read only| Volume
```

## Run on Windows

Use Node 22.22.0 and PostgreSQL 17. From the repository root install both trees with `npm ci --prefix app --ignore-scripts` and `npm ci --prefix server --ignore-scripts`. Back up the local database and matching media volume before upgrading. Keep one dedicated media root per database. Do not mix host paths and Docker volumes.

On the existing E: workstation use a fresh terminal without PG overrides. The untracked helper starts the loopback cluster and migrates ndv when you choose to upgrade. No password is needed on the command line. The owner CLI defaults to the same .local/pg27 configuration, including its media directory. On other installations supply the five PG variables as in [the local guide](README.md) with an owner, loopback host, database ndv and an existing absolute NDV_MEDIA_ROOT. Keep owner credentials out of the API process.

```powershell
node .local/pg27/local.cjs db
# For an already imported catalog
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
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --dry-run
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --apply
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:verify
```

## Lifecycle and failure boundaries

1. NDV-028 records source_verified for app/public only. Under a repeatable-read snapshot the CLI checks migration history, active import fingerprint, projected manifest and digest including the SHA-256 per role. Logical media_files.object_key and asset_versions.public_key stay intact. Shared bytes use one physical object. Source paths come exclusively from the validated projection, including the three published Holly Archer files. Studio inputs and other Audit files are never copied.
2. Both sync modes reuse the catalog storage and editorial checks, validateAssets and the Sharp decoder in validateFiles. These check actual VP8 WebP, metadata, dimensions, sizes and digest. Keep 48 MP master, 16 MP download, 12 MP JPEG, 8192 px JPEG edge. This adapter also caps each prepared file at 64 MiB. No transcoding or upscaling. Dry-run reads and hashes existing objects without creating directories. Its token binds revision, digest and missing hashes. An apply with a stale token fails. A successful apply changes the missing set, so refresh the token before retrying.
3. Reader exposes stat (undefined on absence), verify and read. Storage adds stage returning commit/abort, inventory and conditional remove. LocalStorage streams to staging/<random-id>.part with exclusive creation, hashes the actual stream, flushes and checks the temporary bytes twice including just before linking. objects/ab/cd/<sha256>.webp spreads directories by the first two digest bytes. Hard links on the same filesystem provide create-if-absent on NTFS and Linux. Unsupported volumes fail closed. Concurrent losers verify the winner. Abort unlinks only the operation's own temporary name.
4. Sync rechecks the sources and all final objects outside the publication transaction. Shared advisory lease 25003 covers staged writes only and excludes cleanup. No catalog lock covers file copies or decoding. The final transaction takes 25002 in importer order, locks the referenced relations against changes, rechecks revision, digest and the complete ordered (work, role, version, SHA) set. It replaces published_media only on change. Its foreign keys bind each row to an immutable asset version and import. MVCC readers see the previous delivery set until commit. Runtime has SELECT only and no receipt access. A newer import alone does not publish new bytes or revoke the previous complete set.
5. The database and disk have no joint commit. Rollback or a crash after linking leaves reusable verified files. Retry sync to fill missing files. An existing damaged hash blocks sync. Stop writers, isolate the damaged file outside the root, restore trusted source and rerun dry-run, apply and verify. Never overwrite immutable bytes. Keep staging and object trees private to trusted writers. Component lstat, no-follow where supported, descriptor identity and hash checks reject symlinks and ordinary replacement. Node path operations cannot defend against a hostile local administrator racing directory renames. A sudden loss of power can lose a directory entry even after file sync. Verification is a point-in-time check.
6. media:verify checks the current imported set against storage and publication independently of app/public. Missing or unpublished results exit nonzero. Readiness of /health/ready is infrastructure only. NDV-030 must match the published revision and check all bytes before returning a consistent catalog, returning unavailable on a mismatch. Import receipts do not contain historical catalog snapshots. This change exposes no catalog endpoint.
7. Cleanup defaults to a plan. All media_files hashes are retained, including shared and historical links. Only recognized unreferenced files and abandoned stages older than 24 hours qualify. For disposable tests only, pass --apply --expect=<cleanup-token>. The CLI recomputes the plan, excludes concurrent writers, rechecks revision, references and file identity before unlinking. An interrupted deletion cannot roll back filesystem changes. Replan and retry. Never run cleanup on a shared root.
8. To roll back, stop the CLI and API, disable NDV_DEV_API and keep the static gallery. For an older backend restore the paired pre-upgrade database and volume in isolation. Older binaries reject a newer migration journal. Never edit receipts, migration history or delete volumes to downgrade.

## HTTP and portability

mediaUrl maps public work ID, role, positive version and digest to /media/v1/{id}-{role}-{version}-{sha256}.webp. This is separate from the static URL and disk layout. See [OpenAPI](../../server/openapi.json). The raw name must match exactly. No listings, uploads, query parameters, arbitrary paths or encoded aliases. The database authorizes the tuple in one indexed lookup. Missing, invalid and corrupt objects return a safe 404, infrastructure failures 503. Errors omit paths, credentials and SQL.

GET verifies before headers, then streams from the same descriptor with 128 KiB block hashes and backpressure. A change during delivery interrupts the response. Disconnects cancel work and close the descriptor. HEAD and If-None-Match verify bytes before returning headers or 304. Successful responses use image/webp, exact length, nosniff, quoted SHA-256 ETag and public, max-age=31536000, immutable. Old cached public bytes may survive for a year. A new version gets a new URL and changed bytes get a new validator. An uncached retired URL returns 404.

For S3/R2 implement the same contract with private multipart staging, conditional creation, SHA-256 verification independent of provider ETags, version-pinned streaming and conditional deletion. Keep origin selection separate from mediaUrl. Re-run test/storage-contract.mjs, fault and same-origin browser tests before changing adapters. No cloud services or new runtime packages are required.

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

One local run per phase excluding import. Times in ms. Lock measures acquisition return through commit for 25002. Lease is concurrent writer time excluding cleanup. SQL counts client query calls. RSS and cumulative process peak include the fixture and earlier phases. Source counts bytes per distinct declared source URL for one pass. Each sync reads those bytes three times (header validation, decode or hash, final source check) plus the input stream for each missing file. Verify reads one pass of the unique stored bytes. Disk is payload file length excluding filesystem allocation overhead. Savings compare the storage payload with one copy per role.

|Works|Phase|Total|Lock|Lease|SQL|RSS/peak MiB|Source B|Unique|Disk B|Saved B|
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|9|first|589.3|8.6|184.8|24|231/271|3444692|27|3444692|0|
|9|repeat|515.5|1.7|0.0|20|239/273|3444692|27|3444692|0|
|9|verify|55.3|0.0|0.0|17|231/273|0|27|3444692|0|
|9|one|498.3|2.4|8.1|22|238/273|3444692|27|3444692|0|
|1000|first|583.3|39.4|6.8|24|261/273|22624000|1|22624|67849376|
|1000|repeat|538.7|8.2|0.0|20|266/276|22624000|1|22624|67849376|
|1000|verify|140.4|0.0|0.0|17|270/276|0|1|22624|67849376|
|1000|one|559.0|45.6|8.1|24|288/288|22679862|2|78486|67826752|
|10000|first|5687.5|405.6|14.6|24|326/345|226240000|1|22624|678697376|
|10000|repeat|5325.6|66.7|0.0|20|322/345|226240000|1|22624|678697376|
|10000|verify|1056.1|0.0|0.0|17|327/345|0|1|22624|678697376|
|10000|one|5628.5|454.8|11.2|24|370/385|226295862|2|78486|678674752|

The real one-file case restores a missing Holly thumb. Synthetic works have three identical roles and distinct hard-linked source names for one 22,624-byte thumbnail. The one-file change introduces a second digest (55,862 bytes) through a new preview version. This measures repeated bytes and reference scaling. It cannot predict 10,000 unique full-size images. On a small VPS schedule the CLI separately from peak traffic and budget for PG, Sharp, the filesystem cache and metadata in addition to the measured process.

Holly Download, direct loopback Nest, 100 requests per cell. Cold starts a fresh application and pool per batch with new TCP connections. Warm primes a batch and reuses connections. OS file cache was left alone. There is no server byte cache. TTFB measures the response header event. Each timing is p50/p95 in ms. 304 is a conditional GET. Handles count the whole Windows process including sockets.

|Method|Parallel|State|TTFB|Complete|RSS MiB|Handles|
|---|---:|---|---|---|---:|---:|
|GET|1|cold|33.05/135.32|34.71/137.44|181|313|
|GET|1|warm|3.68/8.45|4.93/10.23|181|313|
|GET|10|cold|75.28/102.62|82.98/113.48|194|315|
|GET|10|warm|19.15/24.35|26.99/31.88|210|332|
|GET|25|cold|91.76/120.76|105.81/128.7|180|313|
|GET|25|warm|47.93/79.63|66.95/86.13|208|362|
|HEAD|1|cold|28.4/137.43|28.44/137.47|199|310|
|HEAD|1|warm|1.81/2.71|1.83/2.73|218|311|
|HEAD|10|cold|43.27/47.76|43.28/47.78|223|305|
|HEAD|10|warm|11.07/12.67|11.09/12.68|228|324|
|HEAD|25|cold|57.16/66|57.19/66.01|232|306|
|HEAD|25|warm|24.19/27.62|24.2/27.63|233|354|
|304|1|cold|23.58/132.49|23.6/132.52|220|302|
|304|1|warm|1.81/2.17|1.82/2.19|244|303|
|304|10|cold|38.09/45.34|38.1/45.36|247|305|
|304|10|warm|10.3/13.05|10.31/13.07|248|324|
|304|25|cold|56.59/63.35|56.61/63.37|251|305|
|304|25|warm|23.08/26.09|23.11/26.1|254|354|

After 1,800 measured requests and closing the keep-alive agent there were 304 handles and 254 MiB RSS. No sustained descriptor growth was apparent. This short run cannot exclude a slow leak. Repeat on the target host before sizing production.
