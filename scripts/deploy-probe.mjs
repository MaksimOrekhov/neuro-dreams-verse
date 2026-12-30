import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { validSHA } from "./deploy-release.mjs";
const { chromium } = createRequire(
  new URL("../app/package.json", import.meta.url),
)("@playwright/test");
const base = "https://ndverse.net/";
export async function tab(port, sha, path) {
  assert.ok(
    validSHA(sha) &&
      /^wallpapers\/[a-z0-9-]+\/$/.test(path) &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535,
  );
  const browser = await chromium.launch({
    args: [
      "--host-resolver-rules=MAP ndverse.net 127.0.0.1:" + port,
      "--no-proxy-server",
    ],
  });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(10000);
    await page.route("**/*", (route) =>
      route.request().url().startsWith(base) ? route.continue() : route.abort(),
    );
    for (const section of ["collections", "wallpapers"]) {
      await page.goto(base + section);
      await page
        .locator("main h1")
        .filter({ hasText: new RegExp(section === "wallpapers" ? "Gallery" : section, "i") })
        .waitFor();
    }
    await page.goto(base + path);
    assert.equal(
      await page.locator('meta[name="ndv-revision"]').getAttribute("content"),
      sha,
    );
    const preview = page.locator("#app[data-hydrated=true] #work-preview");
    await preview.waitFor();
    return {
      close: () => browser.close(),
      async exercise() {
        await preview.press("Enter");
        const dialog = page.locator(".editor");
        await dialog.waitFor();
        const [jpg] = await Promise.all([
          page.waitForEvent("download"),
          dialog.locator("[data-act=jpg]").click(),
        ]);
        assert.match(jpg.suggestedFilename(), /\.jpg$/i);
        assert.equal((await readFile(await jpg.path())).readUInt16BE(), 0xffd8);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      },
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
if (process.argv[2] === "--readback") {
  const probe = await tab(443, process.argv[3], process.argv[4]);
  try {
    await probe.exercise();
  } finally {
    await probe.close();
  }
}
