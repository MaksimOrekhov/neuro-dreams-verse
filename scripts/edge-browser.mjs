// Disposable client container, connected only to the isolated browser network.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { planGallery } from "./production-catalog.mjs";
import { checkWeb } from "./production-browser.mjs";
import history from "../app/src/content/published.json" with { type: "json" };

const engines = createRequire(new URL("../app/package.json", import.meta.url))(
  "@playwright/test",
);
const plan = planGallery(history);
const base = "https://ndverse.net/";
function trust(dir) {
  mkdirSync(dir, { recursive: true });
  const run = (...args) =>
    execFileSync("certutil", ["-d", "sql:" + dir, ...args], {
      stdio: "ignore",
    });
  run("-N", "--empty-password");
  run("-A", "-n", "ndv-ci", "-t", "C,,", "-i", process.env.NODE_EXTRA_CA_CERTS);
}
trust("/root/.pki/nssdb");
trust("/root/.local/share/pki/nssdb");

let failed = false;
for (const engine of ["chromium", "firefox", "webkit"]) {
  for (const width of [1440, 390]) {
    const log = (step) => console.log("EDGE_BROWSER", engine, width, step);
    const profile = "/tmp/profile-" + engine + width;
    if (engine === "firefox") trust(profile);
    try {
      log("TLS");
      const violations = [];
      await checkWeb(base, plan, "baseline", "app/public", {
        firefox: engine === "firefox",
        launch: () =>
          engines[engine].launchPersistentContext(profile, {
            acceptDownloads: true,
            viewport: { width, height: 900 },
            hasTouch: width === 390,
            ...(engine === "firefox"
              ? {
                  firefoxUserPrefs: {
                    "network.trr.mode": 5,
                    "browser.helperApps.neverAsk.saveToDisk":
                      "image/webp,image/jpeg",
                  },
                }
              : { isMobile: width === 390 }),
          }),
        prepare: async (page) => {
          page.on("popup", () => log("popup"));
          page.on("download", () => log("download"));
          page.on("pageerror", (e) =>
            log(
              "pageerror " +
                e.name +
                " " +
                e.message.replace(/https?:\S+/g, "[url]").slice(0, 90),
            ),
          );
          page.on("requestfailed", (r) => log("failed " + r.resourceType()));
          await page.exposeFunction("recordCsp", (directive) => {
            violations.push(directive);
            log("csp " + directive);
          });
          await page.addInitScript(() =>
            document.addEventListener("securitypolicyviolation", (e) =>
              window.recordCsp(e.effectiveDirective),
            ),
          );
          const res = await page.goto("http://www.ndverse.net/");
          assert.ok(res.ok() && page.url() === base);
          assert.ok(await page.evaluate(() => isSecureContext));
          await page
            .getByRole("button", { name: "Next artwork", exact: true })
            .click();
          await page.evaluate(() => document.fonts.ready.then(() => true));
          assert.ok(
            await page.evaluate(() =>
              Array.from(document.fonts).some((f) => f.status === "loaded"),
            ),
          );
          assert.equal(page.url(), base);
          log("routes");
          for (const section of ["collections", "wallpapers"]) {
            await page.goto(base + section);
            const heading = page
              .locator("main h1")
              .filter({ hasText: new RegExp(section === "wallpapers" ? "Gallery" : section, "i") });
            await heading.waitFor();
            await page.reload();
            await heading.waitFor();
          }
          const populated = process.env.EXPECT_DESKTOP_MEDIA === "true";
          log(populated ? "Published Desktop" : "Empty Desktop");
          const checkDesktop = async () => {
            if (populated) {
              const image = page.locator(".desktop-page .tile img").first();
              await image.scrollIntoViewIfNeeded();
              await image.evaluate((img) => img.decode());
              assert.match(await image.getAttribute("src"), /desktop\/media\/[a-f0-9]{64}\.png$/);
            } else {
              await page.getByText("The first desktop release will appear here.").waitFor();
              assert.equal(await page.locator(".desktop-page .tile, .scene img, .desktop-page [download]").count(), 0);
            }
          };
          await page.goto(base + "desktop");
          await checkDesktop();
          await page.reload();
          await checkDesktop();
          await page.goto(base + "desktop?view=ndv-missing-artwork");
          await page.getByRole("heading", { name: "Artwork unavailable" }).waitFor();
          await page.getByRole("button", { name: "Back to Desktop" }).click();
          await checkDesktop();
          if (engine === "chromium") {
            await page
              .context()
              .grantPermissions(["clipboard-read", "clipboard-write"], {
                origin: base,
              });
            await page.goto(base + plan.selected.path + "?q=private");
            await page.locator("#app[data-hydrated=true]").waitFor();
            const more = page.locator(".work [data-act=more]");
            if (await more.isVisible()) await more.click();
            await page
              .getByRole("button", { name: "Copy link", exact: true })
              .click();
            await page.waitForFunction(
              async (url) => (await navigator.clipboard.readText()) === url,
              base + plan.selected.path,
            );
          }
          assert.deepEqual(violations, []);
          log("downloads");
        },
      });
      assert.deepEqual(violations, []);
      log("passed");
    } catch (error) {
      failed = true;
      log("failed " + error.name);
      console.error(error.stack);
    }
  }
}
if (failed) process.exitCode = 1;
