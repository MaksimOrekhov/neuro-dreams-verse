import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { appendFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planGallery } from "./production-catalog.mjs";
import { scanSite } from "./production-archive.mjs";
import { fileHash } from "./deploy-release.mjs";
import history from "../app/src/content/published.json" with { type: "json" };

const { GITHUB_SHA: revision, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt,
  GITHUB_OUTPUT: output, MODE: mode } = process.env;
assert.match(revision, /^[0-9a-f]{40}$/);
assert.match(run, /^[1-9][0-9]*$/);
assert.match(attempt, /^[1-9][0-9]*$/);
assert.ok(mode === "full" || mode === "fast");
const dir = process.argv[2];
const path = join(dir, "site.tar");
const { required } = planGallery(history);
const names = new Set();
const count = await scanSite(createReadStream(path), {
  required, onFile: (name) => names.add(name),
});
assert.equal(count, names.size);
const bytes = (await stat(path)).size;
assert.ok(bytes > 0 && bytes <= 256 * 1024 * 1024);
const sha256 = await fileHash(path);
const record = { revision, run, attempt, mode, sha256, bytes, count };
const label = ["ndv-static", revision, attempt, mode, sha256].join("-");
await rename(path, join(dir, sha256 + ".tar"));
await writeFile(join(dir, "current.json"), JSON.stringify(record) + "\n", { flag: "wx" });
await appendFile(output, "label=" + label + "\n");
console.log("Public archive", record);
