import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { publicCatalog } from "./src/content/publicCatalog.ts";
import history from "./src/content/published.json" with { type: "json" };

// Copy only the live edition's variants. The validation input includes retired works.
const site = process.env.VITE_PUBLIC_SITE;
if (site !== "https://ndverse.net/")
  throw Error("Unexpected production origin");
const { works, releases } = publicCatalog(history);
for (const name of await readdir("dist/assets", { recursive: true })) {
  if (name.endsWith(".webp")) throw Error("Unexpected bundled Desktop preview");
}
await mkdir("origin");
for (const path of [
  "assets",
  "collections",
  "wallpapers",
  "social",
  "brand",
  "devices.json",
  "moonlit-valley.webp",
  "notices.txt",
  "sitemap.xml",
  "robots.txt",
  "revision.json",
  ...works.flatMap((w) => Object.values(w.variants).map((v) => v.url)),
])
  await cp("dist/" + path, "origin/" + path, { recursive: true });

const latest = await readFile(
  "dist/collections/" + releases.at(-1).slug + "/index.html",
  "utf8",
);
const image = latest.match(/property="og:image" content="([^"]+)"/)[1];
const html = await readFile("dist/index.html", "utf8");
const title = html.match(/<title>(.+?)<\/title>/)[1];
const description = html.match(/name="description"\s+content="([^"]+)"/)[1];
const meta = [
  '<link rel="canonical" href="' + site + '">',
  '<meta property="og:url" content="' + site + '">',
  '<meta property="og:type" content="website">',
  '<meta name="twitter:card" content="summary_large_image">',
];
for (const [key, value] of Object.entries({ title, description, image })) {
  meta.push('<meta property="og:' + key + '" content="' + value + '">');
  meta.push('<meta name="twitter:' + key + '" content="' + value + '">');
}
await writeFile(
  "origin/index.html",
  html.replace("<head>", '<head><base href="/">').replace("</head>", meta.join("\n") + "\n</head>"),
);

// Vite already validates the transfer. Recheck the emitted public projection
// and copy only referenced objects, never the Studio workspace or previews.
if (process.env.VITE_CATALOG_MODE === "static") {
  const { existsSync } = await import("node:fs");
  if (existsSync("desktop/catalog.json")) {
    const { repository, files, publicFile } = await import("./scripts/desktop-public.mjs");
    const { snapshot } = await repository("desktop");
    const expected = JSON.stringify(snapshot);
    if ((await readFile("dist/desktop/catalog.json", "utf8")) !== expected)
      throw Error("Unexpected Desktop projection");
    await mkdir("origin/desktop/media", { recursive: true });
    await writeFile("origin/desktop/catalog.json", expected);
    const copied = new Set();
    for (const file of snapshot.editions.flatMap(files)) {
      if (copied.has(file.path)) continue;
      await writeFile("origin/desktop/" + file.path, await publicFile("dist/desktop", file));
      copied.add(file.path);
    }
  }
}
