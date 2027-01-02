import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { validateEditorial } from "../app/src/content/editorial.ts";
import { validateManifest } from "../app/src/content/schema.ts";
import { publicCatalog } from "../app/src/content/publicCatalog.ts";
import { wallpaperPath, collectionPath } from "../app/src/publicLinks.ts";
import { retiredRelease, retiredWork } from "./production-exclusions.mjs";

// Only content-addressed PNGs referenced by the checked-in Desktop snapshot
// can extend the tar allowlist. The build revalidates the image bytes separately.
export function desktopInventory(snapshot) {
  assert.equal(snapshot.schemaVersion, 1);
  const paths = new Set(["desktop/catalog.json"]);
  for (const edition of snapshot.editions) {
    for (const work of edition.works) {
      for (const file of [work.thumb, work.preview, ...Object.values(work.downloads)]) {
        assert.match(file.sha256, /^[0-9a-f]{64}$/);
        assert.equal(file.path, "media/" + file.sha256 + ".png");
        paths.add("desktop/" + file.path);
      }
    }
  }
  return [...paths];
}

const desktop = new URL("../app/desktop/catalog.json", import.meta.url);

// Check the projection against the publication ledger, independently of the
// sample manifest. A shared work belongs to its first edition exactly once.
export function planGallery(history, catalogPath = desktop) {
  validateEditorial(history);
  const editions = history.filter((e) => e.release.id !== retiredRelease);
  const gallery = publicCatalog(history);
  validateManifest(gallery);
  assert.deepEqual(
    gallery.releases,
    editions.map((e) => e.release),
  );
  assert.deepEqual(
    gallery.works,
    editions.flatMap((e) => e.works),
  );
  const { works, releases } = gallery;
  const retired = new Set(
    history
      .filter((e) => e.release.id === retiredRelease)
      .flatMap((e) => e.works.map((w) => w.id)),
  );
  for (const w of works) {
    assert.ok(!retired.has(w.id) && w.slug !== retiredWork);
    for (const file of Object.values(w.variants))
      assert.ok(file.url.startsWith("./releases/"));
  }
  const collections = releases.map((release) => ({
    path: collectionPath(release.slug),
    release,
  }));
  const wallpapers = works.map((work) => ({
    path: wallpaperPath(work.slug),
    work,
  }));
  // A stable real choice across reordering. Zero is a valid work ID.
  const selected = wallpapers.reduce((a, b) => (a.work.id < b.work.id ? a : b));
  const pages = [...collections, ...wallpapers];
  const paths = ["", ...pages.map((p) => p.path)];
  const required = [
    ...(existsSync(catalogPath) ? desktopInventory(JSON.parse(readFileSync(catalogPath, "utf8"))) : []),
    "revision.json",
    "robots.txt",
    "sitemap.xml",
    "devices.json",
    ...["apple-touch-icon.png", "apple-touch-icon.svg", "compact.svg", "favicon.svg",
      "horizontal.svg", "monochrome.svg", "primary.svg", "small.svg", "inverse.svg", "app.png", "app-large.png", "symbol.svg"].map(file=>"brand/"+file),
    "moonlit-valley.webp",
    "notices.txt",
    "assets/licenses.md",
    ...paths.map((p) => p + "index.html"),
    ...works.flatMap((w) =>
      Object.values(w.variants).map((v) => v.url.slice(2)),
    ),
  ];
  return { editions, works, releases, pages, paths, selected, required };
}

// Same representation on the host and inside the disposable API probe.
export function projection({ works, releases }, hashes) {
  return JSON.stringify([
    releases.map((r) => [r.id, r.slug, r.title, r.cover, r.members]),
    works.map((w) => [w.id, w.slug, w.title, hashes[w.id]]),
  ]);
}
