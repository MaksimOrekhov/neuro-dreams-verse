# Optional local account sync · NDV-034

[Issue #46](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/46) · [Identity](identity.md) · [Server library](library.md) · [Guest fallback](frontend-integration.md)

## Windows without Docker

Use Node 22.22+, PostgreSQL 17 with ICU and a clean, separate browser profile. Use a disposable local cluster with an empty maintenance database named `ndv_test` and a dedicated test administrator able to create databases and roles. If missing, create that empty database on the **test cluster only**. Never provide credentials for a working gallery. Check the port first. The example uses 5432, replace it with the test instance port.

```powershell
Set-Location E:\NeuroDreamsVerse
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
$env:PGHOST='127.0.0.1'
$env:PGPORT='5432'
$env:PGUSER='postgres'
$env:PGDATABASE='ndv_test'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Test PostgreSQL password' -AsSecureString)).Password
$env:NDV_MEDIA_ROOT=(New-Item -ItemType Directory (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))).FullName
npm --prefix server run account:demo
```

Open [the temporary gallery](http://127.0.0.1:4198/) in two profiles. The launcher creates a random fixture database, limited runtime role and temporary media copy, imports the repository manifest and runs Nest and Vite on loopback. Enter toggles the API without closing Vite. Type **q** and Enter to shut down and remove the fixture. Wait until it exits before closing PowerShell. A killed process may leave a fixture for manual inspection. Use fresh test credentials only. A second run creates new users and identities. Remove the test browser profile afterwards. Browser cookies are shared by host across ports.

For a separate persistent sandbox follow [identity setup](identity.md#windows-and-docker-compose), including catalog import and media sync. Add `$env:NDV_ACCOUNT_SYNC='1'` in the frontend terminal before starting Vite. The opt-in also requires `NDV_IDENTITY=loopback`, API catalog mode, a numeric loopback proxy target, host 127.0.0.1 and development mode. Never expose Vite on the network. The standard Compose API binding cannot enable accounts. Pages has no dependency on this stack.

## Session and ownership

The [Pinia store](../../app/src/stores/library.ts) projects saved IDs, bookmarks and folders from one active source. Guest actions and storage keep their existing validation, quarantine and Undo tokens. Recent, download history, device preferences and temporary fitting stay local to the browser. Account mode uses the existing router, gallery and Moonlight controls. Devtools inspection is disabled in this mode because its bootstrap reads localStorage before the guest adapter can handle denial.

```mermaid
stateDiagram-v2
  [*] --> Checking
  Checking --> Guest: me 401
  Checking --> Confirmed: me 200 with owner UUID
  Checking --> Unknown: unavailable or timeout
  Unknown --> Checking: Retry, focus or online
  Unknown --> Guest: explicit guest choice
  Guest --> Checking: sign in
  Confirmed --> Paused: transport failure or offline
  Paused --> Confirmed: same owner confirmed
  Confirmed --> Checking: shared session changed
  Paused --> Checking: shared session changed
  Confirmed --> Guest: logout or expiry
```

[Session coordination](../../app/src/account/session.ts) uses the NDV-032 client, versioned reads, Web Locks and BroadcastChannel. No password, cookie, owner or payload is broadcast. Registration returns a generic acknowledgement. Login failures do not revoke another viewer. Authentication mutations are never retried automatically.

GET /me still returns the username and now supplies the stable user UUID in the private `X-NDV-Owner` response header. The gallery echoes that UUID on library reads, writes and logout. The server derives ownership from the cookie, locks that user, rechecks the session and compares the header before reading any receipt or writing. A mismatch fails with 401. The header is optional for older clients and cannot authenticate anyone. The UUID is a partition key, never a secret. Do not log request headers.

A cold offline launch cannot open a private library. Choose guest mode explicitly or retry. A previously confirmed open tab may queue edits while offline. Last seen is informational. A session switch closes the previous sync controller, aborts requests, clears drafts, toast and Undo and unmounts the previous view. Returning to the same UUID after a new successful check resumes its own journal. Sign out offers Sync first or Sign out and keep changes when pending. Server revocation requires connectivity. Never assume a network error cleared the cookie. Reconnect and verify before handing over a device.

## Journal, replay and conflicts

```mermaid
flowchart LR
  Edit --> Optimistic --> Journal
  Journal --> Confirmed{Owner confirmed?}
  Confirmed -->|no| Pause
  Pause -->|fresh me| Confirmed
  Confirmed -->|yes| POST
  POST -->|receipt| Commit
  POST -->|unknown result| Pause
  POST -->|409| GET
  GET -->|independent| Rebase
  Rebase --> POST
  GET -->|overlap| Review
  Review -->|explicit choice| Journal
  Commit -->|next| Journal
```

[IndexedDB](../../app/src/account/journal.ts) database `ndv-account-v1` stores a per-owner journal, last full server read and import backup separately. Checksums detect accidental corruption. Browser storage is unencrypted, accessible to the browser profile and subject to eviction. It is not a security boundary. Records persist after logout for recovery. Use a dedicated profile. Never clear site data while changes are pending. Once reconciled, remove the disposable profile to erase all local copies.

The journal is bounded to 256 operations and 2 MiB of UTF-8 JSON, including metadata. Each entry has a UUID, owner, decimal base revision, typed command, predecessor, status, attempts and optional import ID. A short lock coordinates durable edits. A separate sender lock serializes HTTP across tabs. Queue order determines execution. The optimistic overlay can be lost before the IndexedDB transaction completes. The sender never sends an unrecorded command. Overflow rejects the new action. Quota or open failure blocks further edits and exposes Retry. Free space or re-enable storage before retrying. Preserve damaged records for inspection. Use a different profile for server-only access. A backup can contain more data than the journal.

[Sync](../../app/src/account/sync.ts) reads on sign-in, focus, online, peer commits, Retry, conflicts, historical receipts and server Undo. Ordinary successful saves project their own delta. There is no timer polling. Transport failures pause writes with bounded retry delays of 1.5, 4 and 10 seconds pending a new /me. A failed session read waits for another lifecycle signal or manual Retry. The same envelope is retried after uncertain commit. Never derive current state from a historical receipt.

On 409 the current server version is shown. Only stale saves and bookmarks whose version markers have not changed, plus operation-specific Undo, may automatically rebase. Tombstones detect intervening remove/re-add cycles. Rebase allocates a fresh UUID and adjusts queued Undo references. Other changes pause for explicit Keep account version or Apply my change where allowed. A missing folder, unavailable item, duplicate label or invalid dependency requires keeping the server version and reissuing a valid action. No deleted folder is automatically recreated. Client-created folders can supply a UUID for offline dependencies. A permanent lifetime marker forbids reusing it. All changes use existing tables. No migration is required.

Undo cancels an unsent tail under the journal lock. For in-flight and confirmed changes it queues a targeted server Undo. The server restores eligible references and reports skipped newer changes. Bulk commands split at 1,000 works. Each chunk commits independently. The gallery does not restore an old snapshot.

## Guest migration

The [preview](../../app/src/account/model.ts) shows both counts, overlaps, available additions, unresolved items and proposed folder names. Keep separate records a decision. Cancel postpones it. Nothing is sent before Merge. The guest copy stays in place. The confirmation reloads guest storage and compares its fingerprint, server revision and plan again. Changes require a fresh preview. A durable import UUID, operation UUIDs and the backup are stored together before sending. Replaying a lost reply uses the same server receipt. The decision is keyed by owner and guest content. The backup remains available locally after success.

Works use exact safe integers, including 0, 10001 and 9007199254740991. Release IDs are case-sensitive 1–2,600 byte ASCII identifiers excluding All. Never substitute slugs. Unavailable references stay on the device. Existing guest quarantine protects malformed fields. Folders preserve ordered available members, use a unique suffix for collisions or reserved labels and avoid splitting UTF-16 surrogate pairs at 32 units. Import is resumable per command, not atomic across the whole plan. A different guest dataset is a new proposal. Large plans exceeding queue capacity must be reduced before retry. Bookmarks and distinct folders each use one server command.

## Reproduction and manual checklist

Install Playwright once from app with `npx playwright install chromium firefox webkit`. Stop the demo before running the browser or benchmark scripts. Use the same test environment as above.

```powershell
npm --prefix server run account:browser
npm --prefix server run account:benchmark
```

Set `NDV_ACCOUNT_SHOTS` to an absolute empty output directory to capture the Chromium layout matrix at 320, 390, 768, 1440 and 1920 pixels. Proxy connection errors are expected during the deliberate API stop.

1. With the flag off, check anonymous navigation, saving, history and downloads. With the demo active, use Tab, Enter and Escape on Sign in. Check focus returns to the avatar. Collapse and expand the rail.
2. Save Moonveil as a guest. Add folders and Winter Watch. Register and explicitly sign in. Check counts. Try Cancel and Keep separate. Reload, then review the device library under Account settings. Verify no server change before confirmation.
3. Merge, restart the API during transfer, retry and reload. Verify folder order and exactly one bookmark. Sign out and inspect the unchanged guest copy.
4. Sign in as Alice in two profiles. Save Moonveil in one and Holly Archer in the other. Refocus both. File Holly Archer, rename and move it, then check the other profile. Toggle Winter Watch in both directions.
5. Stop the API. Edit favorites and try Undo. Reload with Vite running. Ensure the private list is hidden. Restart the API and focus the tab. Check pending count returns to zero.
6. Take one profile offline. Rename or delete a folder in the other. Reconnect and review the conflict. Keep the account version. Verify no resurrection. Repeat with a partial bulk Undo and an independent re-save.
7. With pending changes, use a second tab to sign out and keep changes. Sign in as Bob. Confirm no Alice items or Undo. Restart the browser, sign Alice back in and check recovery. Sign out everywhere and recheck both profiles.
8. Test storage denial and quota in a disposable profile. Check the visible warning, no silent writes and Retry. Verify guest history stays local.

## Local measurements

Windows, Node 22.22, PostgreSQL 17.12 and headless Chromium. One synthetic sample per size in milliseconds. These are exploratory timings, not percentiles or production promises. The harness loads the real client modules in Vite, uses real cookies and measures through durable completion. It excludes human input and gallery rendering. The importer receives a synthetic available-ID set. Bulk removes up to 1,000 items. Recovery reopens a journal with one pending save. Conflict uses an independent peer change.

| Operation | 10 | 100 | 1,000 | 10,000 | HTTP calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial login, empty account | 61.4 | 44.3 | 43.9 | 43.1 | 3 |
| Guest import | 27.6 | 22.6 | 50.6 | 558.7 | 1 / 1 / 1 / 10 |
| Login with data | 50.0 | 47.3 | 47.2 | 54.3 | 3 |
| Session restore | 16.4 | 14.3 | 18.4 | 25.3 | 2 |
| Cache read | 0.2 | 0.2 | 0.2 | 0.6 | 0 |
| GET | 8.4 | 7.5 | 9.0 | 16.5 | 1 |
| Save | 16.9 | 14.5 | 17.1 | 14.6 | 1 |
| Bulk | 14.7 | 17.9 | 37.8 | 46.7 | 1 |
| Recovery | 28.1 | 25.0 | 25.2 | 38.1 | 3 |
| Conflict | 32.0 | 33.6 | 27.6 | 40.8 | 3 |
| JS heap bytes | 4164790 | 4780792 | 5868827 | 12925588 | — |
| Owner records as JSON bytes | 763 | 1303 | 6703 | 114704 | — |
| Origin IndexedDB estimate, bytes | 73728 | 73728 | 77824 | 159744 | — |

Heap is a point sample using precise Chromium memory reporting. Origin usage accumulates across accounts and includes storage overhead. Owner bytes are measured after bulk removal and recovery. No estimate represents peak RSS.

## Rollback

Finish pending work before reverting. Stop the processes, unset NDV_ACCOUNT_SYNC in the Vite shell and restart. Remove NDV_IDENTITY from both shells to disable private routes entirely. Guest state remains separate. Before downgrading server code, retain a matching client for outstanding envelopes and sign out test sessions. Existing data needs no SQL downgrade. Never publish the local proxy or enable registrations on Pages.
