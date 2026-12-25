# Revisioned local catalog · NDV-030

The gallery and GitHub Pages still use the bundled manifest. This is a read-only local API. A verified publication is required even for a conditional request or a detail lookup.

## Publication and reads

```mermaid
flowchart TD
  Import[catalog:import] --> DB[(Current rows + import receipt)]
  DB --> Plan[media:sync --apply]
  Plan --> Check[Verify WebP objects and storage identity]
  Check --> Fence[Lock writers and repeat fingerprint]
  Fence -->|one commit| P[(published_media + media_binding + catalog_publication)]
  DB -->|subsequent writes revoke snapshot| P
  HTTP[CatalogController] --> S[CatalogService]
  S -->|1. current generation + optional DTO| R[CatalogRepository]
  R --> P
  S -->|2. verify UUID and unique bytes| M[MediaAvailability / Reader]
  S -->|3. confirm same generation| R
  S -->|4. lookup then ETag| HTTP
```

Migration 0006 adds a singleton JSONB projection because current rows can change without advancing a revision. The existing receipt alone cannot reconstruct a historical manifest. Only the trusted owner CLI creates this row. It uses the database plan with the shared mediaUrl builder, the frontend semantic validator in API mode and a strict Zod allowlist. It rechecks the receipt, full 14-table fingerprint, latest versions, exact publication and storage identity under the existing writer fence. Matching media may be reused. A failed commit rolls back both binding and projection. No CLI, source tree, WebP decoder or filesystem path handling lives in CatalogModule.

Updates to the projection are forbidden. Statement triggers delete it transactionally on INSERT, UPDATE, DELETE or TRUNCATE of the 14 source relations, catalog_imports, media_binding or published_media. This intentionally includes zero-row writes. An unchanged import and repeat verified apply preserve the generation. A fresh publication gets a random generation even for the same revision. Runtime receives only SELECT on the new table and cannot read receipts. As with the migration journal, the model trusts the owner to keep triggers enabled and never forge projection rows. Add new dependencies to both the writer fence and invalidation list.

Each successful batch uses two autocommit MVCC reads against the active revision and matching storage binding. The first loads JSON only on a generation miss. One in-process generation holds validated DTOs, slug maps, compact JSON and lazy representations for existing details only. Waiting requests share verification if they arrived before its first read. Later arrivals wait for another batch. Verification checks the marker before and after reading each distinct digest set, four objects at a time, checking size and SHA-256 even on a cache hit. The final read rejects generation changes during I/O. There is no TTL, transaction across filesystem I/O or SQL per work. An outage clears cached readiness and the next request can recover. As with media GET, post-check disk changes or changes after the last read cannot be ruled out. Use immutable objects, a dedicated read-only API mount and the supported writer.

## HTTP v1

GET only, without query parameters or body. Slugs use lowercase ASCII letters and digits separated by single hyphens. The independent schemaVersion is 1. Manifest version is 1. Revision is a positive decimal bigint string, opaque to the client. A breaking wire change requires a new contract version. Dates are editorial YYYY-MM-DD values. Work IDs are safe nonnegative integers including zero. Release IDs preserve case and differ from both slug and edition number. Array order is editorial. No sorting, search, recommendations or defaults are applied. Optional characterId is omitted when absent. Only published records and the three declared WebP roles are projected. The URL digest is public, storage metadata is private.

