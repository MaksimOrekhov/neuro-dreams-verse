import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { receipt } from "../app/scripts/receipt.ts";

const { chromium } = createRequire(
  new URL("../app/package.json", import.meta.url),
)("@playwright/test");
export const original = (variant, root = "app/public") =>
  readFile(join(root, variant.url));

export async function checkWeb(
  base,
  { works, editions, paths, pages, selected },
  tag,
  root = "app/public",
  { launch = () => chromium.launch(), prepare, firefox = false, catalogApi = false, cleanUrls = !catalogApi } = {},
) {
  const app = cleanUrls ? base : base + "#/";
  const site = "https://ndverse.net/";
  const get = async (path) => {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    return response;
  };
  assert.deepEqual(await (await get("revision.json")).json(), {
    revision: tag,
    releases: editions.map((e) => receipt(e, root)),
  });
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
          await original(variant, root),
        ),
      );
    }
  for (const path of [
    "audit/",
    "design-system/",
    "identity.html",
    "art0.webp",
    ...(catalogApi ? [] : ["api/v1/catalog"]),
    ".env",
    "src/main.ts",
  ]) {
    assert.equal((await fetch(base + path)).status, 404);
  }

  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("response", (r) => {
      if (!r.ok() && r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]);
    });
    if (prepare) await prepare(page);
    if (prepare) {
      // The isolated HTTPS client only has an internal bridge. Preserve
      // actual HTTP cache, blob downloads and native browser network behavior.
      page.on("request", (r) => {
        if (/^https?:/.test(r.url()) && !r.url().startsWith(base))
          errors.push("external");
      });
    } else {
      await page.route("**/*", (route) =>
        route.request().url().startsWith(base)
          ? route.continue()
          : route.abort(),
      );
    }
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", {
        value: (data) => sessionStorage.setItem("shared", data.url),
      });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: (url) => sessionStorage.setItem("copied", url) },
      });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    async function checkSharing(path) {
      await page.evaluate(() => {
        sessionStorage.removeItem("shared");
        sessionStorage.removeItem("copied");
      });
      for (const action of ["Share", "Copy link"]) {
        const more = page.locator(".work [data-act=more]");
        if (await more.isVisible()) await more.click();
        await button(action).click();
        await page.locator(".more[open]").waitFor({ state: "hidden" });
      }
      assert.deepEqual(
        await page.evaluate(() => [
          sessionStorage.shared,
          sessionStorage.copied,
        ]),
        [site + path, site + path],
      );
    }
    for (const { path, work, release } of pages) {
      await page.goto(base + path + "?q=private");
      await page.locator("#app[data-hydrated=true]").waitFor();
      await page.reload();
      await page.locator("#app[data-hydrated=true]").waitFor();
      await checkSharing(path);
      if (release) {
        await page.goto(app + "collections/" + release.slug);
        await button("Share").waitFor();
        await page.reload();
        await checkSharing(path);
        continue;
      }
      const downloads = [
        page
          .waitForEvent("download")
          .then(async (file) => readFile(await file.path())),
      ];
      // As in the gallery WebP test, Firefox can open the saved file in
      // a tab. Both paths must return the actual byte-identical download.
      if (firefox)
        downloads.push(
          page.waitForEvent("popup").then(async (tab) => {
            await tab.waitForURL(
              (u) => u.protocol === "file:" && u.pathname.endsWith(".webp"),
            );
            const bytes = await readFile(new URL(tab.url()));
            await tab.close();
            await page.bringToFront();
            return bytes;
          }),
        );
      await page.locator(".work [data-act=download]").click();
      const [file] = await Promise.all([
        Promise.race(downloads),
        page.locator("dialog[open] [data-act=webp]").click(),
      ]);
      assert.ok(file.equals(await original(work.variants.download, root)));
      // Firefox may still be tracking the external saved-file navigation.
      // Begin the keyboard preview from a fresh, fully hydrated page.
      if (firefox) await page.reload();
      await page.locator("#app[data-hydrated=true] #work-preview").press("Enter", { noWaitAfter: firefox });
      await page.locator(".editor").waitFor();
      const [jpg] = await Promise.all([
        page.waitForEvent("download"),
        page.locator(".editor [data-act=jpg]").click(),
      ]);
      assert.match(jpg.suggestedFilename(), /\.jpg$/i);
      assert.equal((await readFile(await jpg.path())).readUInt16BE(), 0xffd8);
    }
    await page.goto(app + "wallpapers?art=" + selected.work.slug);
    await button("Copy wallpaper link").waitFor();
    if (cleanUrls) assert.equal(page.url(), base + "preview/" + selected.work.slug);
    await page.reload();
    await page.evaluate(() => sessionStorage.removeItem("copied"));
    await button("Copy wallpaper link").click();
    assert.equal(
      await page.evaluate(() => sessionStorage.copied),
      site + selected.path,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
