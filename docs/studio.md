# Studio bridge v1

The local Studio server owns author consent, workspace permissions, branch/PR orchestration and cleanup. The gallery owns public identity, processing, rendering and verification. Use a dedicated full clone on the intended main revision, Node 22.22+, npm ci in app. Do not mix in local edits. No public admin service or automatic publishing. The [manual flow](publishing.md) remains available.

## Process and layout

Spawn Node directly with cwd set to app, shell disabled and an argument vector. Send one UTF-8 JSON object on stdin, then EOF. Read one JSON line on stdout. Keep stderr private. Exit 0 for success or 1 for handled errors. For review with preview, read the line immediately and retain the child until cancellation or expiry. Use a new owner-only absolute workspace outside **all** Git checkouts for each draft. Never pass browser-supplied filesystem paths. Avoid symlinks and shared writable folders.

```js
const child = spawn(process.execPath, ['--experimental-strip-types', 'scripts/studio.mjs', workspace], { cwd: checkoutApp, shell: false })
child.stdin.end(JSON.stringify({version: 1, operation: 'review', draft, preview: true}))
for await (const line of createInterface({input: child.stdout})) {
  const reply = JSON.parse(line)
  if (reply.ok) openLocalTab(reply.data.preview.release)
  break
}
// On replacement, cancellation or Studio shutdown call child.kill()
```

- selected.zip is the unchanged NS-007 stored or deflated archive. Use only scene-NN.png names. Numbers are positive, unique and may exceed nine. Select a subset by number. Order follows the request. Unselected images are never projected.
- assignment.json is private and persists between retries. Keep draft and work keys stable across renames, reorder and archive renumbering. Back up this file alongside the private draft. Changing the title does not reassign the slug. Separate competing drafts may initially receive the same next number. Refresh main and resolve conflicts before publishing.
- review-*.html is a private fallback with embedded previews. Open locally. Per-run private-* folders are removed on normal completion. Discard old reports after review. Never copy the workspace, request or approval into Git, PR text, analytics or CI.
- The checkout receives only app/src/content/published.json and app/public/releases/{slug}/{work}-v1-{role}.webp on activation. No command commits, pushes or fetches.

## Request schema

All requests have exactly version (integer 1), operation (string) and the extra fields below. The workspace argument is optional for capabilities and status.

| Operation | Extra required fields | Returned data and effects |
|---|---|---|
| capabilities | none | themes, themeDescriptions, collectionThemes, colors, lighting, hair, roles, ratios, limits, text and URL rules, operations |
| status | none | localOnly, base (HEAD), releases (active editorial IDs), read-only |
| prepare | draft | candidate and private report, assigns IDs |
| validate | draft | same full recomputation and private report, no checkout mutation |
| review | draft, preview (boolean) | same, optionally preview with url, release and expiresAt |
| activate | draft, base (reviewed SHA), approval (APPROVE- followed by reviewId) | recomputes from ZIP and writes local files under lock. Adds state, Activated locally or Already active |
| withdraw | reserved | NOT_ENABLED in v1. Use separately reviewed manual recovery pending #34 |

The [shared fixture](../app/tests/studio/cases.json) contains an example single-theme draft. The only optional draft field is `themes`.

- key is a stable private identifier matching [A-Za-z0-9_-] of length 1–96. title and description are public English copy. theme comes from capabilities. publishedAt is YYYY-MM-DD. swatches is a nonempty distinct list of #RRGGBB colors. cover is a selected work key.
- works is a nonempty ordered array. Every item has key, scene (positive integer), title, alt, portrait, landscape, tags, palette, hair and light. Choose distinct tags and palette entries, with traits from capabilities. No source path, Best, rating, generation settings, reward or credentials. Public copy starts with a letter or digit and allows ASCII letters, digits, spaces and . , ! ? ' - up to 300 characters. Use titles starting with letters and avoid technical terms, URLs and quality labels.
- Focus pairs are normalized [x,y] from top left in oriented image coordinates, rounded to integer percentages. Portrait sets the initial subject for the phone, landscape positions the cover. Visitor drag and zoom are temporary. Change draft focus and review again against the same ZIP. Studio never needs to regenerate the master. Each review regenerates clean variants to avoid trusting stale files.
- Limits apply to oriented master (48 MP), Download (16 MP), output (12 MP, maximum side 8192). Thumb and Preview are display derivatives only. All crop rectangles are in Download pixels at 1×. A width below 1080 is advisory. clockRisk estimates whether the focus lies in the top 32% of the crop.

## Response schema and recovery