- GET /api/v1/catalog returns the complete manifest. This excerpt from the initial fixture shortens both arrays and Home placements.
```json
{
  "schemaVersion": 1,
  "revision": "1",
  "catalog": {
    "version": 1,
    "works": [
      {
        "id": 10001,
        "slug": "holly-archer"
      }
    ],
    "releases": [
      {
        "id": "Celestial",
        "slug": "celestial"
      }
    ],
    "home": {
      "latestCount": 4,
      "collections": [
        "Gothic",
        "Nature"
      ],
      "featured": [
        {
          "work": 0,
          "release": "Celestial"
        }
      ]
    }
  }
}
```
- GET /api/v1/works/holly-archer returns the corresponding full work.
```json
{
  "schemaVersion": 1,
  "revision": "1",
  "work": {
    "slug": "holly-archer",
    "title": "Holly Archer",
    "theme": "Myth",
    "publishedAt": "2026-12-24",
    "id": 10001,
    "alt": "Auburn-haired elven archer wearing holly",
    "tags": [
      "winter",
      "holly",
      "archer"
    ],
    "tint": "#522432",
    "portrait": "62% 30%",
    "landscape": "62% 24%",
    "palette": [
      "Green",
      "Red",
      "Gold"
    ],
    "light": "Soft",
    "hair": "Auburn",
    "variants": {
      "thumb": {
        "url": "/media/v1/10001-thumb-1-b9e10308266379295fe691ba1d757c34a8d92f1ac5814254f0cebae17ecd344e.webp",
        "version": 1,
        "format": "webp",
        "width": 254,
        "height": 384,
        "bytes": 22624
      },
      "preview": {
        "url": "/media/v1/10001-preview-1-ff31516295b6106cede0c89999c4a98a2e503277cd360fd7170cbf014d2ff4a1.webp",
        "version": 1,
        "format": "webp",
        "width": 1059,
        "height": 1600,
        "bytes": 227994
      },
      "download": {
        "url": "/media/v1/10001-download-1-075b28346f1576235f49c9b6237893fde48e8fbe1a5d8891a5b5cd922f006e6e.webp",
        "version": 1,
        "format": "webp",
        "width": 1440,
        "height": 2176,
        "bytes": 558154
      }
    }
  }
}
```
- GET /api/v1/releases/celestial returns the release with ordered work IDs.
```json
{
  "schemaVersion": 1,
  "revision": "1",
  "release": {
    "slug": "celestial",
    "title": "Celestial",
    "theme": "Celestial",
    "publishedAt": "2026-12-23",
    "id": "Celestial",
    "number": 1,
    "description": "Moonlight catches on silver filigree. Across the sky, a second crown burns with the last gold of sunset.",
    "swatches": [
      "#262039",
      "#735486",
      "#c6b7dd",
      "#f8bd63"
    ],
    "cover": 0,
    "members": [
      0,
      4
    ]
  }
}
```

200 and bodyless 304 use `Cache-Control: public, no-cache, must-revalidate`. The strong ETag hashes v1, resource kind and exact JSON including revision. If-None-Match accepts weak comparison, lists and wildcard. A different resource or revision requires its own validator. Errors use no-store, X-Request-Id and the [standard error envelope](adr-001-api.md). Check input first (400), then readiness (503), then lookup (404), then conditional GET. Unexpected unhandled errors return 500. See [OpenAPI](../../server/openapi.json) and regenerate via `npm --prefix server run contract:generate`.

## Start and recover

Back up the matching PostgreSQL database and media root before upgrading. Stop old binaries and writers. Keep migrations 0000–0005 intact. On the existing native workstation use Node 22.22.0, PostgreSQL 17 and a fresh PowerShell in the repository root without PG overrides. The untracked helper starts the loopback cluster and migrates ndv. For a different machine see [native setup](database.md) and [owner CLI configuration](media-storage.md).

```powershell
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
node .local/pg27/local.cjs db
# Only for initial import or a reviewed change
npm --prefix server run catalog:import -- --dry-run
npm --prefix server run catalog:import -- --apply
# Only for a new empty volume
npm --prefix server run media:init
# Required also after upgrading an existing NDV-029 publication
$plan = npm --silent --prefix server run media:sync -- --dry-run --json | ConvertFrom-Json
# Inspect $plan and proceed only if canApply
npm --prefix server run media:sync -- --apply --expect=$($plan.token)
npm --prefix server run media:verify
node .local/pg27/local.cjs
# In another terminal
$env:NDV_DEV_API = 'http://127.0.0.1:3000'
npm --prefix app run dev -- --host 127.0.0.1
```

Docker alternative from the root with a dedicated named volume and [local .env](README.md). Omit the import and initialization steps on an already imported and initialized stack.

```sh
# Only if .env does not exist
node scripts/init-local.mjs
docker compose up --build --wait --wait-timeout 180
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run catalog:import -- --apply
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:init
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --dry-run
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:sync -- --apply
docker compose -f compose.yaml -f compose.media.yaml run --rm --no-deps migrate npm run media:verify
```

