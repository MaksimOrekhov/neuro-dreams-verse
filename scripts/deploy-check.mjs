import { Agent } from "node:https";
import assert from "node:assert/strict";
import { client } from "./edge-http.mjs";

import { setTimeout as delay } from "node:timers/promises";
export const selected = (m) =>
  Object.keys(m.site.files)
    .find((k) => k.startsWith("wallpapers/") && k.endsWith("/index.html"))
    .slice(0, -10);
export async function ready(opts, sha, attempts = 40) {
  const get = client(opts);
  for (let n = 0; n < attempts; n++) {
    try {
      const r = await get("/revision.json", { keep: true });
      if (r.status === 200 && JSON.parse(r.text).revision === sha) return get;
    } catch {}
    await delay(250);
  }
  throw Error("HTTPS revision unavailable");
}
export async function readback(opts, m, attempts) {
  const request = await ready(opts, m.sha, attempts);
  const agent = new Agent({ keepAlive: true, maxSockets: 2 });
  const get = (path, params) => request(path, { ...params, agent });
  try {
    const site = "https://ndverse.net/";
    const urls = [];
    const { files } = m.site;
    for (const [key, digest] of Object.entries(files)) {
      const path = key.replace(/(^|\/)index\.html$/, "$1");
      const r = await get("/" + path, { keep: key.endsWith(".html") });
      assert.equal(r.status, 200, key);
      assert.equal(r.digest, digest, key);
      if (!key.endsWith(".html")) continue;
      const url = site + path;
      urls.push(url);
      assert.ok(r.text.includes('name="ndv-revision" content="' + m.sha + '"'));
      assert.ok(r.text.includes('rel="canonical" href="' + url + '"'));
      assert.ok(r.text.includes('property="og:url" content="' + url + '"'));
      assert.ok(
        r.text.includes('name="twitter:card" content="summary_large_image"'),
      );
      const image = r.text.match(/property="og:image" content="([^"]+)"/)[1];
      assert.ok(
        image.startsWith(site + "social/") && files[image.slice(site.length)],
      );
      assert.ok(
        r.text.includes('name="twitter:image" content="' + image + '"'),
      );
    }
    const xml = (
      await get("/sitemap.xml", { keep: true, limit: 32 * 1024 ** 2 })
    ).text;
    assert.deepEqual(
      [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((x) => x[1]).sort(),
      urls.sort(),
    );
    assert.ok(
      (await get("/robots.txt", { keep: true })).text.includes(
        site + "sitemap.xml",
      ),
    );
    for (const path of [
      "missing",
      "api/v1/catalog",
      "api/v1/me",
      "api/v1/review",
      "api/v1/author/publications",
      "health/ready",
      "media/v1/private.webp",
      ".env",
      "metrics",
    ])
      assert.equal((await get("/" + path)).status, 404);
  } finally {
    agent.destroy();
  }
}
