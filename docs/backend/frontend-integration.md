# Vue and the local catalog · NDV-031

Static is the default. Only the Vite development gallery opts into API mode with VITE_CATALOG_MODE=api. NDV_DEV_API selects the proxy target independently. Production builds, Pages, Audit, the Design System and frozen screenshots remain static. No guest records are sent by the catalog client. [Account sync](account-sync.md) requires separate opt-in and explicit confirmation to import.

## Lifecycle

```mermaid
flowchart TD
  Boot[main.ts] --> Mode{Dev and explicitly api?}
  Mode -->|No| Bundle[Bundled live manifest]
  Mode -->|Yes| Cache[Read and validate IndexedDB candidate]
  Cache --> API[Same-origin GET /api/v1/catalog]
  API -->|200| Validate[Validate envelope and public fields]
  API -->|304 with usable candidate| Ready[Verified snapshot]
  API -->|Failure| Probe{Verified cache and usable thumbnails?}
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
  Update -->|Failure| Probe
```

The app creates the Vue shell once. Slow API startup renders only a loading status. snapshot.ts owns the lazy static provider and a shallow publication reference. apiCatalog.ts uses generated getCatalog types plus strict runtime field checks and validateManifest in API URL mode through buildCatalog. Identity, dates, roles, dimensions, links, ordered membership, covers and featured placements are checked before consumers run. An invalid response cannot partially replace the catalog. See [wire contract](catalog-api.md). All requests are relative. Details come from the same manifest without per-work fetches.

Router validation consults the current snapshot. During degradation unknown collection paths and preview queries stay in place until recovery or navigation. On publication or exit from degraded mode the app checks the **current** URL, including after a 304 with no epoch change. It replaces a missing collection with /collections and removes an unresolved art query while retaining other filters. A valid link needs no navigation. The live region announces recovery after routing and Vue rendering. Router and Pinia are initialized once. A changed snapshot can reset page-local selection drafts. Preview settings survive unchanged versioned media URLs. Changed assets remount the preview and cancel stale exports.

## Cache, failure and recovery

- IndexedDB ndv.public / snapshots holds one entry per origin and proxy fingerprint. Version 1 stores the full v1 JSON body, revision string, ETag, checked time, source and checksum. This keeps large objects out of synchronous library storage. The checksum detects accidental corruption. It does not authenticate a hostile local writer.
- A read-only transaction captures a baseline for each refresh. Verify format, source, scalar fields, timestamp, strong ETag, SHA-256 of ETag + newline + body, JSON, schema, complete manifest relationships and matching revision before using it. An identical copy of the already verified in-memory record can be reused. Structured values in scalar fields are treated as absent because IndexedDB clones them on read.
- Fetch with no-store. Only a verified candidate supplies If-None-Match. An unusable 304 allows one unconditional retry. Reject a reused validator with different bytes. A new validator can replace the same revision. For a lower revision, including a database replacement on the same origin, require another unconditional 200 with identical validator and body, both fully validated. This is a local single-server consistency check. Two stale replicas could agree. No backend identifier or protocol change is required.
- A short read/write transaction compares the baseline fields, including body and checksum, before replacing the one source key. The comparison protects both a newer publication and a confirmed rollback from in-flight writes in another tab. A changed, valid competing representation takes precedence in degraded mode until revalidation. A corrupt revision cannot veto repair by numeric order. All hashing and network work occurs outside transactions. Superseded jobs abort and cannot publish. Persistence is best effort under quota, blocked storage or write errors.
- Foreground cache operations have an 800 ms budget. If the first read times out, a verified network response can still seed an absent key via a background IndexedDB add with a 6 s deadline. The next refresh or disposal cancels that attempt. Existing records are never overwritten without a baseline. Catalog requests share a 5 s deadline. Focus, online and Retry revalidate without polling. A dormant tab can retain an earlier view until the next refresh. Static mode never reads the API cache.
- On API failure, sample the first, middle and last thumbnail in parallel with a shared 1.8 s deadline. Require two successes out of three (at least half for smaller sets). GET with cache reload bypasses stale immutable hits and tests the actual response body. Successful probes require a nonempty WebP response. No HEAD, Preview or Download probes. The sample is a heuristic and does not decode all images. Three distinct outstanding thumbnail errors from attached elements in the active publication also switch the entire gallery to bundled data. Repeated errors from the same URL count once, successful loads remove that URL. Preview failures stay local to the image. A fallback caused by media requires a successful API refresh and a usable sample before returning. There is no automatic retry loop.
- The cache contains JSON only. A single missing card has its own Retry. WebP and JPG failures do not add downloads. No service worker, offline original archive or cold startup guarantee without Vite. A no-op database write can revoke publication despite passing media verification. Resync before Retry.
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

## Recovery benchmark and review evidence

On e66d6fa the four new Chromium checks failed before implementation. The damaged record retained 999, only the first thumbnail worked without a fallback, revision 2 survived a valid 1, and /collections/not-here survived Retry. The extended PostgreSQL milestone also caught immutable browser hits after shutdown. The updated runner switches between two disposable databases on the same port and checks repair, partial outage and a real 304.

Run `node --import tsx scripts/recovery-benchmark.mjs` from server with app dependencies and Chromium installed. For comparison use the same runner in a separate checkout of e66d6fa. These are individual Windows Chromium observations in ms through hero decode, before → after. Each size starts in a new browser context. The first size includes Vite startup work. Mock responses reuse one WebP, with a fresh valid cache prepared after the corruption experiment. Retry starts on bundled data after an outage. Baseline rollback ended degraded, so its timing is for a failed recovery.

| Works | Cold | Warm | Corrupt | 503 | Media down | Retry | Rollback |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 9 | 596.8 → 569.8 | 86.7 → 85.2 | 60.3 → 57.3 | 59.8 → 62.7 | 59 → 64.2 | 61.5 → 53.4 | 66.8 → 62.6 |
| 20 | 158.1 → 149.3 | 85.3 → 86.5 | 57 → 59.9 | 67 → 59.4 | 64.4 → 65.3 | 59.3 → 60 | 61 → 59.4 |
| 200 | 153.1 → 151.8 | 83.3 → 93.4 | 58.9 → 66.6 | 62.4 → 76.6 | 68.1 → 70.3 | 55.6 → 60.8 | 73.5 → 77.9 |
| 1000 | 168 → 176.4 | 97.1 → 109.8 | 80.1 → 92.7 | 76.8 → 94.2 | 88.9 → 80.9 | 127.5 → 125.7 | 109 → 98 |

[Raw observations](recovery-benchmark.csv) include Resource Timing transfer bytes excluding navigation, approximate heap in MiB, manifest and envelope checks, and IndexedDB open-through-transaction durations. Resources are sampled 150 ms after decode. The original asynchronous writes overlapped rendering. These observations are sensitive to scheduling and garbage collection. At 1,000 works rollback transferred 1,744,512 bytes with confirmation. Ordinary startup still used one catalog request. Probes stayed at three GETs for 503, outage and Retry from media fallback at all sizes, with zero HEADs. No per-work API request is needed. The earlier real-stack median table above uses a different protocol.
