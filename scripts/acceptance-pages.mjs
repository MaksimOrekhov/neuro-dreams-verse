// Run from app immediately after the static build. Reject unaccounted public files.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { live } from "../app/src/content/live.ts";
import { publicEditions } from "../app/src/content/publicCatalog.ts";
import history from "../app/src/content/published.json" with { type: "json" };
import { receipt } from "../app/scripts/receipt.ts";

import { existsSync } from "node:fs";
import { ledger, inspectTree } from "../app/scripts/studio-desktop.mjs";
import { files } from "../app/scripts/desktop-public.mjs";

const desktop = new Map();
const catalog = "desktop/catalog.json";
const { pinned } = ledger(process.cwd(), "HEAD");
await inspectTree("desktop", pinned);
if (existsSync(catalog) && process.env.NDV_DESKTOP_PREVIEW === "true") {
  desktop.set(catalog, Buffer.from(JSON.stringify(pinned)));
  for (const file of pinned.editions.flatMap(files)) desktop.set("desktop/" + file.path, file);
}
const previews = new Map();
if (!desktop.size && process.env.NDV_DESKTOP_PREVIEW === "true") {
  const entries = JSON.parse(await readFile("src/moonlight/desktop/previews.json", "utf8"));
  for (const {slug, sha256} of entries) previews.set(slug, sha256);
  assert.equal(previews.size, 13);
}
const copies = new Set(["logo.svg", "notices.txt", "moonlit-valley.webp", "seal.svg", "devices.json",
  ...["apple-touch-icon.png", "apple-touch-icon.svg", "compact.svg", "favicon.svg",
    "horizontal.svg", "monochrome.svg", "symbol-mono.svg", "symbol.svg"].map(file=>"brand/"+file)]);
for (const work of live.works)
  for (const variant of Object.values(work.variants))
    copies.add(variant.url.replace(/^\.\//, ""));
const generated = new Set([
  "index.html",
  "sitemap.xml",
  "revision.json",
  "assets/licenses.md",
]);
const site = process.env.VITE_PUBLIC_SITE || "https://maksimorekhov.github.io/neuro-dreams-verse/";
if (new URL(site).pathname === "/") generated.add("robots.txt");
const urls = [site];
const titles = new Set();
for (const {release, works} of publicEditions(history)) {
  for (const item of [release, ...works]) {
    const path = (item === release ? "collections/" : "wallpapers/") + item.slug + "/";
    const file = path + "index.html";
    generated.add(file);
    urls.push(site + path);
    const html = await readFile(join("dist", file), "utf8");
    const title = html.match(/<title>(.+?)<\/title>/)?.[1];
    assert.ok(title && !titles.has(title));
    titles.add(title);
    assert.ok(html.includes('rel="canonical" href="' + site + path + '"'));
    assert.ok(html.includes("<h1") && html.includes(item.title));
    assert.doesNotMatch(html, /prompt|seed|workflow|file:\/\/|localhost|[A-Z]:\\/i);
    const image = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    assert.ok(image.startsWith(site));
    const name = image.slice(site.length);
    assert.match(name, /^social\/[a-z0-9-]+\.jpg$/);
    const jpg = await readFile(join("dist", name));
    assert.equal(name, "social/" + path.replaceAll("/", "-") + createHash("sha256").update(jpg).digest("hex").slice(0,16) + ".jpg");
    generated.add(name);
  }
}
const xml = await readFile("dist/sitemap.xml", "utf8");
assert.deepEqual([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]).sort(), urls.sort());
async function scan(dir = "") {
  for (const entry of await readdir(join("dist", dir), {
    withFileTypes: true,
  })) {
    const file = dir + entry.name;
    if (entry.isDirectory()) {
      if (desktop.size && ["desktop", "desktop/media"].includes(file)) {
        await scan(file + "/");
        continue;
      }
      assert.match(
        file,
        /^(assets|brand|media|social|(?:collections|wallpapers|releases)(?:\/[a-z0-9-]+)?)$/,
      );
      await scan(file + "/");
      continue;
    }
    assert.ok(entry.isFile(), file);
    const bytes = await readFile(join("dist", file));
    if (desktop.has(file)) {
      const expected = desktop.get(file);
      if (file === catalog) assert.deepEqual(bytes, expected);
      else {
        assert.equal(bytes.length, expected.bytes);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.sha256);
      }
      desktop.delete(file);
      continue;
    }
    if (copies.delete(file)) {
      assert.ok(bytes.equals(await readFile(join("public", file))), file);
      continue;
    }
    const sample = file.match(/^assets\/ndv-([a-z0-9-]+)-[\w-]{8}\.webp$/);
    if (sample) {
      assert.equal(createHash("sha256").update(bytes).digest("hex"), previews.get(sample[1]), file);
      previews.delete(sample[1]);
    } else if (!generated.delete(file))
      assert.match(file, /^assets\/[\w.-]+-[\w-]{8}\.(css|js|woff2)$/);
    assert.ok(
      !/\/api\/v1|ndv\.public|APPROVE-TEST-|Review Studio|Motion Gallery|Blue Finch|ndv_ci|PGPASSWORD|postgres(?:ql)?:\/\/|BEGIN [\w ]*PRIVATE KEY|github_pat_|ghp_[A-Za-z0-9]{36}|NDV_PRIVATE_CANARY/.test(
        bytes.toString(),
      ),
      "Unexpected private or API marker in " + file,
    );
  }
}
await scan();
assert.equal(desktop.size + previews.size + copies.size + generated.size, 0);
assert.deepEqual(JSON.parse(await readFile("dist/revision.json", "utf8")), {
  revision: process.env.GITHUB_SHA || "local",
  releases: publicEditions(history).map((e) => receipt(e, "public")),
});
console.log(
  "Verified static asset inventory, public receipts and private markers",
);
