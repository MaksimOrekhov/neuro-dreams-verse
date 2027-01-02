import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";

const apex = "ndverse.net";
const www = "www." + apex;
export function client(opts) {
  return (
    path,
    {
      via = "https",
      name = apex,
      headers = {},
      method = "GET",
      body = "",
      agent = false,
      measure = false,
      keep = false,limit=4*1024*1024,timeout=15000,
      onSocket,
    } = {},
  ) =>
    new Promise((resolve, reject) => {
      const secure = via === "https";
      const socketOptions = {
        host: "127.0.0.1",
        port: opts[via],
        method,
        path,
        agent,
        headers: { Host: name, ...headers },
        timeout,
      };
      if (secure)
        Object.assign(socketOptions, { servername: name, ca: opts.ca });
      const started = performance.now();
      let tcp = 0,
        tls = 0,
        cert;
      const req = (secure ? https : http).request(socketOptions, (res) => {
        const ttfb = performance.now() - started;
        const hash = measure ? undefined : createHash("sha256");
        const chunks = [];
        let bytes = 0;
        res.on("data", (chunk) => {
          bytes += chunk.length;
          hash?.update(chunk);
          if(keep&&bytes<=limit) chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            cert,
            bytes,
            elapsed: performance.now() - started,
            ttfb,
            tls,
            digest: hash?.digest("hex"),
            text: Buffer.concat(chunks).toString(),
          }),
        );
      });
      req.on("socket", (socket) => {
        onSocket?.(socket);
        if (!socket.connecting) return;
        socket.once("connect", () => {
          tcp = performance.now();
        });
        if (secure)
          socket.once("secureConnect", () => {
            tls = performance.now() - tcp;
            if (!measure) cert = socket.getPeerCertificate();
          });
      });
      req.on("error", reject);
      req.setTimeout(timeout, () => req.destroy(Error("Request timeout")));
      req.end(body);
    });
}

