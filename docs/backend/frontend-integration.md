# Vue and the local catalog · NDV-031

Static is the default. Only the Vite development gallery opts into API mode with VITE_CATALOG_MODE=api. NDV_DEV_API selects the proxy target independently. Production builds, Pages, Audit, the Design System and frozen screenshots remain static. No guest data goes to the server.

## Lifecycle

```mermaid
flowchart TD
  Boot[main.ts] --> Mode{Dev and explicitly api?}
  Mode -->|No| Bundle[Bundled live manifest]
  Mode -->|Yes| Cache[Read and validate IndexedDB candidate]
  Cache --> API[Same-origin GET /api/v1/catalog]
  API -->|200| Validate[Validate envelope and public fields]
  API -->|304 with usable candidate| Ready[Verified snapshot]
  API -->|Failure on startup| Probe{Usable cache and thumbnail?}
  Probe -->|Yes| Ready
  Probe -->|No| Bundle
  Bundle --> Build[buildCatalog + buildVolumes]
  Validate --> Build
  Build --> Ready
  Ready --> Pinia[Guest library]
  Pinia --> Router[Hash router]
  Router --> View[Vue gallery]
  View -->|Retry, online or focus| Update[Prepare next snapshot]
  Update -->|Success| Swap[Publish one reactive reference]
  Update -->|Failure| Keep[Keep current snapshot]
```

The app creates the Vue shell once. Slow API startup renders only a loading status. snapshot.ts owns the lazy static provider and a shallow publication reference. apiCatalog.ts uses generated getCatalog types plus strict runtime field checks and validateManifest in API URL mode through buildCatalog. Identity, dates, roles, dimensions, links, ordered membership, covers and featured placements are checked before consumers run. An invalid response cannot partially replace the catalog. See [wire contract](catalog-api.md). All requests are relative. Details come from the same manifest without per-work fetches.

Router validation consults the current snapshot. During degradation unknown collection paths and preview queries stay in place until recovery or navigation. A missing collection in a complete snapshot redirects to the list. An unknown art query opens no modal. One router and one Pinia survive Retry. Publishing a new generation remounts page-local UI and the preview to cancel stale exports and slider state. URL filters, query, selected slug, library and Undo remain. Zoom and selection drafts may reset across generations.

## Cache, failure and recovery

- IndexedDB ndv.public / snapshots holds one entry per origin and proxy fingerprint. Version 1 stores the full v1 JSON body, revision string, ETag, checked time, source and checksum. This keeps large objects out of synchronous library storage. The checksum detects accidental corruption. It does not authenticate a hostile local writer.
- Validate a persisted candidate again before sending If-None-Match. Use fetch no-store to control browser reuse. A 304 requires a matching candidate. Otherwise retry once without a validator. Accept only complete JSON 200 responses with a strong ETag. Ignore older revisions and results of superseded or disposed jobs. A read/write transaction checks revision order across tabs. Persistence is best effort. Blocked storage, quota or write failures leave the live in-memory snapshot usable.
- Bound cache access to 800 ms, the HTTP attempt including conditional retry to 5 s and the startup media probe to 1.2 s. The last checked time never implies freshness. No polling. Revalidate on window focus, online or explicit Retry. An already open idle tab can show its last good state until one of these events or an image error.
- Keep the current generation on error. At cold startup prefer a revalidated cached manifest when a same-origin thumbnail HEAD succeeds. Otherwise use the entire bundled catalog. A positive probe only supports degraded display. Only Catalog API success confirms readiness. A no-op SQL write can produce 503 while media:verify still passes. Run verified media:sync --apply and Retry. A missing server can require restarting NestJS first.
- The JSON cache contains no WebPs. A single probe cannot guarantee every file. Missing images have local failure handling and the gallery offers Retry. Server URL retries keep the exact versioned path. Thumbnail and Preview failures are independent of Original. A failed export is never added to Downloads. There is no service worker, offline original archive or guarantee of cold startup without Vite itself.
- Guest storage accepts well-formed safe nonnegative work IDs and case-sensitive release IDs regardless of visibility. The view resolves only available references. Folder membership still requires a saved reference. Clearing visible history preserves unresolved entries. Existing limits of 8 recent works and 100 requests, quarantine, schema guard and per-operation Undo tokens remain. Cross-tab storage events and stale-write checks are best effort, not a distributed transaction.

## Windows without Docker

Use Node 22.22.0 and PostgreSQL 17. On the existing workstation the untracked helper targets ndv, so back up the matching DB and media directory before upgrading. Start in a fresh terminal without PG overrides. For a different machine follow [database setup](database.md). The following commands are for intentional local use, never for fixture tests.

```powershell
Set-Location E:\NeuroDreamsVerse
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
node .local/pg27/local.cjs db
# Only for initial import or a reviewed change
npm --prefix server run catalog:import -- --dry-run
npm --prefix server run catalog:import -- --apply
# Only for a fresh empty media root
npm --prefix server run media:init
# After upgrading or importing, inspect the plan before applying
$plan = npm --silent --prefix server run media:sync -- --dry-run --json | ConvertFrom-Json
$plan
if ($plan.canApply) { npm --prefix server run media:sync -- --apply --expect=$($plan.token) }
npm --prefix server run media:verify
node .local/pg27/local.cjs
```

