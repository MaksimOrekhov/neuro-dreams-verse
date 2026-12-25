# NDV-035 · Local publication rehearsal

[Issue 47](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/47) · [Studio v1](../studio.md)

## Boundary and authority

Only the synthetic producer in `server/scripts/publication` opts into the Nest PublishingModule. Normal startup has no author routes or enable flag. Production mode refuses the module. Public OpenAPI, generated clients, migrations, Pages and Studio Git publication stay unchanged.

The harness starts from a dedicated local ndv_test cluster. It creates a random fixture database and runtime role, temporary media root and separate producer workspace. After migration, seed and media sync it installs [sandbox.sql](../../server/scripts/publication/sandbox.sql) once. Only the fixture adapter uses the privileged pool. Drizzle checks current database, active publication and media binding against the captured storage UUID. LocalStorage checks the disk marker. The database name, loopback and explicit synthetic-only switch are additional guards.

A single local author capability (32 random bytes in hex) lives in harness memory. The producer sends it in Authorization as Bearer on every action, including reads and retries. Nest checks length and compares in constant time. Never paste the credential or preview URL into logs. Viewer Identity sessions, review IDs and draft IDs grant no authority. Quit to revoke, restart the demo to rotate into a fresh environment. Restarting just Nest inside a test retains the same capability, database and objects. This trusts the local operator and host.

```mermaid
erDiagram
  MEDIA_BINDING ||--o{ REHEARSAL : "storage scope"
  REHEARSAL {
    uuid id PK
    uuid storage_id
    jsonb candidate
    text review
    jsonb summary
    text_array staged
    text inspected
    text approval
    timestamptz expires
    boolean cancelled
    jsonb result
    jsonb withdrawal
  }
  REHEARSAL }o--|| CATALOG_REVISIONS : "base in candidate"
  CATALOG_REVISIONS ||--|| CATALOG_IMPORTS : "source and fingerprint"
  CATALOG_REVISIONS ||--o| CATALOG_PUBLICATION : "current visible snapshot"
  CATALOG_PUBLICATION ||--o{ PUBLISHED_MEDIA : "visible roles"
  ASSET_VERSIONS ||--o| PUBLISHED_MEDIA : "selected version"
  MEDIA_FILES ||--o{ ASSET_VERSIONS : "immutable object"
```

Edges show logical references. Draft references and receipts are JSON values. Existing catalog identities and allocator remain authoritative. Library tables never participate in publication writes.

## Private HTTP contract

The harness calls `/api/v1/author/publications` on its local API port. Use JSON except for stage. Responses are JSON with no-store on successful author actions. The producer projects only public release metadata and sanitized variants from the Studio fixture.

```ts
type Candidate = {
  version: 1
  operationId: string // lower-case UUID
  base: string // active decimal revision
  sourceDigest: string // active catalog import digest
  entry: { release: Release; works: Work[] } // Studio public entry
  assets: { url: string; bytes: number; sha256: string }[]
}
```

Use the [producer](../../server/scripts/publication/producer.mjs) for an executable example. One new edition, next number, 1–32 new works above the allocator high-water mark, ordered members and cover. Studio derives ID from slug, the catalog also accepts opaque release IDs. Assets follow work order and thumb, preview, download order. Match public relative URL, size, version 1 and lowercase hex SHA-256. Editorial, catalog, identity ledger and media checks reject unknown metadata, unsafe paths, collisions and duplicate active downloads. Keep secrets, masters, workflow data and prompts outside this boundary. Free public prose still requires human review.

| Method and suffix | Input and result |
| --- | --- |
| POST prepare | Candidate within JSON limit. Returns status with summary of IDs, counts, new bytes, reuse and crop warnings. Catalog conflicts can return a 409 summary. |
| POST :id/stage/:sha | Raw image/webp, at most 8 MiB each. Send each distinct digest once, including reused objects. Resume using staged hashes. |
| GET :id | id, state, summary, staged, result and withdrawal |
| GET :id/inspect | Reverify staged files and record inspection. Review ID and frame data for the private preview. |
| POST :id/approve | Single confirm field with APPROVE-TEST- followed by the review ID |
| POST :id/commit | Same confirmation. Returns the original publication receipt on replay. |
| POST :id/cancel | Empty object. Ends an unpublished draft. |
| POST :id/rollback | Single confirm field with WITHDRAW-TEST- followed by the review ID. Returns a separate withdrawal receipt. |

