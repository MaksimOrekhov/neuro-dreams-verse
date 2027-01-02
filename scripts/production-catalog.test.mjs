import test from "node:test";
import assert from "node:assert/strict";
import { desktopInventory, planGallery, projection } from "./production-catalog.mjs";
import { manifest as demos } from "../app/src/content/manifest.ts";

import { fixture, renameEdition } from "./production-catalog-fixture.mjs";

function verify(entries, n, m) {
  const { works, releases, pages, paths, selected, required } =
    planGallery(entries);
  assert.equal(works.length, m);
  assert.equal(releases.length, n);
  assert.equal(pages.length, n + m);
  assert.equal(new Set(paths).size, n + m + 1);
  assert.equal(selected.path, "wallpapers/" + selected.work.slug + "/");
  assert.ok(works.includes(selected.work));
  for (const { release, work, path } of pages) {
    assert.equal(
      path,
      work
        ? "wallpapers/" + work.slug + "/"
        : "collections/" + release.slug + "/",
    );
    assert.ok(required.includes(path + "index.html"));
    if (work)
      for (const v of Object.values(work.variants))
        assert.ok(required.includes(v.url.slice(2)));
  }
  assert.ok(!works.some((w) => w.id === 10002));
  assert.deepEqual(
    JSON.parse(projection({ works, releases }, {}))[1].map((row) => row[0]),
    works.map((w) => w.id),
  );
  return selected.work.id;
}
for (const [n, m] of [
  [1, 1],
  [1, 4],
  [2, 5],
  [5, 20],
  [10, 100],
]) {
  test(n + " collections, " + m + " works, no legacy ID", () => {
    const entries = fixture(n, m);
    assert.equal(verify(entries, n, m), 0);
    if (m > 1)
      assert.ok(
        planGallery(entries).works.some(
          (w) => w.id === Number.MAX_SAFE_INTEGER,
        ),
      );
  });
}
test("permutations, renamed editions and sparse identifiers", () => {
  const entries = fixture(3, 8, "other").reverse();
  for (const entry of entries) {
    entry.works.reverse();
    entry.release.members.reverse();
  }
  assert.equal(verify(entries, 3, 8), 0);
  const sparse = fixture(1, 1);
  const work = sparse[0].works[0];
  work.id = Number.MAX_SAFE_INTEGER;
  sparse[0].release.members = [work.id];
  sparse[0].release.cover = work.id;
  assert.equal(verify(sparse, 1, 1), work.id);
});
test("shared work is counted once even when reused as a cover", () => {
  const entries = fixture(2, 5);
  const next = entries[1].release;
  next.members.unshift(0);
  next.cover = 0;
  verify(entries, 2, 5);
});
test("retired editions are absent, empty and malformed sources fail closed", () => {
  const entries = fixture(2, 3);
  const retired = fixture(1, 1, "winter")[0];
  renameEdition(retired, "winter-watch", ["holly-archer"]);
  retired.release.number = 9;
  retired.release.cover = 999;
  retired.release.members = [999];
  retired.works[0].id = 999;
  verify([retired, ...entries], 2, 3);
  const republished = fixture(1, 1);
  renameEdition(republished[0], "winter-watchers", ["holly-archer"]);
  assert.throws(() => planGallery(republished));
  for (const invalid of [
    [],
    [retired],
    null,
    [{}],
    entries.concat(entries),
    [{ release: demos.releases[0], works: demos.works }],
  ])
    assert.throws(() => planGallery(invalid));
  const bad = fixture(1, 1);
  bad[0].release.cover = 777;
  assert.throws(() => planGallery(bad));
  const duplicate = fixture(1, 2);
  duplicate[0].works[1].slug = duplicate[0].works[0].slug;
  assert.throws(() => planGallery(duplicate));
  const missing = fixture(1, 1);
  missing[0].works[0].variants.download.url = "./art0.webp";
  assert.throws(() => planGallery(missing));
  const invalidId = fixture(1, 1);
  invalidId[0].works[0].id = -1;
  invalidId[0].release.cover = -1;
  invalidId[0].release.members = [-1];
  assert.throws(() => planGallery(invalidId));
});

test("Desktop inventory allows only referenced content-addressed PNGs", () => {
  const sha256 = "a".repeat(64);
  const file = { sha256, path: "media/" + sha256 + ".png" };
  const work = { thumb: file, preview: file, downloads: { fullHd: file, qhd: file } };
  const snapshot = { schemaVersion: 1, editions: [] };
  assert.deepEqual(desktopInventory(snapshot), ["desktop/catalog.json"]);
  snapshot.editions.push({ works: [work] });
  assert.deepEqual(desktopInventory(snapshot), ["desktop/catalog.json", "desktop/" + file.path]);
  work.thumb = { ...file, path: "../original.png" };
  assert.throws(() => desktopInventory(snapshot));
  work.thumb = { ...file, sha256: "b".repeat(64) };
  assert.throws(() => desktopInventory(snapshot));
});

test("each build uses only the Desktop catalog in its own workspace", async (t) => {
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "ndv-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "catalog.json");
  const entries = fixture(2, 5);
  const planned = () => planGallery(entries, path).required.filter((p) => p.startsWith("desktop/"));
  assert.deepEqual(planned(), []);
  await writeFile(path, JSON.stringify({ schemaVersion: 1, editions: [] }));
  assert.deepEqual(planned(), ["desktop/catalog.json"]);
  assert.deepEqual(planGallery(entries, join(root, "other.json")).required.filter((p) => p.startsWith("desktop/")), []);
});