export async function assets(request, plan, tag) {
  const hashes = new Map();
  let js, css;
  for (const path of plan.paths) {
    const { text, headers, status } = await request("/" + path, {
      keep: true,
      headers: { "If-Modified-Since": "Fri, 01 Jan 2100 00:00:00 GMT" },
    });
    assert.equal(status, 200, path);
    assert.match(headers["cache-control"], /no-store/);
    assert.ok(
      text.includes('name="ndv-revision" content="' + tag + '"'),
      "Stale HTML",
    );
    for (const [, file] of text.matchAll(
      /(?:src|href)="(?:[./]*)assets\/([^"]+\.(?:css|js))"/g,
    )) {
      const url = "/assets/" + file;
      if (hashes.has(url)) continue;
      if (file.endsWith(".js")) js ??= url;
      else css ??= url;
      const r = await request(url);
      assert.equal(r.status, 200);
      hashes.set(url, r.digest);
    }
  }
  assert.ok(js && css);
  const rev = await request("/revision.json", { keep: true });
  assert.equal(JSON.parse(rev.text).revision, tag);
  return { hashes, js, css };
}
export async function verify(opts, plan, secret) {
  const request = client(opts);
  const path =
    "/" +
    plan.selected.path +
    "?a=1&a=2&b=x%2By%20z&next=https%3A%2F%2Fexample.invalid";
  for (const [via, name] of [
    ["http", apex],
    ["http", www],
    ["https", www],
  ]) {
    for (const suffix of ["/", path, "//example.invalid/else?next=1"]) {
      const result = await request(suffix, {
        via,
        name,
        headers: {
          "X-Forwarded-Host": "example.invalid",
          "X-Forwarded-Proto": "https",
        },
      });
      assert.equal(result.status, 308);
      assert.equal(result.headers.location, "https://" + apex + suffix);
      assert.equal(new URL(result.headers.location).hostname, apex);
    }
  }
  assert.equal((await request(path)).status, 200);
  assert.equal(
    (await request("/", { via: "http", name: "unknown.invalid" })).status,
    421,
  );
  assert.equal(
    (await request("/", { headers: { Host: "unknown.invalid" } })).status,
    421,
  );
  await assert.rejects(request("/", { name: "unknown.invalid" }));
  await assert.rejects(client({ ...opts, ca: [] })("/"));
  console.log("Trusted names and negative trust control passed");
  const catalog = "desktop/catalog.json";
  const manifest = await request("/" + catalog);
  assert.equal(manifest.status, plan.required.includes(catalog) ? 200 : 404);
  for (const name of plan.required.filter((p) => p.startsWith("desktop/media/"))) {
    const png = await request("/" + name);
    assert.equal(png.status, 200);
    assert.equal(png.headers["content-type"], "image/png");
    assert.equal(png.digest, name.slice("desktop/media/".length, -4));
  }
  for (const bad of [
    "api/v1/catalog",
    "api/v1/works/example",
    "api/v1/releases/test",
    "api/v1/auth/login",
    "api/v1/auth/register",
    "api/v1/me",
    "api/v1/me/library",
    "api/v1/author/publications",
    "api/v1/review",
    "media/v1/example.webp",
    "health/live",
    "health/ready",
    "live",
    "debug/pprof/",
    "metrics",
    "admin",
    "config/",
    "docs",
    "openapi.json",
    "swagger",
    "private",
    "review",
    "identity.html",
    ".git/config",
    ".env",
    "data/media",
    "src/main.ts",
    "assets/a.js.map",
    "assets/ndv-neon-passage.webp",
    "assets/original-12345678.webp",
    "desktop/proof.json",
    "desktop/media/original.png",
    "desktop/media/" + "a".repeat(64) + ".webp",
    "api/v1/desktop",
    "src/moonlight/desktop/previews.json",
    "missing",
    "wallpapers/absent/",
    "assets/../api/v1/catalog",
  ]) {
    assert.equal((await request("/" + bad)).status, 404, bad);
  }
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"])
    assert.equal((await request("/", { method })).status, 405);
  const head = await request("/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.bytes, 0);
  assert.equal(
    (
      await request("/", {
        headers: { "Content-Length": 2048 },
        body: "a".repeat(2048),
      })
    ).status,
    413,
  );
  const fake = {
    "X-Forwarded-For": "203.0.113.8",
    "X-Forwarded-Host": "unknown.invalid",
    "X-Forwarded-Proto": "http",
    Forwarded: "for=203.0.113.8",
    "X-Real-IP": "203.0.113.8",
    Authorization: "Bearer " + secret,
    Cookie: "session=" + secret,
  };
  const { headers: h, status } = await request("/?token=" + secret, {
    headers: fake,
  });
  assert.equal(status, 200);
  assert.equal(h.server, undefined);
  assert.equal(h["strict-transport-security"], undefined);
  assert.equal(h["referrer-policy"], "no-referrer");
  assert.equal(h["x-frame-options"], "DENY");
  assert.equal(h["x-content-type-options"], "nosniff");
  assert.match(h["content-security-policy"], /frame-ancestors 'none'/);
  assert.deepEqual(
    h["content-security-policy"].split(";").map((s) => s.trim()).filter((s) => s.startsWith("connect-src ")),
    ["connect-src 'self' blob: https://eu.i.posthog.com/i/v0/e/"],
  );
  assert.match(h["permissions-policy"], /web-share=\(self\)/);
  console.log("Private routes, methods, body cap and headers passed");
  const { js, css, hashes } = await assets(request, plan, "baseline");
  const styles = await Promise.all(
    [...hashes.keys()]
      .filter((k) => k.endsWith(".css"))
      .map((k) => request(k, { keep: true })),
  );
  const style = { text: styles.map((r) => r.text).join(" ") };
  const font = style.text.match(/([\w-]+\.woff2)/)?.[1];
  const page = await request("/" + plan.selected.path, { keep: true });
  const card = new URL(
    page.text.match(/property="og:image" content="([^"]+)"/)[1],
  ).pathname;
  const image = plan.selected.work.variants.download.url.slice(1);
  for (const [file, mime, cache] of [
    ["/", /text\/html/, false],
    ["/revision.json", /application\/json/, false],
    ["/sitemap.xml", /xml/, false],
    ["/robots.txt", /text\/plain/, false],
    [js, /javascript/, true],
    [css, /text\/css/, true],
    ["/assets/" + font, /woff2/, true],
    [card, /image\/jpeg/, true],
    [image, /image\/webp/, true],
  ]) {
    const r = await request(file);
    assert.equal(r.status, 200, file);
    assert.match(r.headers["content-type"], mime);
    assert.match(r.headers["cache-control"], cache ? /immutable/ : /no-store/);
    if (cache) {
      const etag = r.headers.etag;
      assert.ok(etag);
      const hit = await request(file, { headers: { "If-None-Match": etag } });
      assert.equal(hit.status, 304, file);
      assert.equal(hit.bytes, 0);
    }
  }
  for (const format of ["gzip", "zstd"]) {
    for (const file of [js, css, image, card]) {
      const r = await request(file, { headers: { "Accept-Encoding": format } });
      assert.equal(
        r.headers["content-encoding"],
        file === js || file === css ? format : undefined,
        file,
      );
    }
  }
  console.log(
    "MIME, immutable assets, conditional requests and compression passed",
  );
}
