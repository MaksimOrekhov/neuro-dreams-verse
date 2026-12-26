import {
  readIndex,
  writeIndex,
  encode,
  maxManifest,
  checkManifest,
} from "./deploy-index.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { stat, readFile, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { localDocker } from "./acceptance-docker.mjs";
import { command, collect } from "./production-command.mjs";
import { scanSite } from "./production-archive.mjs";

export const roles = ["db", "api", "web", "edge", "maintenance"];
export const sha = (value) => createHash("sha256").update(value).digest("hex");
export const fingerprint = (value) => sha(JSON.stringify(value));
export const validSHA = (s) =>
  typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
export const discard = (stream) => collect(stream, [], 0);
export async function fileHash(path) {
  const h = createHash("sha256");
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest("hex");
}
export async function configVersion() {
  return fingerprint(
    await Promise.all(
      [
        "compose.production.yaml",
        "compose.edge.yaml",
        "production/deploy-layout.json",
      ].map(fileHash),
    ),
  );
}
export const engine = (env = {}) =>
  localDocker(process.env, (args, vars, consume) =>
    command("docker", args, {
      env: { ...vars, ...env },
      consume,
      timeout: 900000,
    }),
  );
export async function inspect(docker, ref) {
  const [image] = JSON.parse(await docker(["image", "inspect", ref]));
  assert.equal(image.Os + "/" + image.Architecture, "linux/amd64");
  return {
    ref,
    digest: image.Id,
    registry: image.RepoDigests ?? [],
    size: image.Size,
  };
}
export async function checkImages(docker, m) {
  for (const role of roles) {
    const { ref, digest } = m.images[role];
    assert.match(
      ref,
      new RegExp("^ndv42-[0-9a-f]{20}-" + role + ":[0-9a-f]{40}$"),
    );
    assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  }
  const rows = await docker([
    "image",
    "inspect",
    "--format",
    "{{.Os}}/{{.Architecture}} {{.Id}}",
    ...roles.map((r) => m.images[r].ref),
  ]);
  assert.deepEqual(
    rows.split("\n"),
    roles.map((r) => "linux/amd64 " + m.images[r].digest),
  );
}
export async function staticTree(docker, image, required) {
  const run = (args, consume) =>
    docker(
      [
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        "none",
        "--read-only",
        "--cap-drop=ALL",
        "--entrypoint",
        "sh",
        image,
        "-ec",
        ...args,
      ],
      consume,
    );
  const paths = new Set();
  const count = await run(["tar -cf - -C /srv ."], (stream) =>
    scanSite(stream, { required, onFile: (p) => paths.add(p) }),
  );
  const site = await run(
    ["cd /srv && find . -type f -exec sha256sum {} + | LC_ALL=C sort"],
    (stream) => readIndex(stream),
  );
  assert.ok(
    count === paths.size &&
      site.count === count &&
      Object.keys(site.files).every((k) => paths.has(k)),
    "Incomplete static inventory",
  );
  return site;
}
export async function pack(docker, dir, m, changes) {
  const indexStart = performance.now();
  await writeIndex(dir + "/site.index", m.site);
  const path = dir + "/images.tar.gz";
  m.serializeMs = +(performance.now() - indexStart).toFixed(2);
  const started = performance.now();
  await docker(
    ["image", "save", ...changes.map((r) => m.images[r].ref)],
    (stream) =>
      pipeline(
        stream,
        createGzip({ level: 1 }),
        createWriteStream(path, { flags: "wx" }),
      ),
  );
  m.archive = {
    roles: changes,
    sha256: await fileHash(path),
    bytes: (await stat(path)).size,
  };
  m.packMs = Math.round(performance.now() - started);
  const manifest = encode(checkManifest(m));
  assert.ok(Buffer.byteLength(manifest) <= maxManifest);
  await writeFile(dir + "/release.json", manifest, {
    flag: "wx",
  });
}
export async function verifyArchive(path, m) {
  assert.equal((await stat(path)).size, m.archive.bytes);
  assert.equal(await fileHash(path), m.archive.sha256, "Archive integrity");
}
export async function journal() {
  const { entries } = JSON.parse(
    await readFile("server/drizzle/meta/_journal.json"),
  );
  return Promise.all(
    entries.map(async ({ tag, idx }, i) => {
      assert.equal(idx, i);
      return {
        version: i + 1,
        tag,
        hash: await fileHash("server/drizzle/" + tag + ".sql"),
      };
    }),
  );
}
