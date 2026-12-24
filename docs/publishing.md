# Publishing a NeuroStudio release

Use the local CLI from app on Node 22.22 or newer after npm ci. Work on a clean branch from main. No server, API key, shared folder, tunnel or change to NeuroStudio is required. Best is an upstream editorial choice only.

## 1. Prepare private input

Use Download Selected (NS-007). Keep the ZIP, author notes, source collection and selection.json in a private folder **outside the checkout**. A ZIP can contain a variable number of scene-NN.png entries. Use only a public, rights-cleared series. Each selected file is limited to 96 MiB compressed PNG content and 48 MP decoded pixels. The importer streams one selected scene at a time, ignores unselected scenes, checks CRC and rejects unexpected entries.

Create selection.json in that folder. Each works entry selects one scene by number. Order is the editorial order. The cover is a work ID. Use permanent, previously unused IDs, release numbers and slugs. Keep an external record of retired IDs and slugs. Do not recycle them.

```json
{
  "slug": "winter-watch",
  "number": 5,
  "title": "Winter Watch",
  "description": "An elven archer keeps watch beneath a crown of holly.",
  "theme": "Myth",
  "publishedAt": "2026-12-24",
  "swatches": [
    "#522432",
    "#26433b",
    "#d8af86"
  ],
  "cover": 10001,
  "works": [
    {
      "scene": 3,
      "id": 10001,
      "slug": "holly-archer",
      "title": "Holly Archer",
      "alt": "Auburn-haired elven archer wearing holly",
      "portrait": "62% 30%",
      "landscape": "62% 24%",
      "tags": [
        "winter",
        "holly",
        "archer"
      ],
      "palette": [
        "Green",
        "Red",
        "Gold"
      ],
      "hair": "Auburn",
      "light": "Soft"
    }
  ]
}
```

This example documents the already reserved Winter Watch identifiers. Use new ones for new material. See [the catalog](catalog.md) for controlled values. Only the exact selection fields above are accepted. Use short English public copy. Never paste source metadata, credentials, names of private folders, prompts or patron rewards. The checks reject unknown keys and common sensitive patterns, but only the author can judge free text, rights and visible image content. Scene numbers and source paths stay local. WebP derivatives are re-encoded in sRGB without EXIF, XMP, IPTC or embedded profiles.

## 2. Review and approve

```sh
npm run release -- review "E:/Private/Series" "E:/Private/Series/selected.zip"
```

Open the printed local HTML report. Verify every selected image, cover study, four default crops, composition, public record, byte counts and date. The cover is illustrative and will adapt to screen width. Only if the author approves, copy the exact APPROVE-… argument printed for this report.

```sh
npm run release -- activate "E:/Private/Series" "E:/Private/Series/selected.zip" APPROVE-<replace-with-review-token>
npm run check
```

The token binds the public record, sanitized file hashes and other active releases. It prevents accidental stale approval and is not authentication. Activation regenerates the files locally and validates them before swapping src/content/published.json. A repeated identical activation is a no-op. A changed record with an existing ID is rejected. No command uploads automatically.

Review git status. Stage only src/content/published.json and the matching public/releases/<slug> folder. Inspect the staged diff and file list. Submit a PR. Wait for checks, confirm the release diff matches the approved record, merge, then check the Pages deployment and /#/collections/<slug>. New releases appear in Collections and the dated list. Featured stays separately curated. CI runs functional tests on dist. The 49 layout comparisons use a separate .e2e-local build with the same components and frozen demo data to keep unrelated content changes out of the screenshots.

## Recovery

- A failed preparation or review cannot activate a release. If a process was killed, confirm no import is running before removing .release-lock.local. Check any published.json.local against the tracked file. Never stage temporary files.
- If interrupted after copying clean assets, rerun the same approved operation. A matching directory is verified before reuse. Unlisted files block builds. For a partially removed release, restore the tracked catalog and its assets together before retrying. Keep originals local.
- Failed CI does not deploy. If publication fails, verify the live URL and rerun the verified workflow or revert the release commit via a reviewed PR. See [deployment](deployment.md).
- To withdraw an imported release, run `npm run release -- unpublish winter-watch REMOVE-winter-watch` (replace both names), then check and review the removal in a PR. Only managed release files are removed. A public Git history, caches and previous downloads may retain copies. Undo a withdrawal by reverting its commit with the same IDs.

## Author-approved pilot · 2026-12-24

[Winter Watch](https://maksimorekhov.github.io/neuro-dreams-verse/#/collections/winter-watch) uses one work, Holly Archer. The author selected it and separately approved the title, cover, copy and crops after receiving the review. The elapsed time from saving the review handoff to local activation was 71 seconds, including waiting and tooling. Active author time was not instrumented.

The special source argument `audit` reuses the already public, sanitized sample from NDV-018, without a second lossy encode. The original source PNG was not available. The three files are 22,624 + 227,994 + 558,154 = 808,772 bytes. Added image bytes are zero. Withdrawing this entry does not remove the independent Audit sample. The actual ZIP path was exercised separately with a two-scene fixture carrying private PNG text chunks.
