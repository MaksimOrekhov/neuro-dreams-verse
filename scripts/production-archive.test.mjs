import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import previews from "../app/src/moonlight/desktop/previews.json" with { type: "json" };
import { fileURLToPath } from "node:url";
import { scanSite } from "./production-archive.mjs";
import { command, collect, Failed } from "./production-command.mjs";
import { fixture, header } from "./production-archive-fixture.mjs";
import { localDocker } from "./acceptance-docker.mjs";
import {
  fixture as catalog,
  renameEdition,
} from "./production-catalog-fixture.mjs";
import { planGallery } from "./production-catalog.mjs";

const end = Buffer.alloc(1024);
const entry = (name, body, type = "0") => {
  const data = Buffer.from(body);
  return Buffer.concat([
    header(name, data.length, type),
    data,
    Buffer.alloc((512 - (data.length % 512)) % 512),
  ]);
};
const revision = entry("revision.json", "{}");
const chunks = (data, n) =>
  (function* () {
    for (let i = 0; i < data.length; i += n) yield data.subarray(i, i + n);
  })();
const asset = "assets/item-12345678.js";
const token = "synthetic-" + "a".repeat(55);
const hash = "0123456789abcdef";

test("static Desktop accepts exactly the approved previews, including split tar entries", async () => {
  const files = [];
  for (const { slug } of previews) {
    const file = "ndv-" + slug;
    const source = new URL(
      "../app/src/moonlight/desktop/previews/" + file + ".webp",
      import.meta.url,
    );
    files.push(entry("./assets/" + file + "-aB_4-678.webp", await readFile(source)));
  }
  const stream = chunks(Buffer.concat([revision, ...files, end]), 777);
  assert.equal(await scanSite(stream), 14);
  // Deployment verifies the entire sealed inventory again before activation.
  const required = previews.map(({ slug }) => "assets/ndv-" + slug + "-aB_4-678.webp");
  assert.equal(await scanSite([revision, ...files, end], { required }), 14);
  for (const bad of [
    files.slice(1),
    [...files, files[0]],
    [entry("assets/ndv-unlisted-12345678.webp", "extra")],
    [entry("assets/ndv-neon-passage-12345678.webp", "changed")],
    [entry("assets/ndv-neon-passage.webp", "unversioned")],
  ]) {
    await assert.rejects(scanSite([revision, ...bad, end]), /Desktop preview/);
  }
  await assert.rejects(
    scanSite([revision, entry("assets/ndv-neon-passage-12345678.webp", ""), end]),
    /Invalid or incomplete/,
  );
});

test("catalog, paths and text accept whole slugs sharing pilot substrings", async () => {
  for (const slug of [
    "winter-guardians",
    "winter-watchers",
    "winter-watch-returns",
    "the-winter-watch",
    "winter-watching",
    "holly-archers",
    "holly-archer-returns",
    "the-holly-archer",
    "holly-archer-v1-thumb",
    "winter-watch-0123456789abcdef",
    "the-holly-archer" + "-era".repeat(11),
  ]) {
    const entries = catalog(1, 1);
    renameEdition(entries[0], slug, [slug]);
    const { required, pages, paths, works } = planGallery(entries);
    const cards = pages.map(
      ({ path }) => "social/" + path.replaceAll("/", "-") + hash + ".jpg",
    );
    const refs = [
      slug,
      ...paths,
      ...cards,
      ...Object.values(works[0].variants).map((v) => v.url),
    ];
    const records = [];
    for (const name of [...required, ...cards, asset]) {
      const body = /\.(webp|jpg)$/.test(name)
        ? Buffer.from([255, 0, 254])
        : name.endsWith(".html")
          ? refs.map((r) => '<a href="' + r + '">').join("")
          : JSON.stringify(refs);
      if (name.length > 100)
        records.push(entry("././@LongLink", name + "\0", "L"));
      records.push(entry(name.slice(0, 100), body));
    }
    // Single bytes make both sides of each apparent match chunk boundaries.
    const stream = chunks(Buffer.concat([...records, end]), 1);
    assert.equal(
      await scanSite(stream, { required }),
      required.length + cards.length + 1,
      slug,
    );
  }
});