Check [catalog](http://127.0.0.1:5173/api/v1/catalog), [work](http://127.0.0.1:5173/api/v1/works/holly-archer) and [release](http://127.0.0.1:5173/api/v1/releases/winter-watch). Native API also listens on port 3000. Use the same origin for media and Canvas.

An empty database, pending import, interrupted new sync, revoked projection or restart between revisions yields 503. Old bound image links may still work. Never reconstruct old public data from current rows. Restore the matching volume and marker or database connectivity and retry. For a pre-binding volume follow the verified adoption procedure in [media storage](media-storage.md). Never regenerate an identity to bypass a mismatch. Restore any drift from a trusted backup, then rerun verified apply. A media-only verify or health probe does not create the projection. To roll back, disable the proxy and use the static gallery. For older binaries restore the paired pre-upgrade backups offline.

## Measurements

From server with the [disposable ndv_test environment](database.md) and both dependency trees installed run `npm run migrate`, `npm run check`, `npm run media:browser` and `npm run catalog:api:benchmark`. Browser verification requires app Playwright Chromium. The benchmark creates temporary databases and roots. Windows loopback, Node 22.22.0, PG 17. Sizes are bytes with offline Node default compression, not transfer encoding. Each timing pair is p50/p95 in ms. CPU stages use 20 warmed repetitions on a decoded row. Projection includes validation and indexes. Synthetic catalogs reuse a single 22,624-byte object across all roles and group 25 works per release. This exaggerates compression and understates media cost.

| Works | Unique | JSON | gzip | Brotli | DTO | stringify | ETag |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 9 | 27 | 9408 | 2974 | 2492 | 0.132/0.282 | 0.017/0.021 | 0.006/0.007 |
| 20 | 1 | 17275 | 1036 | 761 | 0.176/0.213 | 0.029/0.031 | 0.008/0.009 |
| 200 | 1 | 172032 | 5031 | 2746 | 0.874/1.479 | 0.308/0.426 | 0.088/0.145 |
| 1000 | 1 | 862656 | 22267 | 10166 | 5.917/7.277 | 1.783/2.401 | 0.495/0.663 |

One warm-up wave per scenario, then 20 waves at concurrency 1 or 10 waves at 10 and 25. Cold resets the application snapshot before each wave, keeping OS pages and connections warm. Details are warm. SQL counts are per wave, two per verification batch. PG is per statement including pool, transport and decoding, an upper bound on ACCESS SHARE lock duration. No explicit read locks. Media is per batch. TTFB measures HTTP response headers and total includes draining the body per request. RSS in MiB samples the entire process after each wave including fixture, client and previous allocations.

| Works | GET | Parallel | SQL | PG / lock bound | Media | TTFB | Total | RSS |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 9 | cold | 1 | 2/2 | 0.686/0.913 | 7.633/13.577 | 10.558/16.979 | 10.658/17.087 | 255.086/265.121 |
| 9 | cold | 10 | 2/2 | 0.741/1.038 | 7.446/12.519 | 12.834/19.283 | 12.874/19.33 | 255.328/262.598 |
| 9 | cold | 25 | 2/2 | 0.777/0.946 | 7.471/8.8 | 16.695/18.997 | 16.73/19.024 | 253.563/260.211 |
| 9 | warm | 1 | 2/2 | 0.505/0.77 | 7.186/8.796 | 8.792/10.627 | 8.833/10.681 | 260.387/272.945 |
| 9 | warm | 10 | 2/2 | 0.455/0.62 | 7.091/9.373 | 10.44/12.505 | 10.47/12.518 | 257.402/270.352 |
| 9 | warm | 25 | 2/2 | 0.63/0.741 | 7.238/7.543 | 14.758/16.99 | 14.771/17.019 | 256.613/265.461 |
| 9 | 304 | 1 | 2/2 | 0.436/0.638 | 6.854/7.357 | 8.245/8.917 | 8.273/8.942 | 269.43/275.953 |
| 9 | 304 | 10 | 2/2 | 0.43/0.524 | 6.702/8.568 | 9.607/11.53 | 9.623/11.544 | 261.602/271.141 |
| 9 | 304 | 25 | 2/2 | 0.459/0.654 | 6.684/8.216 | 12.448/15.21 | 12.456/15.222 | 270.875/271.902 |
| 9 | work | 1 | 2/2 | 0.395/0.566 | 6.58/7.188 | 7.79/8.478 | 7.822/8.507 | 277.645/282.195 |
| 9 | work | 10 | 2/2 | 0.41/0.752 | 6.583/7.219 | 9.419/10.235 | 9.43/10.255 | 282.266/282.27 |
| 9 | work | 25 | 2/2 | 0.451/0.831 | 6.637/7.954 | 11.923/14.68 | 11.938/14.698 | 282.305/282.387 |
| 9 | release | 1 | 2/2 | 0.391/0.59 | 6.808/9.96 | 7.995/11.509 | 8.022/11.545 | 277.969/282.789 |
| 9 | release | 10 | 2/2 | 0.418/0.602 | 6.603/7.44 | 9.381/10.14 | 9.395/10.155 | 282.469/283.578 |
| 9 | release | 25 | 2/2 | 0.445/0.579 | 6.526/7.795 | 11.565/12.56 | 11.577/12.568 | 282.551/282.586 |
| 20 | cold | 1 | 2/2 | 0.485/0.659 | 1.431/2.078 | 3.262/4.415 | 3.29/4.471 | 284.215/284.305 |
| 20 | cold | 10 | 2/2 | 0.468/0.789 | 1.255/1.792 | 4.349/5.26 | 4.364/5.275 | 284.34/284.34 |
| 20 | cold | 25 | 2/2 | 0.519/0.774 | 1.351/1.665 | 6.987/9.424 | 7.012/9.438 | 284.34/284.34 |
| 20 | warm | 1 | 2/2 | 0.277/0.4 | 1.164/1.641 | 2.077/3.076 | 2.109/3.116 | 266.543/267.102 |
| 20 | warm | 10 | 2/2 | 0.292/0.354 | 1.186/1.706 | 3.351/4.726 | 3.366/4.786 | 267.141/267.293 |
| 20 | warm | 25 | 2/2 | 0.347/0.513 | 1.263/1.596 | 6.222/7.934 | 6.238/7.95 | 268.738/271.441 |
| 20 | 304 | 1 | 2/2 | 0.268/0.383 | 1.18/1.456 | 2.044/2.438 | 2.061/2.452 | 271.445/271.445 |
| 20 | 304 | 10 | 2/2 | 0.288/0.437 | 1.105/1.437 | 3.323/3.911 | 3.33/3.917 | 273.129/273.266 |
| 20 | 304 | 25 | 2/2 | 0.339/0.559 | 1.302/2.084 | 5.542/9.185 | 5.55/9.2 | 275.043/275.246 |
| 20 | work | 1 | 2/2 | 0.277/0.356 | 1.21/1.733 | 2.075/2.771 | 2.095/2.787 | 277.309/277.313 |
| 20 | work | 10 | 2/2 | 0.292/0.4 | 1.269/2.274 | 3.484/4.401 | 3.493/4.408 | 277.375/279.328 |
| 20 | work | 25 | 2/2 | 0.343/0.427 | 1.204/1.731 | 5.552/6.789 | 5.561/6.798 | 279.57/281.223 |
| 20 | release | 1 | 2/2 | 0.264/0.38 | 1.115/1.517 | 1.903/2.498 | 1.922/2.514 | 281.223/281.223 |
| 20 | release | 10 | 2/2 | 0.276/0.522 | 1.122/1.507 | 3.237/4.048 | 3.249/4.055 | 283.301/283.43 |
| 20 | release | 25 | 2/2 | 0.305/0.448 | 1.227/1.715 | 4.901/6.132 | 4.907/6.14 | 285.242/285.242 |
| 200 | cold | 1 | 2/2 | 0.581/1.934 | 1.439/2.627 | 5.761/6.992 | 5.826/7.058 | 301.184/302.543 |
| 200 | cold | 10 | 2/2 | 0.622/2.069 | 1.418/2.984 | 8.017/10.127 | 8.069/10.174 | 307.082/312.672 |
| 200 | cold | 25 | 2/2 | 0.605/2.478 | 1.503/5.297 | 14.025/17.458 | 14.135/17.552 | 315.805/329.301 |
| 200 | warm | 1 | 2/2 | 0.268/0.39 | 1.153/1.612 | 2.188/2.668 | 2.272/2.761 | 321.16/325.902 |
| 200 | warm | 10 | 2/2 | 0.323/0.397 | 1.149/1.698 | 4.857/7.441 | 4.931/7.482 | 318.746/336.594 |
| 200 | warm | 25 | 2/2 | 0.417/0.764 | 1.285/3.829 | 9.42/16.375 | 9.475/16.421 | 319.18/328.07 |
| 200 | 304 | 1 | 2/2 | 0.266/0.368 | 1.112/1.408 | 1.955/2.609 | 1.965/2.635 | 314.285/314.355 |
| 200 | 304 | 10 | 2/2 | 0.272/0.371 | 1.221/1.675 | 3.115/3.519 | 3.121/3.524 | 314.469/314.477 |
| 200 | 304 | 25 | 2/2 | 0.489/0.641 | 1.775/2.64 | 6.919/8.285 | 6.927/8.293 | 314.477/314.477 |
| 200 | work | 1 | 2/2 | 0.334/0.455 | 1.341/1.805 | 2.42/3.141 | 2.445/3.162 | 314.484/314.559 |
| 200 | work | 10 | 2/2 | 0.333/0.391 | 1.332/1.987 | 3.851/4.147 | 3.862/4.158 | 314.586/314.586 |
| 200 | work | 25 | 2/2 | 0.53/0.776 | 1.562/2.028 | 6.978/8.955 | 6.988/8.969 | 314.586/314.609 |
| 200 | release | 1 | 2/2 | 0.313/0.414 | 1.382/1.769 | 2.352/2.794 | 2.37/2.82 | 314.609/314.609 |
| 200 | release | 10 | 2/2 | 0.351/0.584 | 1.495/2.097 | 4.162/5.294 | 4.177/5.309 | 314.609/314.609 |
| 200 | release | 25 | 2/2 | 0.485/1.071 | 1.43/2.142 | 7.017/7.98 | 7.032/7.991 | 314.609/314.617 |
| 1000 | cold | 1 | 2/2 | 0.758/7.837 | 2.477/2.949 | 19.343/21.791 | 19.707/22.099 | 268.738/285.016 |
| 1000 | cold | 10 | 2/2 | 0.677/7.935 | 2.881/3.158 | 27.041/28.788 | 27.48/29.161 | 306.414/316.031 |
| 1000 | cold | 25 | 2/2 | 0.637/21.794 | 2.353/2.851 | 43.063/70.254 | 44.29/70.79 | 329.434/399.926 |
| 1000 | warm | 1 | 2/2 | 0.278/0.438 | 1.315/1.721 | 2.739/3.119 | 3.338/3.99 | 333.313/351.891 |
| 1000 | warm | 10 | 2/2 | 0.447/0.701 | 1.471/1.92 | 11.927/15.62 | 12.606/16.909 | 345.512/358.246 |
| 1000 | warm | 25 | 2/2 | 0.535/0.737 | 1.489/10.441 | 29.86/41.011 | 30.918/42.12 | 346.703/407.828 |
| 1000 | 304 | 1 | 2/2 | 0.257/0.377 | 1.056/1.406 | 1.906/2.364 | 1.916/2.373 | 299.816/299.977 |
| 1000 | 304 | 10 | 2/2 | 0.262/0.353 | 1.206/1.535 | 3.037/3.337 | 3.043/3.342 | 300.215/300.383 |
| 1000 | 304 | 25 | 2/2 | 0.35/0.631 | 1.347/1.738 | 5.363/7.539 | 5.378/7.551 | 300.922/300.922 |
| 1000 | work | 1 | 2/2 | 0.292/0.399 | 1.393/1.736 | 2.292/2.719 | 2.308/2.741 | 300.922/300.922 |
| 1000 | work | 10 | 2/2 | 0.302/0.415 | 1.248/1.667 | 3.565/4.225 | 3.573/4.237 | 300.922/300.922 |
| 1000 | work | 25 | 2/2 | 0.319/0.451 | 1.497/1.804 | 5.061/6.999 | 5.068/7.006 | 300.922/300.922 |
| 1000 | release | 1 | 2/2 | 0.251/0.329 | 1.092/1.436 | 1.85/2.276 | 1.865/2.294 | 300.922/300.922 |
| 1000 | release | 10 | 2/2 | 0.264/0.364 | 1.157/1.548 | 2.962/3.626 | 2.969/3.633 | 299.547/299.547 |
| 1000 | release | 25 | 2/2 | 0.313/0.39 | 1.363/2.241 | 5.151/6.228 | 5.16/6.237 | 299.555/299.563 |

## Next steps

See [Vue integration](frontend-integration.md) for the opt-in provider boundary implemented in #43. Validate schema and revision before passing catalog to buildCatalog(data, 'api') and buildVolumes. Preserve static defaults, hash routes, saved IDs including unavailable works and the current client ordering rules. Never combine details across revisions. Refetch the full snapshot on mismatch, reuse a 304 only with a matching local body and show retry on 503. Avoid clearing library data on failures.

Keep the pilot snapshot. Profile a budget VPS with representative distinct files before scaling. At 1,000 works even this compact JSON approaches 0.9 MB. Consider pagination or partial Home/detail loading above 1 MB raw or 250 KB compressed on mobile, server search and filters when client interactions exceed 50 ms or the full corpus is no longer loaded. If warm p95 exceeds 100 ms, measure unique media I/O first. Even a 304 reads 3,444,692 bytes today. More DTO caching cannot remove that cost. Consider verified immutable storage with reliable change notification before reducing verification frequency. Recheck all budgets on actual devices and disks.
