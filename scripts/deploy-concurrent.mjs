// Linux CI only. Each sample has an independent DB, login population and deployment journal.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, stat, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { viewers } from "./deploy-viewers.mjs";
import { Interrupted, readState, locked } from "./deploy-state.mjs";
import { disconnect } from "./deploy-ssh-test.mjs";
import { client } from "./edge-http.mjs";
import { summarize, classify, schedule } from "./deploy-availability.mjs";

const slots = [
  "html",
  "read",
  "save",
  "asset",
  "folder",
  "html",
  "read",
  "save",
  "asset",
  "bookmark",
  "html",
  "read",
  "save",
  "asset",
  "folder",
  "html",
  "read",
  "repeat",
  "asset",
  "html",
];
const stamp = () => Date.now();
export async function concurrent(ctx) {
  const {
    op,
    initial,
    variant,
    base,
    host,
    options,
    dir,
    slice,
    sql,
    compose,
    docker,
    id,
    sudo,
    freePort,
    privateFixture,
    evidence,
  } = ctx;
  const n = Number(process.argv[3]),
    scenario = process.argv[4],
    soak = scenario === "soak",
    old = process.argv[5] === "before";
  assert.ok(
    [1, 10, 25, 50].includes(n) &&
      [
        "normal",
        "web",
        "api",
        "caddy",
        "auto",
        "interrupted",
        "retry",
        "soak",
      ].includes(scenario),
  );
  assert.equal(typeof host.guard === "function", !old);
  const out = ".local/concurrent/";
  await mkdir(out, { recursive: true });
  await op(initial);
  const b = await variant(base, "review");
  const back = { mode: "rollback", expected: b.target, target: base.sha };
  if (!soak && scenario !== "auto") await op(b);
  const preserved = (await evidence()).slice(1);
  await privateFixture();
  const start = performance.now(),
    epoch = stamp(),
    clock = () => +(performance.now() - start).toFixed(2);
  const journal = [],
    events = [],
    resources = [],
    checks = [];
  let phase = "setup",
    cycle = 0;
  const log = (row) => journal.push(Object.assign(row, { phase, cycle }));
  const event = (name) => {
    phase = name;
    events.push({ phase, t: clock(), cycle });
  };
  const v = await viewers({ ...ctx, clock, log });
  const get = client(await options()),
    keys = Object.keys(base.site.files);
  const assets = ["-preview.webp", "-download.webp"].map((s) =>
    keys.find((k) => k.endsWith(s)),
  );
  assert.ok(assets.every(Boolean));
  const http = async (client, key) => {
    const send = clock();
    let status,
      ok = false;
    try {
      const r = await get("/" + key.replace(/index\.html$/, ""), {
        timeout: 3000,
      });
      status = r.status;
      ok =
        status === 200 &&
        [base, b.release].some((m) => m.site.files[key] === r.digest);
    } catch (error) {
      status = classify(error);
    }
    const row = { client, send, end: clock(), status, type: key, valid: +ok };
    log(row);
    return { id: client, start: send, end: row.end, ok, code: status };
  };
  const c = async (name) =>
    Number(await readFile("/sys/fs/cgroup/" + slice + "/" + name, "utf8"));
  const cpu = await readFile("/sys/fs/cgroup/" + slice + "/cpu.max", "utf8");
  const [quota, period] = cpu.split(" ").map(Number);
  assert.equal(quota / period, 2);
  assert.equal(await c("memory.max"), 4 * 1024 ** 3);
  let peak = 0,
    cpuPeak = 0,
    prev;
  async function poll() {
    const usage = Number(
      (await readFile("/sys/fs/cgroup/" + slice + "/cpu.stat", "utf8")).match(
        /usage_usec (\d+)/,
      )[1],
    );
    const t = clock();
    if (prev && t > prev.t)
      cpuPeak = Math.max(cpuPeak, (usage - prev.usage) / (t - prev.t) / 1000);
    prev = { t, usage };
    const mib = (await c("memory.current")) / 1048576;
    peak = Math.max(peak, mib);
    return { t, mib: +mib.toFixed(3), usage };
  }
  async function counters() {
    const t = clock();
    const [pg, raw, volumes, files] = await Promise.all([
      sql(
        "select count(*),count(*) filter(where wait_event_type='Lock'),coalesce((select max(extract(epoch from (clock_timestamp()-waitstart))*1000) from pg_locks where not granted),0),pg_database_size(current_database()) from pg_stat_activity where datname=current_database()",
      ),
      sudo("python3", "scripts/deploy-counters.py", slice),
      docker([
        "volume",
        "ls",
        "-q",
        "--filter",
        "label=com.docker.compose.project=" + id,
      ]),
      readdir(dir),
    ]);
    const [connections, waiting, waitMs, dbBytes] = pg.split("|").map(Number);
    const bytes = async (file) =>
      (await stat(dir + "/" + file).catch(() => null))?.size ?? 0;
    const row = {
      t,
      cycle,
      ...JSON.parse(raw),
      pgConnections: connections,
      waiting,
      waitMs,
      dbBytes,
      volumes: volumes.split("\n").length,
      stateBytes: await bytes("state.json"),
      proofBytes: await bytes("rollback.proof"),
      adjacent: files.filter((x) => x.startsWith("adjacent-")).length,
      incoming: files.filter((x) => x.startsWith("incoming-")).length,
      journal: journal.length,
    };
    assert.ok(row.volumes === 4 && row.adjacent <= 2 && !row.incoming);
    resources.push(row);
  }
  const audit = async () => {
    const receipts = await v.audit();
    assert.deepEqual((await evidence()).slice(1), preserved);
    await locked(dir, async () => {
      const state = await readState(dir);
      if (!old) {
        assert.equal(state.pending, null);
        assert.equal(state.active.sha, base.sha);
      }
      checks.push({
        t: clock(),
        cycle,
        receipts,
        pending: state.pending?.phase ?? "none",
        active: state.active.sha === base.sha ? "A" : "B",
      });
    });
  };
  try {
    await v.seed();
    await v.audit();
    let done = false,
      err,
      failures = 0,
      verification = 0,
      repair = 0,
      interrupted = 0;
    const jobs = [],
      pulses = [];
    let startMs,
      finishMs,
      rollbackAt,
      rollbackEnd,
      incident,
      cut,
      drop = true;
    const stats = {},
      windows = [];
    async function runRollback() {
      const req = { ...(scenario === "auto" ? b : back), metrics: stats };
      const signal = ["web", "api", "caddy"].includes(scenario)
        ? scenario
        : scenario === "retry" || scenario === "interrupted"
          ? "web"
          : soak && [3, 8].includes(cycle)
            ? "web"
            : null;
      if (signal) {
        event("fault-" + signal);
        incident = clock();
        if (signal === "api") await v.close();
        await compose(["stop", signal]);
      }
      let round = 0;
      const hooks = {
        userData: async () => {
          const t = clock();
          try {
            return await host.userData();
          } finally {
            verification += clock() - t;
          }
        },
        switchTo: async (...args) => {
          const reverting = scenario !== "auto" || args[4] === true;
          if (!reverting) return host.switchTo(...args);
          const win = { cycle, round, start: clock() };
          windows.push(win);
          event("replacing");
          const writer = async () => {
            if (signal === "api") {
              let ready = false;
              for (let i = 0; i < 120 && !ready; i++) {
                await delay(250);
                ready = await docker([
                  "inspect",
                  "--format",
                  "{{.State.Running}} {{.State.Health.Status}}",
                  id + "-api-1",
                ]).then(
                  (s) => s === "true healthy",
                  () => false,
                );
              }
              assert.ok(ready);
              await v.start();
            } else await delay(150);
            await v.marker();
            if (!old && ["normal", "web", "interrupted"].includes(scenario)) {
              // This account is reserved for the switch writer. Keep the
              // independent client model and receipts in the final audit.
              const u = v.users[5];
              const folderId = randomUUID();
              for (const command of [
                { type: "createFolder", folderId, name: "First" + round },
                { type: "renameFolder", folderId, name: "Next" + round },
                { type: "deleteFolder", folderId },
                { type: "undo" },
              ]) {
                if (command.type === "undo")
                  command.target = u.last.request.operationId;
                const row = await v.write(u, command);
                assert.equal(row.changed, true);
                win.folderEnd = row.end;
              }
            }
          };
          await Promise.all([
            host.switchTo(...args).then(() => (win.end = clock())),
            writer(),
          ]);
          event("post-switch");
          if (signal === "api") await v.account();
          await v.marker(drop);
          drop = false;
        },
        event: async (p) => {
          event(p);
          if (p === "repair") repair++;
          if (p === "restore" && scenario === "auto") rollbackAt = clock();
          if (p === "switch" && signal !== "api") {
            await v.marker();
            if (!soak && round === 1) await v.account();
          }
          if (p === "switched") {
            if (scenario === "auto") {
              incident = clock();
              await compose(["stop", "web"]);
              throw Error("candidate offline");
            }
            if (scenario === "interrupted" && round === 1) {
              await cut();
              throw new Interrupted();
            }
            if (scenario === "retry" && round <= 2) {
              await compose(["stop", "web"]);
              throw Error("target offline");
            }
          }
        },
      };
      event("rollback");
      rollbackAt = clock();
      const once = async () => {
        round++;
        try {
          const result = await op(req, hooks);
          assert.notEqual(scenario, "auto");
          assert.ok(["committed", "recovered"].includes(result));
        } catch (e) {
          if (scenario === "auto" && e.message === "candidate offline") {
            assert.equal((await readState(dir)).pending, null);
            return;
          }
          if (
            scenario === "interrupted" &&
            round === 1 &&
            e instanceof Interrupted
          ) {
            interrupted++;
            return;
          }
          if (
            scenario === "retry" &&
            round <= 2 &&
            e.message === "target offline"
          ) {
            assert.equal((await readState(dir)).pending.phase, "repair");
            return;
          }
          if (
            old &&
            e instanceof assert.AssertionError &&
            e.code === "ERR_ASSERTION" &&
            e.operator === "strictEqual" &&
            /^Data verification failed(?:\n|$)/.test(e.message)
          ) {
            failures++;
            return;
          }
          throw e;
        }
      };
      if (scenario === "interrupted") {
        await disconnect(dir, await freePort(), back, async (intent, stop) => {
          assert.equal(intent.target, back.target);
          cut = stop;
          await once();
        });
        assert.equal((await readState(dir)).pending.phase, "switch");
      }
      if (scenario === "retry") {
        await once();
        await once();
      }
      await once();
      rollbackEnd = clock();
      if (old) assert.equal(failures, scenario === "auto" ? 0 : 1);
      else {
        assert.equal(failures, 0);
        assert.equal(repair, scenario === "retry" ? 2 : 0);
        assert.equal(interrupted, scenario === "interrupted" ? 1 : 0);
      }
      event("completed");
    }
    const sample = async (i) => {
      let j = i;
      while (!done) {
        const at = performance.now(),
          slot = slots[j % 20];
        if (slot === "asset" || slot === "html")
          await http(
            i,
            slot === "asset" ? assets[Math.floor(j / 4) % 2] : "index.html",
          );
        else await v.dispatch(j + Math.floor(j / 20), slot, i);
        j += n;
        // Pace below the loopback API's fixed per-minute budget. Independent HTTPS sentinels keep sampling.
        const until = at + n * 225;
        while (!done && performance.now() < until)
          await delay(Math.max(1, Math.min(100, until - performance.now())));
      }
    };
    const begin = clock();
    event("traffic");
    const probe = schedule(
      100,
      () => http("probe", "revision.json"),
      () => clock() - begin,
    );
    const usage = schedule(200, poll, () => clock() - begin);
    const resource = schedule(
      soak ? 5000 : 1500,
      counters,
      () => clock() - begin,
    );
    for (let i = 0; i < n; i++) {
      jobs.push(
        sample(i).catch((e) => {
          err ??= e;
        }),
      );
      jobs.push(
        (async () => {
          while (!done) {
            pulses.push(await http("p" + i, "revision.json"));
            await delay(500);
          }
        })().catch((e) => {
          err ??= e;
        }),
      );
    }
    let stop, independent, used;
    try {
      await delay(500);
      startMs = clock();
      if (soak) {
        for (cycle = 1; cycle <= 10; cycle++) {
          const due = startMs + 30000 + (cycle - 1) * 170000;
          while (clock() < due && !err) await delay(250);
          if (err) throw err;
          event("deploy");
          await op(b);
          await runRollback();
          await audit();
          console.log("R3_CYCLE", cycle, checks.at(-1).receipts);
        }
        while (clock() < startMs + 1800000 && !err) await delay(250);
      } else await runRollback();
      finishMs = clock();
      await delay(1600);
    } finally {
      done = true;
      stop = clock();
      [independent, used] = await Promise.all([
        probe(),
        usage(),
        resource(),
        ...jobs,
      ]);
    }
    if (err) throw err;
    await audit();
    const end = clock();
    const availability = summarize(
      pulses,
      Math.max(stop, ...pulses.slice(-n).map((x) => x.end)),
      independent.rows,
    );
    const traffic = journal.filter((r) => Number.isInteger(r.client));
    const writes = journal.filter((r) => r.operationId);
    const samples = traffic.map((r) => ({
      id: r.client,
      start: r.send,
      end: r.end,
      ok: r.valid === 1 || (r.valid === undefined && r.status === 200),
      code: r.status,
    }));
    const profile = summarize(samples, end);
    const committed = writes.filter(
      (r) => r.status === 200 && r.changed && r.type !== "replay",
    );
    const actual = events.filter(
      (r) => r.phase === "switch" || r.phase === "restore",
    );
    for (const w of windows) {
      if (w.folderEnd !== undefined) assert.ok(w.folderEnd <= w.end);
      const entered = actual.filter((r) => r.t <= w.start).at(-1);
      assert.ok(entered);
      w.overlap = committed.filter(
        (r) => r.send >= w.start && r.end <= w.end,
      ).length;
      const limit =
        events.find(
          (r) => r.t >= w.end && ["switched", "restored"].includes(r.phase),
        )?.t ?? finishMs;
      w.confirmed = committed.filter(
        (r) => r.send >= entered.t && r.end <= limit,
      ).length;
      assert.ok(
        w.overlap > 0 && w.confirmed > 0,
        "No confirmed write during rollback",
      );
    }
    assert.ok(
      windows.length > 0 &&
        checks.length > 0 &&
        writes.some((r) => r.status === "lost" && r.resolved),
    );
    if (soak)
      assert.ok(
        finishMs - startMs >= 1800000 &&
          checks.length === 11 &&
          resources.length >= 340,
      );
    const timings = {
      epoch,
      begin,
      startMs,
      finishMs,
      stop,
      incident,
      rollbackAt,
      rollbackEnd,
    };
    const row = {
      scenario,
      n,
      ...timings,
      durationMs: +(finishMs - startMs).toFixed(2),
      rollbackMs: +(rollbackEnd - rollbackAt).toFixed(2),
      guardMs: old ? +verification.toFixed(2) : stats.guardMs,
      peakMiB: +peak.toFixed(2),
      cpuPeak: +cpuPeak.toFixed(3),
      pgWaitMs: Math.max(...resources.map((r) => r.waitMs)),
      attempts: windows.length,
      overlap: windows.reduce((a, r) => a + r.overlap, 0),
      confirmed: windows.reduce((a, r) => a + r.confirmed, 0),
      receipts: checks.at(-1).receipts,
      accepted: committed.filter((r) => r.send >= begin).length,
      rejected: writes.filter(
        (r) => r.send >= begin && [409, 429].includes(r.status),
      ).length,
      uncertain: writes.filter((r) => r.resolved).length,
      repair,
      failures,
      interrupted,
      probeMissed: independent.missed,
      probeFailed: independent.rows.filter((r) => !r.ok).length,
      availability,
      profile,
    };
    await writeFile(
      out + scenario + ".json",
      JSON.stringify({
        row,
        journal,
        events,
        windows,
        checks,
        resources,
        usage: used.rows,
      }),
    );
    console.log(
      "R3_OK",
      scenario,
      n,
      row.accepted,
      row.confirmed,
      row.failures,
    );
  } finally {
    await v.close();
  }
}
