import { finiteJSON, encode, digest, checkManifest } from "./deploy-index.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { open, rename } from "node:fs/promises";
import { validSHA } from "./deploy-release.mjs";

// A host lock independent of Actions concurrency. The pipe releases flock on process death.
export async function locked(dir, work) {
  const holder = spawn(
    "flock",
    ["-n", dir + "/lock", "sh", "-c", "echo ready; cat >/dev/null"],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const exit = once(holder, "close");
  try {
    if ((await holder.stdout[Symbol.asyncIterator]().next()).done)
      throw Error("Concurrent operation");
    return await work();
  } finally {
    holder.stdin.end();
    await exit;
  }
}
export async function persist(dir, name, value) {
  const path = dir + "/" + name;
  const tmp = await open(path + ".new", "w", 0o600);
  try {
    if (name === "state.json")
      value = { state: value, checksum: digest(encode(value)) };
    const data = encode(value);
    assert.ok(Buffer.byteLength(data) <= 2 * 1024 ** 2, "Oversize state");
    await tmp.writeFile(data);
    await tmp.sync();
  } finally {
    await tmp.close();
  }
  await rename(path + ".new", path);
  const parent = await open(dir, "r");
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}
export async function readState(dir) {
  try {
    const { state, checksum } = await finiteJSON(
      dir + "/state.json",
      2 * 1024 ** 2,
    );
    assert.ok(
      state &&
        checksum === digest(encode(state)) &&
        Array.isArray(state.history) &&
        state.history.length <= 64,
      "Untrusted journal",
    );
    for (const m of [state.active, state.previous, state.pending?.candidate])
      if (m) checkManifest(m);
    if (state.previous)
      assert.equal(
        state.active?.previous,
        state.previous.sha,
        "Broken release chain",
      );
    if (state.pending) {
      const p = state.pending;
      assert.ok(
        ["deploy", "rollback"].includes(p.mode) &&
          ["switch", "migrate", "restore", "repair"].includes(p.phase) &&
          p.change.every((k) => ["web", "api", "caddy"].includes(k)),
        "Unknown operation",
      );
      assert.equal(p.candidate.previous, state.active?.sha ?? null);
      if (p.mode === "rollback")
        assert.equal(p.candidate.sha, state.previous?.sha);
    }
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { active: null, previous: null, pending: null, history: [] };
  }
}
export const schema = (m) =>
  m.migrations.map(({ version, hash }) => [version, hash]);
export function plan(active, m, rollback = false) {
  assert.ok(validSHA(m.sha) && m.format === 2 && m.migrations.length);
  assert.deepEqual(m.schema, {
    postgres: 17,
    minimum: m.migrations.length,
    maximum: m.migrations.length,
  });
  if (!active)
    return { first: true, change: ["api", "web", "caddy"], migration: true };
  assert.equal(m.config, active.config, "Layout change requires operator");
  assert.equal(m.publication, active.publication, "Publication recovery gate");
  const old = schema(active),
    next = schema(m);
  assert.deepEqual(next.slice(0, old.length), old, "Incompatible schema");
  const migration = next.length !== old.length;
  if (rollback)
    assert.ok(
      !migration &&
        active.generation === m.generation &&
        active.mediaUUID === m.mediaUUID,
      "Unsafe rollback",
    );
  const change = [];
  if (migration || m.api !== active.api) change.push("api");
  // The HTML release stamp and revision.json also change on API-only builds.
  if (m.sha !== active.sha) change.push("web");
  if (
    (m.edge ?? m.images.edge.digest) !==
    (active.edge ?? active.images.edge.digest)
  )
    change.push("caddy");
  return { first: false, change, migration };
}
export function effective(active, m, change) {
  const result = structuredClone(m);
  if (active) {
    result.images.db = active.images.db;
    if (!change.includes("caddy")) result.images.edge = active.images.edge;
    if (!change.includes("api")) result.images.api = active.images.api;
    result.mediaUUID = active.mediaUUID;
    result.generation = active.generation;
  }
  result.previous = active?.sha ?? null;
  return result;
}
export class Interrupted extends Error {}
export async function transition(host, request) {
  return locked(host.dir, async () => {
    const state = await readState(host.dir);
    const { active, pending, previous } = state;
    const { mode, expected, target, metrics = {} } = request;
    const started = performance.now();
    const guard = async (proof) => {
      const t = performance.now();
      try {
        return await host.guard(proof);
      } finally {
        metrics.guardMs =
          (metrics.guardMs ?? 0) + Math.round(performance.now() - t);
      }
    };
    const save = async (phase, sha) => {
      state.history.push({
        phase,
        sha,
        at: new Date().toISOString(),
        from: active?.sha ?? null,
      });
      state.history = state.history.slice(-64);
      await persist(host.dir, "state.json", state);
      await host.event?.(phase);
    };
    if (mode === "status") {
      const diagnostic = await host.diagnose(active, previous, pending);
      return {
        active: active?.sha ?? null,
        previous: previous?.sha ?? null,
        pending: pending
          ? {
              phase: pending.phase,
              mode: pending.mode,
              target: pending.candidate.sha,
            }
          : null,
        ...diagnostic,
      };
    }
    assert.ok(["deploy", "rollback"].includes(mode));
    const rollback = mode === "rollback";
    // A lost reply can lead to the identical request being sent again.
    if (
      !pending &&
      active &&
      active.sha === target &&
      previous?.sha === expected
    ) {
      if (!rollback) {
        await host.current(target);
        assert.equal(
          request.release.archive.sha256,
          active.archive.sha256,
          "Rebuilt revision",
        );
      }
      await host.preflight(active, active, false);
      await host.verify(active);
      await save("unchanged", target);
      return "unchanged";
    }
    assert.equal(expected, active?.sha ?? null, "Unexpected active revision");
    if (pending) {
      // Recover the recorded operation before accepting another release.
      const { candidate, change, phase } = pending;
      if (pending.mode === "rollback" && phase !== "restore") {
        assert.ok(
          rollback && target === candidate.sha,
          "Resume the recorded rollback",
        );
        plan(active, candidate, true);
        await host.recoverable(candidate, active);
        await resumeGuard(pending);
        await host.stage(candidate, active, change);
        await publish();
        return "recovered";
      }
      if (
        phase === "restore" ||
        (phase === "switch" && active && !pending.migration)
      ) {
        await restore();
        return "recovered";
      }
      // Never replay initialization. Inspect the actual journal and resume a committed migration.
      if (!active || !host.rehearsal) throw Error("Operator recovery required");
      assert.equal(target, candidate.sha, "Resume original candidate");
      assert.equal(mode, pending.mode);
      await host.resume(active, candidate);
      await host.stage(candidate, active, change);
      return publish();
    }
    async function resumeGuard(p) {
      if (p.users?.version === 1) return guard(p.users);
      // Old R2 records have no per-entity evidence. Never rebase a mismatched aggregate.
      if (p.users !== undefined) {
        if (typeof p.users !== "string" || p.users !== (await host.userData()))
          throw Error("Legacy reconciliation required");
      } else if (p.mode === "rollback")
        throw Error("Missing rollback checkpoint");
      p.users = await guard();
      await save("upgraded", p.candidate.sha);
    }
    async function restore() {
      const p = state.pending;
      assert.ok(active && !p.migration, "Operator recovery required");
      p.phase = "restore";
      await save("restore", active.sha);
      await host.recoverable(active, p.candidate);
      await resumeGuard(p);
      await host.stage(active, p.candidate, p.change);
      metrics.preflightMs = Math.round(performance.now() - started);
      const switchStart = performance.now();
      await host.switchTo(active, p.candidate, p.change, [], true);
      metrics.switchMs = Math.round(performance.now() - switchStart);
      await host.verify(active);
      await guard(p.users);
      state.pending = null;
      await save("restored", active.sha);
    }
    async function publish() {
      const p = state.pending;
      const candidate = p.candidate;
      p.phase = "switch";
      await save("switch", candidate.sha);
      try {
        const start = performance.now();
        await host.switchTo(
          candidate,
          active,
          p.change,
          p.force,
          p.mode === "rollback",
        );
        metrics.switchMs = Math.round(performance.now() - start);
        await host.event?.("switched");
        await host.verify(candidate, () => {
          metrics.readyMs = Math.round(performance.now() - started);
        });
        if (p.users) await guard(p.users);
      } catch (error) {
        if (error instanceof Interrupted) throw error;
        await save("failed", candidate.sha);
        if (p.mode === "rollback" && p.force?.length) {
          p.phase = "repair";
          await save("repair", candidate.sha);
        } else if (active && !p.migration) await restore();
        throw error;
      }
      state.active = candidate;
      state.previous = active;
      state.pending = null;
      await persist(host.dir, candidate.sha + ".json", candidate);
      await save("committed", candidate.sha);
      assert.equal((await readState(host.dir)).active.sha, candidate.sha);
      return "committed";
    }
    const m = rollback ? previous : request.release;
    assert.ok(
      m && m.sha === target && validSHA(target),
      "Missing or stale target",
    );
    if (!rollback) await host.current(target);
    const { change, first, migration } = plan(active, m, rollback);
    if (!change.length) {
      await host.preflight(active, active, false);
      assert.equal(m.archive.sha256, active.archive.sha256, "Rebuilt revision");
      await host.verify(active);
      metrics.preflightMs = Math.round(performance.now() - started);
      await save("unchanged", target);
      return "unchanged";
    }
    // Production has no initialization/migration capability until NDV-045.
    if (migration && !host.rehearsal) throw Error("NDV-045 required");
    const candidate = rollback
      ? { ...m, previous: active.sha }
      : effective(active, m, change);
    const force = await host.preflight(active, candidate, rollback);
    if (rollback)
      for (const [role, key] of [
        ["api", "api"],
        ["caddy", "edge"],
      ]) {
        if (
          active.images[key].ref !== candidate.images[key].ref &&
          !change.includes(role)
        )
          change.push(role);
      }
    if (rollback || force.length) {
      for (const role of force) if (!change.includes(role)) change.push(role);
      change.sort(
        (a, b) =>
          ["api", "web", "caddy"].indexOf(a) -
          ["api", "web", "caddy"].indexOf(b),
      );
    }
    metrics.preflightMs = Math.round(performance.now() - started);
    if (!rollback) {
      const t = performance.now();
      await host.load(m, request.path);
      metrics.loadMs = Math.round(performance.now() - t);
    } else await host.canRestore(candidate);
    await save("prepared", target);
    if (!rollback) await host.current(target);
    const intent = {
      mode,
      candidate,
      change,
      migration,
      force,
      phase: "migrate",
    };
    if (active && !migration) intent.users = await guard();
    if (migration) {
      if (!first) await host.drill(active);
      state.pending = intent;
      await save("migrate", target);
      try {
        candidate.mediaUUID = await host.migrate(candidate, first);
        candidate.generation = await host.generation();
      } catch (error) {
        if (!first && !(error instanceof Interrupted)) {
          await host.canRestore(active);
          state.pending = null;
          await save("migration-aborted", target);
        }
        throw error;
      }
      await save("migrated", target);
    }
    await host.stage(candidate, active, change);
    if (!rollback) await host.current(target);
    state.pending = intent;
    return publish();
  });
}