Success returns {version:1, ok:true, data}. Candidate data contains base, reviewId, entry (release and ordered public works), assets (url, bytes, sha256 in work and role order), bytes (sum), frames (id and crops with ratio, x, y, width, height, zoom, undersized, clockRisk), report (relative basename). ID and asset allocation includes retired catalog history. Compare the public projection, order, crops and report. reviewId is a consistency check, never authentication. Only after explicit consent for the exact public content **and visibility of the Git branch** may Studio activate and create a local release commit.

Preview opens at a random loopback port and unguessable path for ten minutes. Open a separate tab, not an iframe. Do not log the URL. The process serves bundled Moonlight and sanitized assets from memory. Stop it before changing the draft. The local browser origin is separate from Pages. The URL is a bearer capability, not protection against other processes on the same account.

Failure returns {version:1, ok:false, error:{code, field, scene, retryable, remediation}}. scene is a number or null. Treat missing JSON/process failure as an error. Never auto-approve a retry.

- STALE_BASE or STALE_REVIEW requires a new review. IDENTITY_CONFLICT requires skipping a published release or intentionally assigning a fresh draft after syncing. DUPLICATE_IMAGE means reuse the public link or omit the work.
- MISSING_FILE, UNSUPPORTED_SOURCE, INVALID_FOCUS, INVALID_COVER, INVALID_SLUG, INVALID_SCENE, DUPLICATE_SCENE, INVALID_DRAFT, DRAFT_CONFLICT, UNSAFE_METADATA and INVALID_REQUEST require input correction. UNSUPPORTED_VERSION, UNKNOWN_OPERATION and NOT_ENABLED require capability negotiation.
- FULL_HISTORY_REQUIRED and PRIVATE_LOCATION require fixing setup. BUSY means wait. After a crash confirm no importer is running before removing .busy or .release-lock.local. Inspect the index and managed directory. Discard a failed disposable checkout and repeat from clean main if uncertain.

## Verification

Run node tests/studio/fixtures.mjs ABSOLUTE_PRIVATE_DIRECTORY from app to materialize paired requests and archives. Run four before subset in the same folder. Expected IDs assume Winter Watch as the only published edition. Use the isolated catalog in tests/studio.test.mjs after other releases land.

1. Refresh the remote main SHA in Studio before activation. Require equality with base. Create a release/ branch from that commit. Save **data** from the approved reply privately. After local commit and before push run node --experimental-strip-types scripts/release-gate.mjs BASE_SHA ABSOLUTE_DATA_JSON. Require exact entry and asset equality, clean status and unchanged remote main. Never push a mismatched commit.
2. CI checks the merge delta against its first parent, validates history and assets and exercises the real artifact alongside the frozen visual suite. Keep the approved data private. Match the report and PR head to local evidence before merge. CI cannot independently attest to an author's local consent.
3. Only a successful main deployment with matching revision.json, HTML revision, links and representative download hashes qualifies as verified. Hash routes share one HTML shell. Chromium checks each collection and work before deployment and again on Pages, including the actual WebP link and preview readiness. Post-deploy readback distinguishes superseded, timeout, mismatch and unreachable. Do not infer Live from PR or merge status.
4. For rollback use the existing Pages recovery procedure. Never force-push. Manual removal and broader lifecycle changes need separate review. Preserve old URLs and saved IDs.

## Mobile collection themes (NDV-054, NS-069)

Read `capabilities.themes` and `themeDescriptions` for the current keys and their editorial meaning. When `collectionThemes.primaryFirst` is true the draft accepts these fields together.

```json
{ "theme": "Fantasy", "themes": ["Fantasy", "Royalty"] }
```

- Keep the scalar `theme` required. If supplied, `themes` lists the primary first, then distinct secondary keys in author order. Reject empty, mismatched, repeated and unknown values. A single theme can omit the list. Historical scalar `Myth` and the URL `?theme=myth` resolve to Mythology. Use canonical keys in arrays.
- Choose themes that describe the series. A circular backdrop on a fashion portrait does not establish a celestial theme. If an older site lacks the capability, send the scalar only for a single supported theme. Block a multi-theme submission until the author resolves it.
- Carry both fields through prepare, review, validate and activate. The review report displays them in order. Any change requires a fresh approval. Keep the primary on each work. Derive search and filter membership from all releases containing the work, deduplicated by work ID. Desktop categories are independent.
- For an API deployment apply server migration 0010 and deploy the updated readers before publishing multi-theme data. The optional column on releases stays NULL for scalar records, preserving their original receipt and JSON field set. Existing public editions 6–11 use curated display overrides in the shared catalog projection until explicit lists replace them. The signed publication log and media stay intact.
- Check with `node --experimental-strip-types --test tests/{catalog,collections,provider,studio}.test.mjs` in app (Bash). The server import suite exercises change, retry, rejection and return to scalar on a disposable PostgreSQL database.
