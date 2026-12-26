import test from "node:test";
import assert from "node:assert/strict";
import { planGallery, projection } from "./production-catalog.mjs";
import { manifest as demos } from "../app/src/content/manifest.ts";
import { publicCatalog } from "../app/src/content/publicCatalog.ts";

function fixture(count, total, prefix = "edition") {
  let index = 0;
  return Array.from({ length: count }, (_, i) => {
    const id = prefix + "-" + i;
    const meta = { theme: "Myth", publishedAt: "2026-01-02" };
    const works = Array.from(
      { length: Math.floor(total / count) + (i < total % count ? 1 : 0) },
      () => {
        const n = index++;
        const slug = prefix + "-art-" + n;
        const variants = Object.fromEntries(
          ["thumb", "preview", "download"].map((role) => [
            role,
            {
              url: "./releases/" + id + "/" + slug + "-v1-" + role + ".webp",
              version: 1,
              width: 400,
              height: 800,
              format: "webp",
              bytes: 100,
            },
          ]),
        );
        return {
          ...meta,
          id: n === 0 ? 0 : n === 1 ? Number.MAX_SAFE_INTEGER : n * 37 + 7,
          slug,
          title: "Image " + prefix + " " + n,
          alt: "Illustration",
          tags: ["Illustration"],
          tint: "#abcdef",
          portrait: "50% 50%",
          landscape: "50% 50%",
          palette: ["Red"],
          hair: "Silver",
          light: "Soft",
          variants,
        };
      },
    );
    const members = works.map((w) => w.id);
    return {
      release: {
        ...meta,
        id,
        slug: id,
        title: "Collection " + prefix + " " + i,
        description: "Illustrations",
        number: i + 1,
        cover: members.at(-1),
        members,
        swatches: ["#abc123"],
      },
      works,
    };
  });
}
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
  retired.release.id = retired.release.slug = "winter-watch";
  retired.release.number = 9;
  retired.release.cover = 999;
  retired.release.members = [999];
  retired.works[0].id = 999;
  for (const v of Object.values(retired.works[0].variants))
    v.url = v.url.replace("/winter-0/", "/winter-watch/");
  verify([retired, ...entries], 2, 3);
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
  const altered = publicCatalog(entries);
  altered.works[0].id = -1;
  assert.throws(() => planGallery(entries));
});
