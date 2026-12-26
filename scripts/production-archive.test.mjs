import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { scanSite } from "./production-archive.mjs";
import { command, collect, Failed } from "./production-command.mjs";
import { fixture, header } from "./production-archive-fixture.mjs";
import { localDocker } from "./acceptance-docker.mjs";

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
