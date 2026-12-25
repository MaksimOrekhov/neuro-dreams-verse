# Transactional viewer library · NDV-033

[Issue #45](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/45) adds local account storage. GitHub Pages and the default gallery use the guest library. See [account sync](account-sync.md) for the opt-in local client. Recent views, downloads, device preferences and Preview settings never enter this contract.

## Architecture and invariants

The [Nest controller](../../server/src/library/library.module.ts) uses the [identity](identity.md) transport and strict Zod command union. The [service](../../server/src/library/service.ts) coordinates one Drizzle transaction. The [domain](../../server/src/library/domain.ts) plans changes and inverses without HTTP or SQL. The [repository](../../server/src/library/store.ts) scopes every query to the locked owner. All item lists use set-based SQL with bounded JSON input.

```mermaid
erDiagram
  users ||--o| libraries : revision
  users ||--o{ saved_works : saves
  users ||--o{ release_bookmarks : bookmarks
  users ||--o{ library_folders : organizes
  users ||--o{ library_versions : tracks
  users ||--o{ library_receipts : commands
  catalog_identities ||--o{ saved_works : work
  catalog_identities ||--o{ release_bookmarks : release
  saved_works ||--o{ folder_members : requires
  library_folders ||--o{ folder_members : contains
  library_receipts o|--o| library_receipts : undoes
```

- Owner UUID participates in every private key. Both membership foreign keys include it. A member must already be saved by that owner. The same work can belong to many folders. Unfiling or deleting a folder preserves favorites. Unsaving cascades through every membership. Empty folders are valid.
- Unique ranks order Saved, release bookmarks, folders and each member list independently. A rank is the change revision × 10,000 plus append ordinal in a numeric(23,0) column. The 1,000-item limit leaves space between revisions. Restoring an old rank preserves the order of surviving and later appends. Guest display filters can still project Saved order.
- Stable work IDs include 0 (Moonveil) and 10001 (Holly Archer). Generated typed references point to permanent catalog identities. A new reference needs a known catalog row. A previously saved ID survives loss of publication, media replacement or retirement. GET always returns these IDs. Join with the current public projection to show availability. Unknown IDs are rejected. The catalog protects slug changes by rejecting an in-place mutation. A republished title or image version never replaces the library key.
- Bookmarks use release IDs, independent of work membership and theme. Myth and winter-watch (Winter Watch №5) can coexist even with shared works.
- Names use JS trim and lowercase. The 32 UTF-16 code unit input limit matches the guest form. The database checks trimmed text using ECMAScript whitespace, counts supplementary characters twice and uses a unique expression with PostgreSQL 17 ICU root lowercase. Tests include Cyrillic, dotted I, final sigma, emoji, BOM and nonbreaking spaces. No Unicode normalization or accent folding. Use UTF-8 with und-x-icu and review collation changes on upgrades. Saved, All saved, Recent and Downloads are reserved case-insensitively on the server. Guest storage historically reserves scope IDs only. Resolve label collisions explicitly before a future import.

## Identifier limits

The [catalog and library schemas](../../server/src/catalog/identifiers.ts) use the same release ID for catalog entries, home references, commands, bookmarks and Undo references. IDs contain 1–2,600 ASCII letters, digits, underscores or hyphens and begin with a letter or digit. Only the exact spelling `All` is reserved. Preserve case and every byte. Whitespace, Unicode, trimming and normalization are outside this contract. The editorial tool generates a narrower subset from slugs up to 60 characters. Existing entries such as `Myth` retain their independent IDs.

The [manifest validator](../../app/src/content/schema.ts) shares the index budget with the [importer](../../server/scripts/catalog/storage.mts). One ASCII code unit occupies one UTF-8 byte. The importer measures bytes explicitly because this equality does not hold for arbitrary text. PostgreSQL `text` alone supplies no such guarantee. On PostgreSQL 17 with 8 KiB pages the B-tree item limit is 2,704 bytes. At 2,600 bytes the version key `b:<id>` uses 2,602 bytes, plus a 16-byte owner UUID, a 4-byte text header and an 8-byte index tuple header, or 2,632 bytes after alignment. The bookmark key omits the prefix. Catalog identity, theme, color, position and member indexes also fit. Receipt indexes use UUIDs. Full IDs remain in JSONB results and inverse patches. Recheck the budget before changing page size, alphabet, prefixes or composite indexes.

[Boundary tests](../../server/test/integration/release-id.test.mjs) passed on PostgreSQL 17 with high-entropy IDs of 1, 255, 256, 257, 2,599 and 2,600 bytes through import, both catalog reads, bookmark, GET, replay, unbookmark, Undo, publication loss and application restart. The largest version value is checked for uncompressed size. The [schema matrix](../../server/test/release-id.test.mjs) rejects 2,601 and 65,536 bytes. Invalid input returns 400 within the transport budget, oversized bodies return 413 and well-formed unknown releases return 409. No migration is needed.

Work IDs range from 0 to 9,007,199,254,740,991. A compact 1,000-item array of 16-digit IDs occupies 17,001 bytes, well within the 64 KiB JSON limit with its command envelope. Tests restore 1,000 favorites and 1,000 memberships at revision `9223372036854775807`. Further changes return `REVISION_LIMIT`.

For NDV-034, validate guest IDs before sending them. Generated TypeScript represents constrained IDs as strings. Preserve unresolved entries locally and surface invalid values for explicit resolution. Never truncate IDs, substitute slugs or coerce revisions to JavaScript numbers.

## HTTP

Routes exist only in the opt-in loopback stack. See [OpenAPI](../../server/openapi.json) and [generated operations](../../app/src/generated/api.d.ts). Use the same HttpOnly session cookie, Vite origin, Host and CSRF policy as identity. POST requires X-NDV-Request set to 1, an exact Origin and JSON up to 64 KiB. No owner fields in JSON, query tokens or cacheable private responses. The optional X-NDV-Owner header asserts the expected session owner. A mismatch returns 401. Stale revision conflicts may include independent=true when the server can prove a safe retry. Access logs omit payloads and cookies. Keep SQL bind and proxy body logging disabled. The local process allows 240 reads and 180 commands per minute.

GET /api/v1/me/library returns an empty revision "0" until the first change. Example after two commands

```json
{
  "revision": "2",
  "saved": [0, 10001],
  "bookmarks": ["winter-watch"],
  "folders": []
}
```

POST /api/v1/me/library/operations accepts one command. Use lowercase UUIDs. Expected revision is a canonical decimal string in the nonnegative signed bigint range. Keep it as a string on the wire.

```json
{
  "operationId": "c70e06da-b8bc-406a-93bc-e4077a654884",
  "expectedRevision": "2",
  "command": { "type": "createFolder", "name": "Night", "ids": [10001, 0] }
}
```

| Command type | Other fields | Rule |
| --- | --- | --- |
| save, unsave | ids | One to 1,000 distinct safe nonnegative integers. Array order controls append order |
| bookmark, unbookmark | releaseId | One stable release ID |
| createFolder | name, optional ids and folderId | Zero to 1,000 initial members. Server generates folderId unless a fresh client UUID is supplied |
| renameFolder | folderId, name | Preserve position and contents |
| deleteFolder | folderId | Remove all memberships atomically |
| add, remove | folderId, ids | Bulk membership changes. Each work must be saved |
| move | from, to, ids | Different owned folders. All IDs must belong to the source. Existing destination entries keep position |
| undo | target | Original operation UUID. Use a fresh envelope ID and current revision |

A 200 response contains operationId, revision and changed. Creation also returns folderId. An example partial Undo of an unsave after Moonveil was independently re-saved

```json
{
  "operationId": "96f50026-9914-416d-9f52-33ec211c1c58",
  "revision": "9",
  "changed": true,
  "undo": {
    "restored": [{"kind": "saved", "workId": 10001}],
    "skipped": [{"item": {"kind": "saved", "workId": 0}, "reason": "MODIFIED"}]
  }
}
```

Invalid commands give 400, invalid sessions 401, failed origin or header checks 403, oversized input 413, unsupported content 415, exhausted budgets 429 and infrastructure failures 503. A 409 extends the common error envelope.

```json
{
  "code": "CONFLICT",
  "requestId": "cd27b79f-b017-463f-86a6-38ceacea6cb9",
  "fields": [],
  "retryable": false,
  "currentRevision": "5",
  "reason": "STALE_REVISION"
}
```

## Transaction and concurrency

1. Identity resolves the owner from the live digest. Under READ COMMITTED, lock the associated users row FOR SHARE for a read or FOR UPDATE for a command. Recheck session ownership and expiry after waiting. This is the authorization point. A request admitted before expiration can finish. Logout, logout-all and replacement of a live cookie lock the affected user before deletion. Identity changes use their existing advisory lock first. Library transactions never acquire that global lock.
2. Read the owner revision and look up (owner, operationId) before rejecting a stale revision. Compare a SHA-256 fingerprint of the strict schema-ordered request including expectedRevision. JSON property order is immaterial. Array order and input strings are significant. Exact replay returns the original result, even if its revision is older than today's library. A changed request gives OPERATION_REUSED.
3. For a fresh operation require the current revision. Validate dependencies and compute the changed rows. Apply deltas, upsert entity clocks and advance the revision once for a nonempty change. No-op commands keep the current revision and still receive a receipt. Insert the immutable receipt last, in the same transaction. Failures roll everything back. A rejected request creates no receipt.
4. Return only after commit. If delivery is uncertain, resend the identical envelope after verifying the same account. On a conflict read again, reconcile intent and submit a fresh ID. A replay result must never roll back newer local state.

| Race | Outcome |
| --- | --- |
| Two changes at one revision, including duplicate names or parallel renames | First commit wins. The second gets currentRevision and STALE_REVISION |
| Identical operation ID and payload | One commit and an identical replay |
| Two users with the same operation ID | Independent locks and receipts |
| Revocation wins the owner lock | Waiting command rechecks and returns 401 |
| Command wins the owner lock | Commit or rollback before revocation can finish |
| Connection lost before commit or SQL failure during a bulk command | No partial state. Retry the original envelope |
| Response lost after commit or process restart | Durable receipt resolves uncertainty |
| Concurrent catalog import | Existing references stay valid. A newly inserted ID may require retry after publication |
| Simultaneous Undo | At most one consumption. A stale revision conflicts first. A new attempt at the current revision gives ALREADY_UNDONE |

## Undo and retention

Each receipt stores the result and an inverse containing only affected references, prior ranks, names where needed and dependency keys. The versions table keeps the latest change revision per key even after deletion. Compare each key and dependency with the target receipt revision so an intervening remove and re-add cannot look unchanged. An unrelated revision does not block Undo once the client submits the current expected revision.

- A newer change to the same item gives MODIFIED. Changed dependencies give DEPENDENCY. An occupied old name gives NAME_TAKEN.
- Restoring a membership checks the save generation and folder lifetime. Undo of an unsave restores only safe favorites and memberships. Undo of a save never removes a favorite required by a current folder.
- Creation depends on folder contents. Later edits protect the folder and its members. Undo of deletion restores the parent before members and skips the whole group on a name collision. A rename checks the name version independently of member changes.
- A move couples both member keys and both folder lifetimes per work. An unrelated member can still be restored. Each accepted Undo consumes its target once, including a completely skipped Undo. Retrying that Undo ID replays its report. No-op and Undo receipts cannot themselves be undone.
- Receipts and deletion clocks last for the account lifetime. Account deletion cascades. Storage grows with operation count and affected items, including large cascades. Do not truncate clocks or receipts independently. A public retention policy needs a negotiated replay horizon, expired-ID protection and coordinated clock compaction. There are no whole-library snapshots per command.


## Windows and Docker Compose

Use Node 22.22+, PostgreSQL 17 with ICU and a fresh browser profile. Follow [the isolated Windows or Compose setup](identity.md#windows-and-docker-compose), including migration, catalog import and media sync. For Docker use the named disposable Compose database with the API and Vite bound to 127.0.0.1 on the host. The standard wildcard container API keeps private routes disabled. Do not use a working database, media directory or guest profile.

Open http://127.0.0.1:5173/identity.html in two tabs and sign in with disposable credentials. In the console of that origin use the following JavaScript. No cookie copying or token handling is needed.

```js
const url = '/api/v1/me/library'
const read = async () => (await fetch(url, {cache:'no-store'})).json()
const send = async body => (await fetch(url+'/operations', {
  method:'POST',
  headers:{'Content-Type':'application/json','X-NDV-Request':'1'},
  body:JSON.stringify(body)
})).json()
const make = async command => ({
  operationId:crypto.randomUUID(), expectedRevision:(await read()).revision, command
})
const first = await make({type:'save',ids:[0,10001]})
await send(first)
await send(await make({type:'createFolder',name:'Night',ids:[10001,0]}))
await send(await make({type:'bookmark',releaseId:'winter-watch'}))
const removed = await send(await make({type:'unsave',ids:[0,10001]}))
await send(await make({type:'save',ids:[0]}))
await send(await make({type:'undo',target:removed.operationId}))
await send(first)
await read()
```

With a fresh account the original save replays revision 1. The final GET has revision 6, both works saved, Holly Archer in Night and Winter Watch bookmarked. Verify persistence after another login and an empty library on a second account. A signed-out request must give 401.

For automated checks use a separate loopback cluster with administrator variables, an empty ndv_test database and temporary media per [database setup](database.md#windows-without-docker). Leave NDV_IDENTITY unset. From the repository root in PowerShell

```powershell
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
Set-Location app
npx playwright install chromium firefox webkit
npm run check
Set-Location ../server
npm run migrate
npm run check
npm run identity:browser
npm run library:benchmark
```

The browser runner starts its own Vite proxy on 4197, creates disposable viewers and tests library commands after identity checks in each engine. Tests use random fixture databases and roles. The connection interruption case terminates only the waiting fixture backend. The test account must be able to administer the disposable cluster.

## Local measurements

[Benchmark runner](../../server/scripts/library-benchmark.mjs) and [full metrics CSV](library-benchmark.csv). One Windows run, Node 22.22.0 and PostgreSQL 17.12. An isolated synthetic catalog is loaded for each size. Ten sequential samples per cell, median / p95 in milliseconds, nearest rank, so p95 is the sample maximum. Timings include local HTTP, the Nest controller, PostgreSQL and response parsing. The pair measures two simultaneous writes by separate viewers. Folder count grows from zero to ten in the first phase. Before the bulk phase smaller libraries are extended to 1,000 saved items to permit 1,000 real assignments. Bulk unsave removes 1,000 favorites with one membership each. Undo restores 2,000 references. Retry replays the same Undo receipt.

| Operation | 10 | 100 | 1,000 | 10,000 |
| --- | ---: | ---: | ---: | ---: |
| get | 2.6 / 6.62 | 2.28 / 3.46 | 2.71 / 3.9 | 8.93 / 10.39 |
| save | 4.02 / 4.62 | 3.58 / 4.9 | 3.43 / 4.5 | 4.16 / 4.49 |
| unsave | 3.51 / 4.9 | 3.07 / 3.85 | 3.05 / 3.65 | 4.4 / 6.12 |
| create | 3.43 / 4.74 | 2.66 / 3.87 | 2.48 / 3.18 | 2.51 / 4.32 |
| rename | 3.32 / 4.71 | 2.54 / 3.15 | 2.56 / 6.41 | 2.3 / 2.53 |
| pair | 4.95 / 29.41 | 4.36 / 28.24 | 4.13 / 29.19 | 4.41 / 27.69 |
| add100 | 6.07 / 8.35 | 6.23 / 8.6 | 5.86 / 7.34 | 6.16 / 7.05 |
| add1000 | 26.74 / 112.71 | 25.67 / 33.46 | 26.74 / 39.71 | 25.13 / 28.33 |
| bulkUnsave | 29.44 / 87.18 | 29.74 / 35.6 | 29.21 / 42.1 | 28.74 / 31.55 |
| undo | 47.05 / 67.83 | 47.06 / 66.67 | 47.07 / 60.64 | 46.04 / 48.43 |
| retryUndo | 3.93 / 5.42 | 3.76 / 4.6 | 3.75 / 4.15 | 3.49 / 4.52 |

GET uses 9 SQL round trips with transaction boundaries, 12 for a single save or unsave, 11 for create or rename, 13 for both membership batch sizes, 16 for bulk Undo and 6 for replay. A pair uses 24 total. At 10,000 the median GET body was 49,232 bytes and a bulk Undo report 110,901 bytes. Approximate lock time measures from return of the locking query to commit acknowledgement, excluding lock wait. Pair samples take the longer lock. Median GET, add1000 and Undo locks were 7.24, 23.97 and 44.15 ms respectively.

| Starting works | Initial tables / indexes B | Final tables / indexes B | Receipts incl. indexes B | Peak RSS / growth MiB |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 73728 / 188416 | 6643712 / 1540096 | 49152 → 688128 | 225.66 / 16.59 |
| 100 | 73728 / 188416 | 6684672 / 1564672 | 49152 → 688128 | 238.54 / 14.45 |
| 1000 | 270336 / 360448 | 6840320 / 1548288 | 65536 → 688128 | 181.25 / 3.81 |
| 10000 | 1572864 / 1916928 | 8028160 / 3112960 | 139264 → 745472 | 191.59 / 14.29 |

Table sizes include TOAST and space retained after deletes across the seven library relations. Receipt size is a subset. RSS samples cover the benchmark and API in the same Node process every 2 ms, excluding PostgreSQL. Allocator reuse affects later sizes. At 10,000, EXPLAIN ANALYZE with buffers after ANALYZE used saved_rank for ordered GET (10,000 rows, 1.76 ms), the receipt PK (one row, 0.014 ms), member_saved for the empty membership probe after cleanup (0.081 ms) and the version PK (one row, 0.020 ms). Keep the single PostgreSQL instance and bounded pool for the $5–15/month pilot. Recheck on the intended CPU and disk, especially receipt growth, long owner locks and large JSON responses. These figures are local observations, not production capacity estimates.

## Migration, rollback and NDV-034

Back up database, grants and matching media first. New Drizzle migration 0008_viewer_library appends journal version 9. Previous SQL stays intact. The migrator resets explicit runtime grants and checks effective ACLs. The role can read and insert the required columns, update only folder names and revision fields and delete current favorites, bookmarks, folders or memberships. Receipt rows and generated identifiers are immutable to that role. The shared runtime role is trusted. Owner isolation comes from session-scoped queries and composite constraints. This release has no PostgreSQL row-level security.

A failed migration rolls back atomically. For an immediate feature shutdown set NDV_IDENTITY=off on both processes and restart, also disabling account routes. A binary rollback requires stopping writers and restoring the matching pre-upgrade backup into an isolated cluster. Preserve a restricted export of later changes for reconciliation, check journal versions 1–8 and run the previous migrator and readiness checks before switching. Restoring an older backup loses intervening writes and may restore revoked sessions, so invalidate sessions before allowing access. Never edit historical hashes.

The GET is unpaginated and a large folder deletion or highly connected unsave can exceed the direct command size in affected rows. Set deployment quotas and a receipt horizon before public onboarding. For #46 tie any future queue and caches to a verified account, stop writes on identity changes or unconfirmed Last seen, guard against cross-tab cookie switches, explicitly preview guest import and preserve the guest backup through acknowledgement. Do not infer the owner from a display name. Resolve conflicts against a fresh GET and treat replayed results as historical receipts.