For legacy adoption, see [media storage](media-storage.md). With an up-to-date publication only the final command is necessary. In a second PowerShell session run

```powershell
Set-Location E:\NeuroDreamsVerse
$env:NDV_DEV_API = 'http://127.0.0.1:3000'
$env:VITE_CATALOG_MODE = 'api'
npm --prefix app run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [gallery](http://127.0.0.1:5173/), [Winter Watch](http://127.0.0.1:5173/#/collections/winter-watch), [Holly Archer](http://127.0.0.1:5173/#/wallpapers?art=holly-archer), [proxy JSON](http://127.0.0.1:5173/api/v1/catalog) or [direct JSON](http://127.0.0.1:3000/api/v1/catalog). Keep the same host and port for browser storage. Stop Vite and Nest with Ctrl+C. To revert set VITE_CATALOG_MODE to static and restart Vite. No database rollback is needed.

## Docker Compose

Follow the [Compose and media instructions](catalog-api.md#start-and-recover) to initialize the local environment, migrate, import and sync. Enable the web mode with the following command sequence in PowerShell.

```powershell
$env:VITE_CATALOG_MODE = 'api'
docker compose up --build --wait --wait-timeout 180
```

Use the same 5173 links. Port 3000 remains internal. Return to static by setting the variable to static and repeating up. No volume deletion is required.

## Verification and performance

Run npm run check in app with the three Playwright engines installed. The production preview is on 4186, frozen fixtures on 4187 and API mock dev server on 4188. For the native milestone set up [ndv_test](database.md) with temporary media and fixture privileges, then run in server

```sh
npm run migrate
npm run check
node --import tsx scripts/gallery-browser.mjs
node --import tsx scripts/gallery-benchmark.mjs
```

Optional NDV_EVIDENCE points to a screenshot directory and NDV_FIREFOX=1 adds a real Firefox WebP download check. The Linux Compose smoke runner exercises the same milestone on its disposable project. It includes a real no-op UPDATE, 503 despite working media, resync, API shutdown, reload, guest edit and Retry.

Windows, Node 22.22.0, PostgreSQL 17, Chromium and Vite dev. One warm-up and median of three fresh browser contexts per row. The 9-work run uses real content and 27 distinct objects. Synthetic fixtures share one WebP, with groups of 25 works per release. The benchmark injects equivalent static fixture data into the dev module in memory. Full-stack API uses a disposable real Nest instance. Values in milliseconds. First is the first frame sampled after decoding the hero image. Validation includes manifest checks and API parsing. Warm is a reload in the same context. Recovery measures Retry until the banner disappears with cached or bundled data respectively.

| Works | Mode | Mount | First | GET | Validation | Catalog | Volumes | Router | Warm | 503 | Fallback |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 9 | static | 146.1 | 189.8 | 0 | 0.7 | 0.2 | 0.1 | 2.4 | 114.8 | — | — |
| 9 | api | 180.1 | 216.8 | 15.9 | 0.9 | 0.1 | 0.2 | 2.4 | 130.1 | 74.7 | 111.3 |
| 20 | static | 142.8 | 191.1 | 0 | 0.8 | 0.2 | 0.1 | 2.6 | 114 | — | — |
| 20 | api | 168.3 | 198.7 | 7 | 1.9 | 0.2 | 0.1 | 2.6 | 114.5 | 55.4 | 60.1 |
| 200 | static | 148 | 196.5 | 0 | 1.8 | 0.3 | 1.3 | 2.4 | 115.4 | — | — |
| 200 | api | 164.2 | 193.7 | 6.8 | 4.2 | 0.3 | 0.6 | 2.2 | 118.2 | 60.2 | 116.7 |
| 1000 | static | 164.3 | 205.4 | 0 | 5.5 | 0.8 | 6.7 | 2.5 | 131.7 | — | — |
| 1000 | api | 190.2 | 215.6 | 8.3 | 12.4 | 0.7 | 7.2 | 2.2 | 147.5 | 59.1 | 126.4 |

Resource Timing counts completed resources and navigation through first display. Dev JS includes Vite modules and sourcemaps. Heap is Chromium's approximate used JS heap. No automatic Download fetches. The static production build contains 453,303 bytes across 18 JavaScript files in app/dist/assets, including lazy pages, Audit and Design System.

| Works | Mode | HTTP | Catalog GETs | Transfer B | Decoded JS B | Heap MiB |
|---:|---|---:|---:|---:|---:|---:|
| 9 | static | 79 | 0 | 6048676 | 5239623 | 17.36 |
| 9 | api | 82 | 1 | 6086335 | 5266974 | 18.41 |
| 20 | static | 69 | 0 | 5493369 | 5241382 | 17.36 |
| 20 | api | 78 | 1 | 5561560 | 5266974 | 18.41 |
| 200 | static | 69 | 0 | 5905058 | 5653071 | 18.41 |
| 200 | api | 78 | 1 | 5716305 | 5266962 | 18.41 |
| 1000 | static | 69 | 0 | 7741578 | 7489591 | 20.69 |
| 1000 | api | 78 | 1 | 6406929 | 5266962 | 23.37 |

The synthetic measurements isolate manifest growth. Distinct asset verification, device speed and network latency still require separate capacity tests.