Use 200 for success, 400 for malformed content, 403 for denied author access, 404 for unknown targets, 409 for conflicting operations or states, 413 for overflow and 503 for infrastructure failure. After an ambiguous response always query status before retrying.

Prepared → Uploading → Staged → Ready → Approved → Published → Withdrawn. Unpublished candidates can become Cancelled, Expired (two hours) or Stale. Committing is transient. A failed transaction leaves the previous durable state. The canonical review hash covers the sandbox-v1 domain and entire candidate, including operation, source, base, ordered metadata and file digests. Object key order is irrelevant. Any edit requires a fresh operation and review. Inspect records server verification. Only the human can attest to actual visual inspection.

```mermaid
sequenceDiagram
  participant A as Local author
  participant P as Publishing
  participant M as Immutable media
  participant D as PostgreSQL
  participant V as Running Vue gallery
  A->>P: Prepare projected entry
  P->>D: Validate assignment and persist draft
  A->>P: Stage distinct WebP bytes
  P->>M: Verify, reuse or install
  A->>P: Inspect
  P->>M: Recheck objects
  P-->>A: Bound review and private local preview via producer
  A->>P: Approve then commit
  P->>D: Build against consistent snapshot
  P->>M: Verify planned objects
  P->>D: Lock, recheck, write visibility and receipt atomically
  V->>P: Existing catalog refresh through same Nest app
  P-->>V: New ETag and visible media references
```

## Consistency and recovery

1. Take shared session advisory lock 25003, exclusive for sweep. Recheck storage. Prepare serializes operation UUID hashes and takes shared 25002 for planning a new assignment. Identical requests resume, changed payloads conflict. Drafts can compete for the same IDs. Only one can advance that base.
2. Stage bounds bytes before decoding, verifies digest, dimensions, metadata-free WebP and full decode using the shared release validator. Maximum edges are 384, 1600 and 8192 respectively. Verify existing objects or install immutable bytes through LocalStorage temporary files. No catalog writer lock is held during upload or decode. Recheck the draft under row lock before recording progress. Cancel can leave unreachable bytes.
3. Authenticate, check operation and confirmation, return any matching receipt before evaluating staleness. Plan against repeatable-read UTC state and check the catalog fingerprint, then verify objects outside the writer transaction. The sandbox excludes parallel media sync apply and its cleanup.
4. Take transaction locks shared 25001, exclusive 25002, catalog tables in [fixed order](../../server/scripts/publication/catalog.mjs), then the draft row. Recheck receipt, state, approval, storage and active snapshot generation. Existing invalidation triggers detect intervening writes. Write catalog changes, revision, import fingerprint, media binding, visible references, publication snapshot and receipt in one transaction. Readers see committed views. The sandbox retries one generation race on read. Vue refreshes through the existing focus path and IndexedDB.
5. On disk failure resume missing uploads. On SQL disconnect or lost acknowledgement read status and replay the same operation. A competing winner requires a new base, allocation and approval. A cancelled draft cannot win a later commit. If commit won first, withdraw explicitly. A historical commit receipt after withdrawal never republishes.

Withdrawal builds a new visible revision from current data, masking that edition and its exclusive works. Physical identities, versions and allocator history remain reserved. Winter Watch, later editions, Featured and independent user changes survive. Publish again with a fresh operation and fresh IDs. Previously downloaded files and browser caches cannot be recalled.

Host-only `sweep({ grace: 86400000 })` defaults to a one-day dry run. Inspect found, candidates, protected, reasons (retained, active, recent) and bytes. A separate `sweep({ grace, confirm: dry.token })` recomputes inventory under exclusive maintenance lock, binds storage, grace and item stamps, then checks references before each removal. All media_files including old versions and shared Audit bytes remain protected, as do live staged hashes. Missing files are tolerated. After partial failure run a fresh dry run. The demo exposes only dry run.

## Windows rehearsal

