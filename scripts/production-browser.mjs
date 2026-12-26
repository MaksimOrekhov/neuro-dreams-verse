import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { publicCatalog } from "../app/src/content/publicCatalog.ts";
import history from "../app/src/content/published.json" with { type: "json" };

const { chromium } = createRequire(
  new URL("../app/package.json", import.meta.url),
)("@playwright/test");
export const { works, releases } = publicCatalog(history);
export const original = (variant) =>
  readFile(new URL("../app/public/" + variant.url, import.meta.url));

export async function checkWeb(base) {
  const site = "https://ndverse.net/";
  const paths = [
    "",
    ...releases.map((r) => "collections/" + r.slug + "/"),
    ...works.map((w) => "wallpapers/" + w.slug + "/"),
  ];
  const get = async (path) => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    return response;
  };
  assert.equal(works.length, 4);
  assert.equal(releases[0].title, "Steel, Flame and Sunlight");
  assert.ok(
    (await (await get("robots.txt")).text()).includes(site + "sitemap.xml"),
  );
  const xml = await (await get("sitemap.xml")).text();
  assert.deepEqual(
    [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]).sort(),
    paths.map((path) => site + path).sort(),
  );
  for (const path of paths) {
    const html = await (await get(path)).text();
    for (const tag of [
      'rel="canonical" href="',
      'property="og:url" content="',
    ]) {
      assert.ok(html.includes(tag + site + path + '"'));
    }
    assert.ok(
      html.includes('name="twitter:card" content="summary_large_image"'),
    );
    const image = html.match(/property="og:image" content="([^"]+)"/)[1];
    assert.ok(image.startsWith(site + "social/"));
    assert.ok(html.includes('name="twitter:image" content="' + image + '"'));
    assert.equal(
      (await get(image.slice(site.length))).headers.get("content-type"),
      "image/jpeg",
    );
  }
  for (const work of works)
    for (const variant of Object.values(work.variants)) {
      const response = await get(variant.url);
      assert.ok(
        Buffer.from(await response.arrayBuffer()).equals(
          await original(variant),
        ),
      );
    }
  for (const path of [
    "audit/",
    "design-system/",
    "identity.html",
    "art0.webp",
    "api/v1/catalog",
    ".env",
    "src/main.ts",
  ]) {
    assert.equal((await fetch(base + path)).status, 404);
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("response", (r) => {
      if (!r.ok() && r.status() >= 400) errors.push(r.status());
    });
    await page.route("**/*", (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", {
        value: (data) => sessionStorage.setItem("shared", data.url),
      });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: (url) => sessionStorage.setItem("copied", url) },
      });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    for (const path of paths.slice(1)) {
      await page.goto(base + path + "?q=private");
      await page.reload();
      await button("Share").click();
      await button("Copy link").click();
      assert.deepEqual(
        await page.evaluate(() => [
          sessionStorage.shared,
          sessionStorage.copied,
        ]),
        [site + path, site + path],
      );
      if (path.startsWith("collections/")) continue;
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.locator("button.download").click(),
      ]);
      const work = works.find((w) => path === "wallpapers/" + w.slug + "/");
      assert.ok(
        (await readFile(await file.path())).equals(
          await original(work.variants.download),
        ),
      );
      await button("Preview").press("Enter");
      const [jpg] = await Promise.all([
        page.waitForEvent("download"),
        page.locator("dialog .primary").click(),
      ]);
      assert.match(jpg.suggestedFilename(), /\.jpg$/i);
      assert.equal((await readFile(await jpg.path())).readUInt16BE(), 0xffd8);
    }
    await page.goto(base + "#/wallpapers?art=" + works[0].slug);
    await page.reload();
    await button("Copy wallpaper link").click();
    assert.equal(
      await page.evaluate(() => sessionStorage.copied),
      site + paths[2],
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
