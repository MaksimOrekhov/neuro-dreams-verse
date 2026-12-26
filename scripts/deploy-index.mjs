import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, lstat, rename, rm } from "node:fs/promises";

import { dirname } from "node:path";
export const maxIndex = 64 * 1024 ** 2,
  maxManifest = 512 * 1024,
  maxArchive = 2 ** 31 - 1;
export async function* bounded(stream, limit, exact) {
  assert.ok(Number.isSafeInteger(limit) && limit > 0);
  let total = 0;
  for await (const part of stream) {
    total += part.length;
    assert.ok(total <= limit, "Object exceeds limit");
    yield part;
  }
  assert.ok(
    total > 0 && (exact === undefined || exact === total),
    "Truncated object",
  );
}
export async function transfer(stream, path, limit, exact) {
  const tmp = path + ".partial";
  // Attach before awaiting the file open. On exit Node resumes unread child pipes.
  let owned = false;
  const output = createWriteStream(tmp, {
    flags: "wx",
    mode: 0o600,
    flush: true,
  });
  const closed = new Promise((resolve) => output.once("close", resolve));
  output.once("open", () => {
    owned = true;
  });
  try {
    await pipeline(bounded(stream, limit, exact), output);
    await closed;
    await rename(tmp, path);
  } catch (error) {
    // A source error can precede both open and close on the destination.
    await closed;
    if (owned) await rm(tmp, { force: true });
    throw error;
  }
}
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
export const encode = (m) => JSON.stringify(m) + "\n";
export async function finiteJSON(file, limit = maxManifest) {
  const info = await lstat(file);
  assert.ok(
    info.isFile() && info.size > 0 && info.size <= limit,
    "Invalid JSON size",
  );
  const bytes = await readFile(file);
  const raw = new TextDecoder("utf8", { fatal: true }).decode(bytes);
  const result = JSON.parse(raw);
  // One canonical encoding. JSON.parse alone silently overwrites duplicate keys.
  assert.ok(
    raw === encode(result) && info.size === bytes.length,
    "Noncanonical JSON",
  );
  return result;
}
export async function readIndex(stream, expected) {
  let rest = "",
    count = 0,
    bytes = 0;
  const files = Object.create(null),
    hash = createHash("sha256");
  for await (const chunk of bounded(stream, maxIndex, expected?.bytes)) {
    hash.update(chunk);
    bytes += chunk.length;
    const lines = (rest + chunk.toString("latin1")).split("\n");
    rest = lines.pop();
    assert.ok(rest.length <= 4164, "Long index record");
    for (const line of lines) {
      const name = line.slice(68),
        value = line.slice(0, 64);
      assert.ok(
        line.slice(64, 68) === "  ./" &&
          /^[a-f0-9]{64}$/.test(value) &&
          name.length <= 4096 &&
          /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(name),
        "Invalid index record",
      );
      assert.ok(
        !Object.hasOwn(files, name) && ++count <= 250000,
        "Duplicate or excessive index",
      );
      files[name] = value;
    }
  }
  assert.ok(!rest && count && files["revision.json"], "Incomplete index");
  const site = { sha256: hash.digest("hex"), count, bytes };
  if (expected)
    assert.ok(
      site.count === expected.count && site.sha256 === expected.sha256,
      "Index integrity",
    );
  Object.defineProperty(site, "files", { value: files });
  return site;
}
export async function writeIndex(path, site) {
  async function* entries() {
    for (const [name, value] of Object.entries(site.files))
      yield Buffer.from(value + "  ./" + name + "\n");
  }
  await transfer(entries(), path, maxIndex, site.bytes);
  await readIndex(createReadStream(path), site);
}
export function checkManifest(m) {
  assert.ok(
    m.format === 2 &&
      /^[a-f0-9]{40}$/.test(m.sha) &&
      /^[a-f0-9]{64}$/.test(m.archive.sha256) &&
      Number.isSafeInteger(m.archive.bytes) &&
      m.archive.bytes > 0 &&
      m.archive.bytes <= maxArchive,
    "Invalid release",
  );
  const s = m.site;
  assert.ok(
    Object.keys(s).sort().join() === "bytes,count,sha256" &&
      /^[a-f0-9]{64}$/.test(s.sha256) &&
      Number.isSafeInteger(s.bytes) &&
      s.bytes > 0 &&
      s.bytes <= maxIndex &&
      Number.isInteger(s.count) &&
      s.count > 0 &&
      s.count <= 250000,
    "Invalid index descriptor",
  );
  return m;
}
export const indexPath = (dir, m) =>
  dir + "/" + checkManifest(m).site.sha256 + ".index";
export async function hydrate(dir, m) {
  const site = await readIndex(createReadStream(indexPath(dir, m)), m.site);
  return { ...m, site };
}
export async function storeIndex(dir, m, path) {
  const dest = indexPath(dir, m);
  const source = dirname(path) + "/site.index";
  await readIndex(createReadStream(source), m.site);
  try {
    await lstat(dest);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    await transfer(createReadStream(source), dest, maxIndex, m.site.bytes);
  }
  await hydrate(dir, m);
}