Use Node 22.22+, PostgreSQL 17 with ICU and a dedicated disposable cluster on loopback with an empty ndv_test and an administrator able to create databases and roles. Never use a working instance. From the repository root in PowerShell, adjust the test port if necessary.

```powershell
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
$env:PGHOST='127.0.0.1'
$env:PGPORT='55432'
$env:PGUSER='ndv_ci'
$env:PGDATABASE='ndv_test'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Disposable test password' -AsSecureString)).Password
$env:NDV_MEDIA_ROOT=[IO.Path]::GetTempPath()
npm --prefix server run publication:demo
```

Alternatively save this standalone Docker Compose file as `compose.rehearsal.yaml` in a temporary directory. Set the same environment first. Run `docker compose -p ndv035test -f compose.rehearsal.yaml up -d --wait` there before the demo and use the same project and file with `down` after quitting. Use an unused port and project.

```yaml
services:
  db:
    image: postgres:17-bookworm
    environment:
      POSTGRES_DB: ndv_test
      POSTGRES_USER: ndv_ci
      POSTGRES_PASSWORD: ${PGPASSWORD:?set a disposable password}
    ports: ["127.0.0.1:55432:5432"]
    tmpfs: ["/var/lib/postgresql/data"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ndv_ci -d ndv_test"]
      interval: 2s
      retries: 30
```

Open http://127.0.0.1:4198/#/collections in a clean browser profile. Choose four, subset, one or ten. Inspect the private ten-minute link locally, including order, cover, clock and crops. Enter defers, review resumes, cancel discards. Type `APPROVE TEST` to publish. Refocus Collections without rebuilding. Try status, retry, rollback, the draft number and `WITHDRAW TEST`. Refocus again. Use sweep for inventory and q for teardown. Clear the shell password afterwards. A forced process kill may leave disposable resources. Discard the isolated cluster and temporary profile after use.

## Private review

The preview builds a separate Vue entry in memory using Moonlight styles, local fonts, icons and logo. The loopback server serves only the bundle and digest-checked assets under the expiring private path. The browser receives the public entry, Studio frames and aggregate file counts. It has no author credential, approval command or publication endpoint.

Use Work order to jump to a work. Clean and Lock share the same source rectangle, gallery drawCrop and ScreenOverlay. Select a ratio to enlarge it, then use Escape or Close to return. Review summary counts warning indicators separately per crop and totals bytes once per distinct SHA-256. A clock warning uses the focal point heuristic. It cannot identify faces. Check the actual overlay before returning to the terminal. The summary describes the inspected snapshot. The server still checks freshness and approval at commit.

Run `npm --prefix server run publication:review` with the app Playwright browsers installed. It exercises eight viewport sizes in Chromium, Firefox and WebKit without PostgreSQL. Optional NDV_EVIDENCE saves local Chromium screenshots. The visual-only sample combines existing public art and copied metadata in memory, including stress cases outside editorial limits. These copies never enter Prepare. The separate publication:browser test checks the actual sandbox approval digest and page ordering. At equal dates, edition details retain member order, Home latest uses ascending ID and Wallpapers newest uses descending ID. Clean captures wait for temporary gallery notifications to expire.

### Preview recovery

The browser tracks one state per work and aspect ratio. Pending frames enter loading when the review mounts. One verified download and decode serves all crops of each source. A frame counts as ready only after its canvas draws successfully. The enlarged view moves that same canvas, and changing the overlay leaves its state intact. A failed redraw invalidates the frame. Editorial warnings remain separate.

The summary announces progress and links to affected works. Retry failed previews starts one batch, fetching only failed sources and reusing decoded images for canvas failures. After 30 seconds the client cancels an outstanding image attempt and ignores late completions. A retry needs a live preview server. If its private link expires, run review again in the demo. This status is local to the page and cannot authorize or prevent a terminal operation. Confirm only after a complete visual check.

## Benchmark and verification

With demo closed and Chromium installed via the app's Playwright, run `npm --prefix server run publication:test` and `npm --prefix server run publication:browser`. Set NDV_REPEAT to 3 for medians. Repeat with NDV_SCALE=1 for larger catalogs. RESULT lines contain trial metrics. Optional NDV_EVIDENCE points to a local screenshot directory.