test("pilot pages, nested directories, variants and social cards stay excluded even if listed", async () => {
  for (const name of [
    "collections/winter-watch/index.html",
    "wallpapers/holly-archer/index.html",
    "releases/winter-watch/other-v1-download.webp",
    "nested/holly-archer/index.html",
    "nested/winter-watch/index.html",
    "nested/holly-archer.webp",
    ...["thumb", "preview", "download"].map(
      (role) => "media/holly-archer-v1-" + role + ".webp",
    ),
    "releases/new/holly-archer-v27-download.webp",
    "social/collections-winter-watch-" + hash + ".jpg",
    "social/wallpapers-holly-archer-" + hash + ".jpg",
    "assets/holly-archer-12345678.js",
    "art0.webp",
  ]) {
    await assert.rejects(
      scanSite([revision, entry(name, "content"), end], { required: [name] }),
      /Forbidden static path/,
      name,
    );
    for (const file of ["index.html", asset, "revision.json"]) {
      const body = JSON.stringify({
        url: "https://ndverse.net/" + name + "?v=2#link",
      });
      const bytes = Buffer.concat([
        ...(file === "revision.json" ? [] : [revision]),
        entry(file, body),
        end,
      ]);
      await assert.rejects(
        scanSite(chunks(bytes, 2), { required: [file] }),
        /Forbidden marker/,
        file + " " + name,
      );
    }
  }
  for (const slug of ["winter-watch", "holly-archer"])
    await assert.rejects(
      scanSite([revision, header("nested/" + slug + "/", 0, "5"), end]),
      /Forbidden static path/,
    );
});

test("only the JS exclusion comparison can mention the exact pilot ID", async () => {
  const guard = 'e.filter(({release:t})=>t.id!=="winter-watch")';
  const js = (body) =>
    chunks(Buffer.concat([revision, entry(asset, body), end]), 1);
  assert.equal(
    await scanSite(js(guard + " ".repeat(200) + '"smart0.webp /api/v10"')),
    2,
  );
  for (const ref of [
    '"winter-watch"',
    'r.id==="winter-watch"',
    'r.id!=="holly-archer"',
    '"#/collections/winter-watch"',
    '"#/wallpapers?art=holly-archer"',
  ])
    await assert.rejects(scanSite(js(guard + ";" + ref)), /Forbidden marker/);
  await assert.rejects(
    scanSite([entry("revision.json", guard), end]),
    /Forbidden marker/,
  );
});

test("internal 64 KiB windows preserve both boundaries and reset at file end", async () => {
  const start = " ".repeat(65536 - "winter-watch".length);
  const valid = entry("revision.json", start + "winter-watchers");
  const invalid = entry("revision.json", start + "winter-watch/");
  await assert.rejects(scanSite([invalid, end]), /Forbidden marker/);
  await Promise.all(
    [1, 13, 65536].map(async (n) => {
      const stream = chunks(Buffer.concat([valid, entry(asset, "ok"), end]), n);
      assert.equal(await scanSite(stream), 2);
    }),
  );
  await assert.rejects(
    scanSite([
      entry(asset, "prefix-"),
      entry("revision.json", "holly-archer"),
      end,
    ]),
    /Forbidden marker/,
  );
});

