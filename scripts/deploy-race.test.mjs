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
    guard: async (p) => {
      if (p) assert.equal(p.digest, "0");
      else return { version: 1, digest: revision };
    },
    event: async (phase) => {
      if (phase === "switch") revision = "1";
    },
  };
  const request = {
    mode: "rollback",
    target: previous.sha,
    expected: active.sha,
  };

  assert.equal(await transition(host, request), "committed");
  assert.equal(revision, "1");
  assert.equal((await readState(dir)).pending, null);
  assert.equal(await transition(host, request), "unchanged");
  const pending = {
    candidate: { ...previous, previous: active.sha },
    change: ["web"],
    force: ["web"],
    mode: "rollback",
    phase: "repair",
    users: "0",
  };
  await persist(dir, "state.json", { active, previous, pending, history: [] });
  await assert.rejects(transition(host, request), /Legacy reconciliation/);
  assert.equal((await readState(dir)).pending.users, "0");
  revision = "0";
  assert.equal(await transition(host, request), "recovered");
});
test("protect immutable receipt, generation and unchanged entity even if another key advances", async (t) => {
  const { compareProof } = await import("./deploy-integrity.mjs");
  const dir = await fs.mkdtemp(join(tmpdir(), "proof-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const row = (k, id, clock, gen, val) =>
    ["a".repeat(64), k, id.repeat(64), clock, gen, val.repeat(64), "t"].join(
      "|",
    ) + "\n";
  const u = row(0, "1", 2, 3, "a"),
    r = row(2, "2", 2, 0, "c"),
    v = row(3, "3", 1, 0, "f");
  const before = dir + "/a",
    after = dir + "/b";
  await fs.writeFile(before, u + r + v + "END\n");
  for (const s of [
    u + r,
    u + v,
    u + r + row(3, "3", 2, 0, "b"),
    row(0, "1", 3, 2, "a") + r + v,
    u + r.replace("cc", "ab") + v,
    row(0, "1", 3, 3, "a") + r + v.replace("ff", "dd"),
    u + r + v + v,
  ]) {
    await fs.writeFile(after, s + "END\n");
    await assert.rejects(compareProof(before, after), /integrity/);
  }
  await fs.writeFile(
    after,
    row(0, "1", 3, 4, "a") + r + row(3, "3", 3, 0, "b") + "END\n",
  );
  await compareProof(before, after);
  await fs.writeFile(after, u + r + v);
  await assert.rejects(compareProof(before, after), /integrity/);
});
test(
  "worker exits after switch, another process resumes the sealed rollback",
  { skip: process.platform !== "linux" },
  async (t) => {
    const dir = await fs.mkdtemp(join(tmpdir(), "ndv-restart-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const previous = release("a", null),
      active = release("b", previous.sha);
    await persist(dir, "state.json", {
      active,
      previous,
      history: [],
      pending: null,
    });
    const code = `
 import {transition} from "./scripts/deploy-state.mjs"
 const ok=async()=>{}
 const host={dir:process.argv[1],preflight:async()=>["web"],canRestore:ok,stage:ok,switchTo:ok,recoverable:ok,verify:ok,
 guard:async p=>{if(p&&p.digest!=="initial")throw Error("rebase");return {version:1,digest:"initial"}},
 event:async p=>{if(p==="switched"&&process.argv[2]==="exit")process.exit(72)}}
 console.log(await transition(host,{mode:"rollback",expected:"b".repeat(40),target:"a".repeat(40)}))`;
    const worker = (mode) =>
      cp.spawnSync(
        process.execPath,
        ["--input-type=module", "-e", code, dir, mode],
        { encoding: "utf8", timeout: 10000 },
      );
    assert.equal(worker("exit").status, 72);
    assert.equal((await readState(dir)).pending.phase, "switch");
    assert.equal(worker("resume").stdout.trim(), "recovered");
    assert.equal((await readState(dir)).pending, null);
  },
);
