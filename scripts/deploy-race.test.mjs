import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.platform === "win32") {
  const spawn = cp.spawn,
    open = fs.open;
  cp.spawn = (file, args, opts) =>
    file === "flock"
      ? spawn(
          process.execPath,
          ["-e", 'console.log("ready");process.stdin.resume()'],
          opts,
        )
      : spawn(file, args, opts);
  fs.open = async (p, flags, ...rest) =>
    flags === "r" && (await fs.stat(p)).isDirectory()
      ? { sync: async () => {}, close: async () => {} }
      : open(p, flags, ...rest);
  syncBuiltinESMExports();
}
const { transition, readState, persist } = await import("./deploy-state.mjs");
const release = (c, previous) => ({
  sha: c.repeat(40),
  previous,
  format: 2,
  config: "test",
  mediaUUID: "fixture",
  generation: "same",
  publication: "same",
  migrations: [{ version: 1, hash: "sql" }],
  schema: { postgres: 17, minimum: 1, maximum: 1 },
  site: { bytes: 100, count: 1, sha256: "1".repeat(64) },
  archive: { sha256: "2".repeat(64), bytes: 10 },
  images: { api: { ref: "api" }, edge: { ref: "edge" } },
});
test("R3 Save committed between intent and verification", async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), "ndv-r3-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const previous = release("a", null),
    active = release("b", previous.sha);
  await persist(dir, "state.json", {
    active,
    previous,
    history: [],
    pending: null,
  });
  let revision = "0";
  const ok = async () => {};
  const host = {
    dir,
    preflight: async () => ["web"],
    canRestore: ok,
    stage: ok,
    switchTo: ok,
    recoverable: ok,
    verify: ok,
    userData: async () => revision,
    event: async (phase) => {
      if (phase === "switch") revision = "1";
    },
  };
  const request = {
    mode: "rollback",
    target: previous.sha,
    expected: active.sha,
  };
  for (let i = 1; i <= 3; i++) {
    await assert.rejects(transition(host, request), /Data verification failed/);
    const { pending } = await readState(dir);
    assert.equal(pending.phase, "repair");
    assert.equal(pending.users, "0");
    assert.equal(revision, "1");
    console.log(
      "R3_UNIT",
      i,
      "Data verification failed, repair, intent=0, actual=1",
    );
  }
});