test("real child stdout above 16 MiB and mixed binary/text", async () => {
  const source = fileURLToPath(
    new URL("./production-archive-fixture.mjs", import.meta.url),
  );
  const options = {
    consume: (stream) =>
      scanSite(stream, { required: ["index.html", "moonlit-valley.webp"] }),
  };
  assert.equal(
    await command(process.execPath, [source, "17", "mixed"], options),
    5,
  );
  assert.ok((await scanSite(fixture(5, "many"))) > 500);
  assert.equal(await scanSite(fixture(1, "single")), 1);
});
test("binary sequences do not create paths or text matches, binary secrets still fail", async () => {
  const required = ["photo.webp"];
  const bytes = Buffer.from(
    "RIFF\x00WEBP.map\0art0.webp /api/v1 PGPASSWORD holly-archer",
    "latin1",
  );
  const valid = Buffer.concat([revision, entry("photo.webp", bytes), end]);
  assert.equal(await scanSite(chunks(valid, 1), { required }), 2);
  for (const secret of [token, "NDV_PRIVATE_CANARY"])
    await assert.rejects(
      scanSite(chunks(entry("photo.webp", secret), 3), {
        required,
        tokens: [token],
      }),
      /Forbidden/,
    );
});
test("forbidden signatures at start, middle, end and across every split", async () => {
  for (const marker of [
    token,
    "NDV_PRIVATE_CANARY",
    "PGPASSWORD",
    "/api/v1",
    "APPROVE-TEST-",
    "art0.webp",
    "holly-archer",
    "winter-watch",
    "holly-archer-v1-preview.webp",
    "wallpapers-holly-archer-" + hash + ".jpg",
    "collections-winter-watch-" + hash + ".jpg",
    "sourceMappingURL=",
  ]) {
    for (const offset of [0, 511, 8192]) {
      const bad = entry(
        "revision.json",
        " ".repeat(offset) + marker + (offset === 8192 ? "" : " ".repeat(8192)),
      );
      for (let i = 1; i < marker.length; i++) {
        const split = 512 + offset + i;
        await assert.rejects(
          scanSite([bad.subarray(0, split), bad.subarray(split), end], {
            tokens: [token],
          }),
          /Forbidden/,
        );
      }
    }
  }
});
test("strict paths, required files, checksum, record boundaries, padding and terminator", async () => {
  const corrupt = Buffer.from(revision);
  corrupt[0] ^= 1;
  const pad = Buffer.from(revision);
  pad[800] = 1;
  for (const stream of [
    [corrupt, end],
    [pad, end],
    [revision.subarray(0, 100)],
    [revision.subarray(0, 513)],
    [revision.subarray(0, 850)],
    [revision, end.subarray(0, 512)],
    [revision, end, Buffer.from("x")],
    [revision, revision, end],
    [end, revision, end],
    [entry(asset, "revision.json"), end],
    [entry("revision.json", ""), end],
    [revision, header("link", 0, "2"), end],
    [revision, header("././@LongLink", 5000, "L"), end],
    [revision, header("x", 0, "0", "../"), end],
  ])
    await assert.rejects(scanSite(stream));
  for (const name of [
    "app.js.map",
    ".env",
    "../revision.json",
    "/etc/passwd",
    "audit/index.html",
    "src/main.ts",
    "art0.webp",
    "test/log",
    "assets/holly-archer-12345678.js",
    "assets/PGPASSWORD-12345678.js",
  ])
    await assert.rejects(scanSite([revision, entry(name, "hello"), end]));
  await assert.rejects(
    scanSite([revision, end], { required: ["index.html"] }),
    /Missing/,
  );
  const approved = "collections/test/index.html";
  assert.equal(
    await scanSite([revision, entry(approved, "page"), end], {
      required: [approved],
    }),
    2,
  );
  const long = "releases/" + "x".repeat(60) + "/" + "y".repeat(60) + ".webp";
  assert.equal(
    await scanSite(
      [
        revision,
        entry("././@LongLink", long + "\0", "L"),
        entry("short", "abc"),
        end,
      ],
      { required: [long] },
    ),
    2,
  );
});
test("premature EOF and stream errors always abort verification", async () => {
  async function* broken() {
    yield revision;
    throw Error("broken stream");
  }
  await assert.rejects(scanSite(broken()), /broken stream/);
  await assert.rejects(
    command(
      process.execPath,
      ["-e", "process.stdout.write(Buffer.alloc(512))"],
      { consume: scanSite },
    ),
    /incomplete/,
  );
});
test("process errors, interruption, timeout and safe failure messages", async () => {
  const child = (code, options) =>
    command(process.execPath, ["-e", code], options);
  const leak = "process.stderr.write('" + token + "');process.exitCode=9";
  // Even a complete tar must not mask a late Docker failure.
  const archive = Buffer.concat([revision, end]).toString("base64");
  await assert.rejects(
    child(
      "process.stderr.write(Buffer.alloc(2 * 1024 * 1024));process.stdout.write(Buffer.from('" +
        archive +
        "','base64'));process.exitCode=7",
      { consume: scanSite },
    ),
    (e) => e instanceof Failed && e.message.endsWith("status 7"),
  );
  await assert.rejects(
    child(leak),
    (e) => e instanceof Failed && !e.message.includes(token),
  );
  await assert.rejects(
    child(leak, { tokens: [token] }),
    (e) => /Forbidden/.test(e.message) && !e.message.includes(token),
  );
  await assert.rejects(child("process.kill(process.pid,'SIGTERM')"), Failed);
  await assert.rejects(command("ndv-command-does-not-exist", []));
  await assert.rejects(
    child("setInterval(()=>{},100)", { timeout: 100 }),
    /timed out/,
  );
  const ctrl = new AbortController();
  const running = child("setInterval(()=>{},100)", { signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(running, /interrupted/);
  await assert.rejects(
    child(
      "process.stdout.write(Buffer.alloc(512,42));setInterval(()=>{},100)",
      { consume: scanSite, timeout: 3000 },
    ),
    /incomplete/,
  );
  await assert.rejects(
    collect(
      [Buffer.from(token.slice(0, 5)), Buffer.from(token.slice(5))],
      [token],
      0,
    ),
    /Forbidden/,
  );
});
test("stream consumer stays behind pinned localDocker endpoint and daemon identity", async () => {
  const socket = "unix:///var/run/docker.sock";
  let daemon = "linux abc",
    scans = 0;
  const docker = await localDocker(
    { DOCKER_HOST: socket },
    async (args, env, consume) => {
      assert.deepEqual(args.slice(0, 2), ["--host", socket]);
      if (args[2] === "info") return daemon;
      if (args[2] === "buildx") return "Driver: docker";
      scans++;
      return consume([revision, end]);
    },
    "linux",
    async () => ({ isSocket: () => true }),
  );
  assert.equal(await docker(["compose", "exec"], scanSite), 1);
  daemon = "linux other";
  await assert.rejects(docker(["compose", "exec"], scanSite), /changed/);
  assert.equal(scans, 1);
});