Windows, Node 22.22, PostgreSQL 17.12, Chromium. Three runs per row, medians in ms except counts, bytes and RSS. Each ordinary run starts with nine works and edition 5. The producer allocates four before selecting the reordered subset. Edition 6 members are 10002–10005, [10005, 10002], 10002 and 10002–10011 respectively.

| size | name | prepare | metadata | stage | decode | dedup | inspect | commit | locked | catalog | visible |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 9 | four | 14.84 | 0.65 | 149.6 | 12.61 | 83.24 | 9.33 | 55.86 | 14.55 | 13.75 | 27.67 |
| 9 | subset | 14.16 | 0.42 | 70.33 | 7.67 | 32.1 | 7.75 | 51.33 | 13.8 | 12.56 | 27.23 |
| 9 | one | 12.86 | 0.35 | 31.14 | 3.69 | 15.53 | 3.88 | 48.47 | 12.68 | 11.39 | 27.28 |
| 9 | ten | 15.65 | 0.55 | 367.37 | 38.95 | 177.61 | 20.39 | 68.6 | 16.2 | 16.79 | 29.21 |
| 1000 | one | 106.06 | 0.85 | 33.45 | 3.3 | 15.34 | 4.61 | 293.08 | 115.68 | 31.44 | 54.37 |
| 10000 | one | 1293.22 | 0.42 | 91.07 | 4.45 | 71.63 | 4.17 | 2041.87 | 780.77 | 251.02 | 552.41 |

| size | name | replay | rollback | withdrawLock | sweep | readIdle | readDuring | libraryIdle | libraryDuring |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 9 | four | 2.55 | 36.44 | 6.59 | 37.03 | 12.1 | 18.35 | 5.27 | 8.91 |
| 9 | subset | 3.01 | 40.02 | 6.57 | 29.04 | 10.92 | 25.26 | 5.2 | 10.5 |
| 9 | one | 1.97 | 34.12 | 6.28 | 26.71 | 10.22 | 18.81 | 4.85 | 7.72 |
| 9 | ten | 2.62 | 45.21 | 6.64 | 40.14 | 11.5 | 20.65 | 5.5 | 10.2 |
| 1000 | one | 2.81 | 241.48 | 95.08 | 6.96 | 7.25 | 15.79 | 5.4 | 7.94 |
| 10000 | one | 2.08 | 1740.05 | 710.56 | 6.57 | 52.93 | 90.08 | 13.11 | 9.57 |

| size | name | queries | temp | bytes | rss |
| --- | --- | --- | --- | --- | --- |
| 9 | four | 277 | 86 | 926 | 828584 |
| 9 | subset | 217 | 86 | 462 | 828584 |
| 9 | one | 187 | 86 | 246 | 828584 |
| 9 | ten | 457 | 90 | 2432 | 828584 |
| 1000 | one | 188 | 86 | 246 | 569404 |
| 10000 | one | 188 | 86 | 246 | 996040 |

Metadata is part of prepare. Decode and dedup (including storage) are part of stage. Locked intervals start after lock acquisition and include transaction completion. Catalog is the subsequent conditional GET, visible measures focus to collection title. Read and library requests run idle and concurrently with commit. Replay is receipt retrieval. Sweep is dry. Queries count instrumented adapter calls including transaction control, excluding producer and browser requests. Temp is the largest staged part in bytes, bytes counts newly installed payloads, rss is cumulative process peak KiB including Vite and the harness.

Tiny synthetic WebPs and repeated scale assets exercise metadata growth. They do not predict unique full-size media throughput. Full snapshot planning and fingerprinting scale with catalog size. At 10k the median commit exceeds two seconds with about 781 ms inside locks. Before considering a $5–15 VPS, profile unique images, disk pressure, concurrent readers, memory and lock tails on target hardware. Investigate incremental snapshots.

## Before NeuroStudio

Keep real publication on the existing reviewed Git path. Integration needs a versioned external contract, scoped revocable author identities and audit, secure transport, trustworthy provenance and human approval, production resource limits, crash recovery across host replacement, backup/restore drills and a retention policy. The fixture has one trusted author, a local preview capability, disposable state and append-only editions. It cannot provide production recovery or general historical snapshots.
