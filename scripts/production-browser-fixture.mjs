// Exercise a second edition in a disposable copy. The real ledger and
// original images are never edited, even if the build or the browser fails.
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { checkWeb } from "./production-browser.mjs";
import { planGallery } from "./production-catalog.mjs";
import { fixture, renameEdition } from "./production-catalog-fixture.mjs";
import { scanSite } from "./production-archive.mjs";
import { command } from "./production-command.mjs";

const fromApp = createRequire(new URL("../app/package.json", import.meta.url));
const sharp = fromApp("sharp");
const { preview } = fromApp("vite");
const entries = fixture(2, 5, "synthetic").reverse();
renameEdition(entries[1], "winter-watchers", [
  "holly-archers",
  "holly-archer-returns",
  "the-holly-archer",
]);
await mkdir("app/.e2e-local", { recursive: true });
const cwd = await mkdtemp(resolve("app/.e2e-local/ndv40-"));
const root = join(cwd, "public");
try {
  for (const path of [
    "package.json",
    "src",
    "index.html",
    "landing.html",
    "vite.config.ts",
    "scripts/pages.ts",
    "scripts/receipt.ts",
    "scripts/validateAssets.ts",
    "scripts/social.ts",
    "public",
  ]) {
    await cp(join("app", path), join(cwd, path), {
      recursive: true,
      filter: (src) =>
        !["releases", "published.json"].includes(src.split(/[\\/]/).at(-1)),
    });
  }
  await cp("production/static.mjs", join(cwd, "static.mjs"));
  // The combined build validator also reserves the sample manifest's IDs.
  let id = Number.MAX_SAFE_INTEGER;
  for (const { release, works } of entries) {
    release.number += 100;
    for (const w of works.reverse()) {
      w.id = id;
      id -= 37;
      const data = await sharp({
        create: {
          width: 400,
          height: 800,
          channels: 3,
          background: { r: id % 251, g: 90, b: 150 },
        },
      })
        .webp()
        .toBuffer();
      for (const v of Object.values(w.variants)) {
        const path = join(root, v.url);
        v.bytes = data.length;
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, data);
      }
    }
    release.members = works.map((w) => w.id);
    release.cover = release.members.at(-1);
  }
  entries[1].release.members.push(entries[0].release.cover);
  const plan = planGallery(entries, join(cwd, "desktop", "catalog.json"));
  await writeFile(
    join(cwd, "src/content/published.json"),
    JSON.stringify(entries),
    { flag: "wx" },
  );
  const env = {
    ...process.env,
    VITE_PUBLIC_SITE: "https://ndverse.net/",
    GITHUB_SHA: "fixture",
  };
  await command(
    process.execPath,
    [resolve("app/node_modules/vite/bin/vite.js"), "build", "--mode", "origin"],
    { cwd, env },
  );
  await command(
    process.execPath,
    ["--experimental-strip-types", "static.mjs"],
    { cwd, env },
  );
  await command("tar", ["--format", "ustar", "-cf", "-", "-C", "origin", "."], {
    cwd,
    consume: (stream) => scanSite(stream, { required: plan.required }),
  });
  console.log("Verified winter-watchers production build and streamed archive");
  const server = await preview({
    root: cwd,
    configFile: false,
    appType: "mpa",
    build: { outDir: "origin" },
    preview: { host: "127.0.0.1", port: 0 },
  });
  try {
    await checkWeb(server.resolvedUrls.local[0], plan, "fixture", root, { cleanUrls: false });
    console.log(
      "Verified synthetic two-edition origin, shared membership and legacy copy",
    );
  } finally {
    await server.close();
  }
} finally {
  await rm(cwd, { recursive: true, force: true });
}
