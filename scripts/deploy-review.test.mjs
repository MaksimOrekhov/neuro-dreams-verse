import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  readIndex,
  transfer,
  finiteJSON,
  maxManifest,
  checkManifest,
} from "./deploy-index.mjs";
import { summarize, classify } from "./deploy-availability.mjs";
import { mkdtemp, writeFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { collect } from "./production-command.mjs";
import { sha } from "./deploy-release.mjs";
const ok = (id, end) => ({ id, start: end - 1, end, ok: true, code: 200 });
const bad = (id, start, end = start + 1, code = 502) => ({
  id,
  start,
  end,
  ok: false,
  code,
});
test("no failures", () => {
  const r = summarize([ok(0, 20)], 2000);
  assert.equal(r.observedMs, 0);
  assert.equal(r.p99, 1);
});
test("a single failure is not a full outage", () => {
  const r = summarize([bad(0, 10), ok(0, 20)], 2000);
  assert.equal(r.fullMs, 0);
  assert.equal(r.partialMs, 10);
});
test("short witnessed outage", () => {
  const r = summarize([bad(0, 10), ok(0, 20)], 2000, [bad(1, 11), ok(1, 18)]);
  assert.equal(r.fullMs, 6);
  assert.equal(r.maxFullMs, 6);
});
test("overlap counts once", () => {
  const r = summarize([bad(0, 10), bad(1, 20), ok(0, 40), ok(1, 50)], 2000, [
    bad(2, 10),
    ok(2, 60),
  ]);
  assert.equal(r.fullMs, 20);
  assert.equal(r.observedMs, 40);
  assert.equal(r.partialMs, 20);
  assert.equal(r.affected, 2);
});
test("partial degradation with a healthy peer", () => {
  const r = summarize([bad(1, 1), ok(0, 4), ok(1, 8)], 2000, [bad(2, 1)]);
  assert.equal(r.fullMs, 0);
  assert.equal(r.partialMs, 7);
});
test("last failure is right censored", () => {
  const r = summarize([ok(0, 1), bad(0, 5)], 20);
  assert.equal(r.observedMs, 15);
  assert.equal(r.stableMs, null);
});
test("timeouts, TLS, invalid content and connection errors", () => {
  const r = summarize(
    ["timeout", "tls", "connection", 200].map((c, i) =>
      bad(0, 10 * i, 10 * i + 1, c),
    ),
    2000,
  );
  assert.equal(r.streak, 4);
  for (const k of ["timeout", "connection", "tls", "invalid"])
    assert.equal(r[k], 1);
  assert.equal(classify(Error("Request timeout")), "timeout");
});
test("recovery followed by a second failure", () => {
  const r = summarize([bad(0, 5), ok(0, 10), bad(0, 15), ok(0, 23)], 2000);
  assert.equal(r.observedMs, 13);
  assert.equal(r.maxObservedMs, 8);
  assert.equal(r.stableMs, 23);
  assert.equal(r.afterFaultMs, 10);
});
const feed = (s) => Readable.from([Buffer.from(s)]);
const line = (name) => sha(name) + "  ./" + name + "\n";
const header = line("revision.json");
for (const bytes of [
  524288, 1048575, 1048576, 1048577, 2097152, 5242880, 10485760, 26214400,
])
  test("exact index bytes " + bytes, async () => {
    async function* fixture() {
      yield Buffer.from(header);
      let left = bytes - header.length;
      for (let i = 0; left > 0; i++) {
        const path = "assets/" + i + "-";
        const len = left > 4096 ? 2048 : left;
        const data = Buffer.from(
          line(path + "x".repeat(len - 69 - path.length)),
        );
        left -= data.length;
        yield data.subarray(0, 37);
        yield data.subarray(37);
      }
    }
    const site = await readIndex(fixture());
    assert.equal(site.bytes, bytes);
    if (bytes > 1048576)
      await assert.rejects(collect(fixture(), []), /Oversized/);
  });
test("realistic page, card and media paths scale to ten thousand", async () => {
  for (const n of [10, 100, 1000, 2000, 5000, 10000]) {
    async function* rows() {
      yield Buffer.from(header);
      for (let i = 0; i < n; i++) {
        const slug = "long-synthetic-wallpaper-" + i;
        yield Buffer.from(
          [
            "wallpapers/" + slug + "/index.html",
            "social/wallpapers-" + slug + "-1234567890123456.jpg",
            ...["thumb", "preview", "download"].map(
              (k) => "releases/collection/" + slug + "-v1-" + k + ".webp",
            ),
          ]
            .map(line)
            .join(""),
        );
      }
    }
    const site = await readIndex(rows());
    assert.equal(site.count, 5 * n + 1);
  }
});
test("index rejects duplicates, missing files, bad digest and truncation", async () => {
  const expected = await readIndex(feed(header + line("test.js")));
  for (const input of [
    "",
    header,
    header + header,
    line("a"),
    header + line("../a"),
    header.slice(0, -1),
  ])
    await assert.rejects(readIndex(feed(input), expected));
  await assert.rejects(
    readIndex(feed(header + line("test.js")), {
      ...expected,
      sha256: sha("wrong"),
    }),
  );
  await assert.rejects(readIndex(feed(header + header)), /Duplicate/);
});
test("finite JSON, cancellation, disk failure and clean retry", async () => {
  const dir = await mkdtemp(tmpdir() + "/sizes-");
  const file = dir + "/release.json";
  try {
    for (const data of [
      "",
      "{",
      "{}\n",
      '{"a":2,"a":3}\n',
      "x".repeat(maxManifest + 1),
    ]) {
      await writeFile(file, data);
      await assert.rejects(async () => checkManifest(await finiteJSON(file)));
    }
    await rm(file);
    for (const code of ["ENOSPC", "AbortError", "EIO"]) {
      async function* interrupted() {
        yield Buffer.from("ok");
        throw Error(code);
      }
      await assert.rejects(
        transfer(interrupted(), file, 100),
        new RegExp(code),
      );
      assert.deepEqual(await readdir(dir), []);
    }
    await assert.rejects(transfer(feed("excess"), file, 5));
    await assert.rejects(transfer(feed("short"), file, 8, 8));
    await transfer(feed("ok"), file, 2, 2);
    assert.deepEqual(await readdir(dir), ["release.json"]);
  } finally {
    await rm(dir, { recursive: true });
  }
});
test("short child output survives exit while the destination opens", async (t) => {
  const dir = await mkdtemp(tmpdir() + "/output-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = dir + "/release.json";
  const stdout = Readable.from([Buffer.from('{"id":1}\n')]);
  const writing = transfer(stdout, file, 100, 9);
  // Node resumes child stdio on exit, even if open() has not resolved.
  process.nextTick(() => stdout.resume());
  await writing;
  assert.deepEqual(await finiteJSON(file), { id: 1 });
  await writeFile(file + ".partial", "owned by another writer");
  await assert.rejects(transfer(feed("x"), file, 10), { code: "EEXIST" });
  assert.ok((await readdir(dir)).includes("release.json.partial"));
});
