# Private viewer accounts · NDV-032

[Issue #44](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/44) adds an optional NestJS IdentityModule for a single trusted development machine. Registration is off by default. The gallery, Preview and downloads stay anonymous. The standalone development page does not mount Pinia, read guest records or assign them to a viewer. The gallery stays guest-only unless [account sync](account-sync.md) is also enabled. Use separate browser profiles on a shared device. Static builds have no identity entry point.

## Storage and authority

```mermaid
erDiagram
  users ||--o{ login_identities : authenticates
  users ||--o{ sessions : owns
  users {
    uuid id PK
    int generation
    timestamptz created_at
  }
  login_identities {
    text provider PK
    text subject PK
    uuid user_id FK
    text password_hash
    timestamptz created_at
  }
  sessions {
    text digest PK
    uuid user_id FK
    timestamptz created_at
    timestamptz expires_at
  }
```

A user UUID survives future provider linking. Only local credentials are currently legal. Adding another provider requires a reviewed constraint migration, verified linking to the existing UUID and provider-specific credential rules. One subject per user per provider, one owner per provider/subject. Deleting a user cascades to both child tables. User and expiry indexes support revocation and cleanup. Viewer sessions grant no author, Studio, publishing or database authority. [LibraryModule](library.md) consumes the same verified sessions. The guest store stays separate.

The [runtime ACL](../../server/src/db/access.ts) preserves read-only catalog access. The shared runtime role can read and insert only required identity columns, increment the generation (column UPDATE) and delete sessions. No credential updates, user deletes or DDL. Disabling the module removes routes but leaves database grants in place. Treat this process and its database credential as trusted. Identity uses a separate pool of two connections.

## HTTP and session lifecycle

See [OpenAPI](../../server/openapi.json) and the [typed client](../../app/src/identity.ts). Every path below is relative to /api/v1. Send POST with exact Origin, X-NDV-Request set to 1 and application/json. Both revocations take an empty JSON object. No query parameters. The module checks the loopback socket, expected Host and same-origin Fetch Metadata when present. No cross-origin access is needed. See [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

| Request | Successful result | Other behavior |
| --- | --- | --- |
| POST /auth/register | 202, empty | Same response and hashing for duplicates. No cookie, overwrite or automatic login |
| POST /auth/login | 200, username and Set-Cookie | 401 for unknown or incorrect credentials, dummy verification on a miss |
| GET /me | 200, username and private X-NDV-Owner UUID header | Missing, expired or revoked session gives 401 |
| POST /auth/logout | 204, clear cookie | Idempotent current session revocation |
| POST /auth/logout-all | 204, clear cookie | Requires a live session, otherwise 401. Only affects its owner |

Credentials have exactly username (3–32 ASCII letters, digits or underscore, canonical lowercase) and password (15–128 UTF-16 units, at most 256 UTF-8 bytes, no NUL or unpaired surrogate, no trimming). JSON limit 2048 bytes. Errors use the v1 envelope including request ID. Private results and failures use no-store. Access logs include only method, status, duration and a server-generated ID. Keep proxy header/body tracing, SQL parameter logging and browser traces off. Responses hide hashes and session keys. The UUID is a stable partition identifier and grants no access. Generic responses reduce enumeration, without promising constant-time database work.

Each successful login rotates the supplied live session, even across accounts. Only the browser gets the 32 random bytes encoded as base64url. PostgreSQL stores a SHA-256 digest and checks an absolute 12-hour lifetime on reads. Expired rows are swept on login. Cookies are host-only, HttpOnly and SameSite=Strict. HTTP uses ndv_viewer under /api/v1. HTTPS uses __Host-ndv_viewer with Secure and Path=/. See [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). Loopback cookies span ports. Trust every local listener, avoid tunnels, untrusted proxies and shared profiles. HTTP is for isolated loopback only. HTTPS mode expects a trusted local TLS terminator preserving Host and Origin. No certificates are supplied.

Short Drizzle transactions take a common advisory lock after password work. Login rechecks the account generation and any previously live cookie before issuing a session. Logout-all advances the generation and deletes that user's sessions in the same transaction. An already verifying login cannot restore them. A fresh credential verification after revocation can sign in again.

## Client session transitions

The result of a command and the state of the cookie are separate. A login 401 rejects the submitted credentials. Only the latest GET /me can confirm a viewer or confirm that there is no session. The table counts reads after the operation, excluding a logout preflight and independent page events.

| Event | Initiating tab | Broadcast and other tabs | If the read fails |
| --- | --- | --- | --- |
| Register, including a lost reply | Report the result, zero session reads. Registration never sets or clears the cookie | None, existing state stays intact | No session change |
| Rejected login or revocation (documented 4xx including 400, 401 and 429) | Report the rejection and read /me once | None, zero peer reads | Show the last confirmed name locally as Last seen |
| Login 200, logout or logout-all 204 | Discard the previous viewer immediately and read /me once | `changed` clears the previous name and triggers one read per tab | No viewer, including no previous name |
| Lost reply, timeout, 5xx or unexpected status on a session mutation | Suspend confirmed access and read /me once, since the server may have committed | `recheck` suspends access and triggers one read per tab | A previous name may remain as Last seen only |
| Current /me 200 with a valid viewer | Signed in as the returned viewer | No broadcast | — |
| Current /me 401 | Signed out, clear the name | No broadcast | — |
| /me 503, transport failure, rate limit or malformed response | Unconfirmed with a distinct error status | No broadcast | Retain only a name that has not been discarded |
| Superseded /me, including a late body | Ignore it | No broadcast | No effect |

Web Locks serialize mutations across the local browser origin. A revocation requires a confirmed viewer at submission and a fresh /me under the lock for that same username and owner UUID. A newer read or invalidation superseding the preflight cancels the command. A failed preflight sends no POST. Successful account changes advance the read version before revalidation, so late results cannot repopulate the previous viewer. BroadcastChannel carries only the two signals, never names, credentials or tokens. Each receiver rechecks its own cookie and never rebroadcasts the read.

Retry, focus, online and pageshow each request a fresh /me. There is no automatic replay of mutations. After an uncertain operation check the recovered session before deciding whether to repeat it. Other devices discover revocation on their next read. Session state is memory-only and reload starts without a cached name.

Last seen is an informational label. Only `activeViewer` enables private controls and the server still verifies the cookie. Clients using the NDV-033 library must keep private data unavailable while identity is unconfirmed, check ownership on the server and discard stale account-specific responses after switches. Guest storage remains independent.

## Windows and Docker Compose

Use Node 22.22+, PostgreSQL 17 and a fresh browser profile. Start from the repository root in PowerShell. Use a separate cluster and an unused media directory. Never point these instructions at a working database. Pick either a native cluster with a fresh empty database named ndv, or a fresh Compose project running only the database. The standard container API binds all container interfaces and intentionally cannot enable identity.

```powershell
npm ci --prefix app --ignore-scripts
npm ci --prefix server --ignore-scripts
$env:PGHOST='127.0.0.1'
$env:PGDATABASE='ndv'
$env:NDV_RUNTIME_PASSWORD=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
$env:NDV_MEDIA_ROOT=(New-Item -ItemType Directory (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))).FullName
```

For native Windows set the port and administrator for that dedicated cluster.

```powershell
$env:PGPORT='5432'
$env:PGUSER='postgres'
$env:PGPASSWORD=[Net.NetworkCredential]::new('',(Read-Host 'Owner password' -AsSecureString)).Password
```

Alternatively use Docker Desktop with Linux containers. Use an unused project name and free port. Keep secrets in a password manager if reusing the volume.

```powershell
$env:NDV_DB_PORT='55489'
$env:NDV_DB_PASSWORD=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
docker compose -p ndvidentity -f compose.yaml -f compose.db.yaml up -d --wait db
if ($LASTEXITCODE) { throw 'Database unavailable' }
$env:PGUSER='ndv'
$env:PGPORT=$env:NDV_DB_PORT
$env:PGPASSWORD=$env:NDV_DB_PASSWORD

```

Continue in the same terminal. Stop on any failed command. The catalog and media steps are optional for the standalone session page.

```powershell
Set-Location server
npm run migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
npm run catalog:import -- --apply
npm run media:init
npm run media:sync -- --apply
$env:PGUSER='ndv_runtime'
$env:PGPASSWORD=$env:NDV_RUNTIME_PASSWORD
Remove-Item Env:NDV_RUNTIME_PASSWORD
Remove-Item Env:NDV_DB_PASSWORD -ErrorAction SilentlyContinue
$env:NDV_IDENTITY='loopback'
$env:NDV_BIND='127.0.0.1'
$env:NDV_WEB_PORT='5173'
$env:NDV_WEB_PROTOCOL='http'
npm run dev
```

In a second, clean terminal at the root run

```powershell
$env:NDV_IDENTITY='loopback'
$env:VITE_CATALOG_MODE='api'
$env:NDV_DEV_API='http://127.0.0.1:3000'
npm --prefix app run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [local sessions](http://127.0.0.1:5173/identity.html) in two tabs. Enter a disposable name such as viewer_01 and a fresh random test password. Select Register locally, re-enter the password and sign in. Retry while offline, reconnect and log out in the second tab. Check [the gallery](http://127.0.0.1:5173/) without signing in. To stop, use Ctrl+C in both terminals and close them. For Compose stop the ndvidentity project in Docker Desktop. This preserves the isolated volume.

Both processes require explicit opt-in. The API rejects production mode, wildcard bind, invalid settings and a mismatched runtime login. Vite requires the numeric loopback host, API mode and a loopback target. Keep the port consistent. Never expose the development server.

## Verification and resource budget

Follow [disposable database setup](database.md#windows-without-docker) with a different dedicated loopback cluster, PGDATABASE=ndv_test and owner variables. Keep NDV_IDENTITY unset. From server run npm run migrate, npm run check, npm run identity:browser and npm run identity:benchmark. Install Playwright engines first from app with `npx playwright install chromium firefox webkit`. Free loopback port 4197 for Vite. Fixtures create and drop random databases, roles and temporary media. Accounts are created through the real routes. No test-only production endpoints. Run npm run check from app separately for the gallery suite.

[Node Argon2](https://github.com/ranisalt/node-argon2) uses Argon2id at the [OWASP minimum](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) of 19 MiB, two iterations and one lane. Two concurrent operations per process, no waiting queue for hash slots. Fixed one-minute process budgets allow 20 combined registration/login attempts, 60 revocations and 240 /me reads. Overload returns 429. This keeps memory predictable on a small single instance. These limits can be exhausted locally and reset on restart.

Windows, Node 22.22, PostgreSQL 17, one local sample with real HTTP except direct password verification. First registration includes pool startup.

| Operation | n | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Registration | 5 | 20.53 | 166.35 |
| Verify | 20 | 15.67 | 16.43 |
| /me | 50 | 0.89 | 1.68 |
| Warm anonymous catalog | 20 | 9.27 | 15.53 |
| Catalog during login burst | 10 | 9.70 | 34.16 |

Peak incremental process RSS sampled every millisecond was 19.00 MiB for one hash and 38.01 MiB for two. Eight simultaneous login requests completed in 167 ms with three successes and five 429s. Slots can free up while other requests fetch credentials. All catalog requests succeeded. Small samples and local scheduling limit tail estimates. Recheck CPU, total RSS including PostgreSQL, throttling and latency on the actual $5–15/month host before choosing production capacity.

## Migration, rollback and public launch gates

Back up the database, role configuration and matching media first. Migration 0007_private_identity appends journal version 8. The migration runner applies schema, ACL checks and readiness in one transaction. Earlier migrations and catalog rows are unchanged. Test a populated upgrade on a copy.

For a feature rollback stop both processes, set NDV_IDENTITY=off and restart this release. Existing cookies can work again until expiry if re-enabled. For immediate global invalidation the owner can delete all session rows while stopped. For a binary downgrade restore the pre-upgrade backup and matching media in isolation, verify journal versions 1–7, run the previous migrator and check readiness before switching. Reconcile any later catalog changes first. Restoring that backup loses newer identity data. Never edit migration hashes or start an older binary against version 8.

Before public onboarding require verified recovery channels, generic responses, short-lived single-use hashed reset challenges, abuse limits, reauthentication, credential rotation and revocation of all sessions on reset. Define account export, verified deletion, unlinking, retention and backup expiry, deletion audit without secrets and future library ownership cleanup. Review TLS, trusted proxies, XSS, credential stuffing controls, distributed quotas, observability and separate author authorization. No email, OAuth, reset, deletion UI, author login or library sync ships here.
