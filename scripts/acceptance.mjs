import { localDocker, owned } from "./acceptance-docker.mjs";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const profiles = {
  "1x1": [1, 1024],
  "1x2": [1, 2048],
  "2x2": [2, 2048],
  "2x4": [2, 4096],
};
const mode = process.argv[2] ?? "full";
assert.ok(
  [
    "functional",
    "soak",
    "soak2",
    "full",
    "check",
    ...Object.keys(profiles),
  ].includes(mode),
);

async function project(profile, kind) {
  const id = "ndv37-" + randomBytes(10).toString("hex");
  const vault = id + "_vault";
  const [cpu, mb] = profiles[profile];
  // PostgreSQL needs headroom for migration, import and concurrent recovery.
  const dbMiB = Math.max(384, mb / 4);
  const env = {
    ...process.env,
    LAB_PASSWORD: randomBytes(24).toString("hex"),
    LAB_ID: id,
    LAB_TARGET: kind === "functional" ? "functional" : "load",
    DB_CPUS: String(cpu * 0.3),
    LAB_CPUS: String(cpu * 0.7),
    DB_RAM: dbMiB + "m",
    LAB_RAM: mb - dbMiB + "m",
  };
  let active,
    interrupted = false;
  const stop = () => {
    interrupted = true;
    active?.kill();
  };
  function execute(args, env, lines) {
    return new Promise((ok, fail) => {
      const child = spawn("docker", args, {
        cwd: root,
        env,
        stdio: ["ignore", "pipe", "inherit"],
      });
      if (lines) active = child;
      let output = "",
        pending = Promise.resolve();
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (lines)
          pending = pending
            .then(() => lines(line))
            .catch((e) => {
              child.kill();
              fail(e);
            });
        else output += line + "\n";
      });
      child.on("error", fail);
      child.on("close", (code) =>
        pending.then(() =>
          code === 0
            ? ok(output.trim())
            : fail(Error("Docker " + args[0] + " exited " + code)),
        ),
      );
    });
  }
  const docker = await localDocker(env, execute);
  const compose = (args, lines) =>
    docker(
      [
        "compose",
        ...(kind === "functional" ? [] : ["--profile", "pressure"]),
        "--env-file",
        "scripts/acceptance.env",
        "-p",
        id,
        "-f",
        "compose.acceptance.yaml",
        ...args,
      ],
      lines,
    );
  const log = (line) => console.log(line);
  const up = () =>
    compose(["up", "-d", "--wait", "--wait-timeout", "150"], log);
  const down = async (final = true) => {
    await owned(docker, id);
    await compose(
      ["down", "-v", "--timeout", "15", ...(final ? ["--rmi", "local"] : [])],
      log,
    );
  };
  const run = (file, args, lines = log) =>
    compose(
      [
        "exec",
        "-T",
        "--interactive=false",
        "lab",
        ...(file === "journey" ? ["timeout", "-k", "10", "180"] : []),
        "node",
        ...(profile === "1x1" ? ["--max-old-space-size=340"] : []),
        "--import",
        "tsx",
        "scripts/acceptance/" + file + ".mjs",
        ...args,
      ],
      lines,
    );
  async function usage() {
    const sample = await Promise.all(
      ["db", "lab"].map(async (service) => {
        const stats = await compose([
          "exec",
          "-T",
          service,
          "sh",
          "-c",
          `cd /sys/fs/cgroup && cat memory.current && grep '^anon ' memory.stat && grep '^usage_usec ' cpu.stat && grep '^oom_kill ' memory.events && cat memory.max cpu.max`,
        ]);
        const values = stats.split(/\s+/);
        const [memory, anon, micros, oom, limit, quota, period] = [
          0, 2, 4, 6, 7, 8, 9,
        ].map((i) => Number(values[i]));
        const expectedMiB = service === "db" ? dbMiB : mb - dbMiB;
        assert.equal(limit, expectedMiB * 1024 ** 2);
        assert.ok(
          Math.abs(quota / period - cpu * (service === "db" ? 0.3 : 0.7)) <
            0.001,
        );
        return [
          memory / 1024 ** 2,
          anon / 1024 ** 2,
          micros,
          oom,
          service === "db" ? memory / 1024 ** 2 : 0,
        ];
      }),
    );
    return sample[0].map((x, i) => x + sample[1][i]);
  }
  async function measure(scenario, repeat) {
    let previous,
      stamp = performance.now();
    const start = performance.now(),
      first = await usage();
    previous = first;
    let done = false,
      peak = 0,
      anon = 0,
      last = first;
    async function sample() {
      do {
        last = await usage();
        peak = Math.max(peak, last[0]);
        anon = Math.max(anon, last[1]);
        if (!done) await delay(kind === "soak" ? 5000 : 1000);
      } while (!done);
    }
    const timer = sample();
    let result;
    try {
      await run("load", [scenario], (line) => {
        if (line.startsWith("RESULT37 ")) result = JSON.parse(line.slice(9));
        else if (line.startsWith("TICK37 ")) {
          const t = performance.now();
          console.log(
            "INTERVAL37 " +
              JSON.stringify({
                ...JSON.parse(line.slice(7)),
                profile,
                repeat,
                ram: last[0],
                pg: last[4],
                cpu: (last[2] - previous[2]) / (t - stamp) / 10,
                oom: last[3] - first[3],
              }),
          );
          previous = last;
          stamp = t;
        } else log(line);
      });
      assert.ok(result);
    } finally {
      done = true;
      await timer;
      const end = await usage();
      const cpuPercent = (end[2] - first[2]) / (performance.now() - start) / 10;
      console.log(
        "MEASURE37 " +
          JSON.stringify({
            profile,
            scenario,
            repeat,
            cpuPercent: +cpuPercent.toFixed(2),
            peakMiB: Math.round(Math.max(peak, end[0])),
            anonMiB: Math.round(Math.max(anon, end[1])),
            oom: end[3] - first[3],
            result,
          }),
      );
      assert.equal(end[3], first[3]);
    }
  }
  assert.equal(
    await docker([
      "ps",
      "-aq",
      "--filter",
      "label=com.docker.compose.project=" + id,
    ]),
    "",
  );
  assert.equal(
    await docker(["volume", "ls", "-q", "--filter", "name=" + id]),
    "",
  );
  assert.equal(
    await docker(["network", "ls", "-q", "--filter", "name=" + id]),
    "",
  );
  assert.equal(await docker(["image", "ls", "-q", id + "-lab"]), "");
  await docker(["volume", "create", "--label", "ndv.acceptance=" + id, vault]);
  try {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    await compose(["build", "--builder", "default", "lab"], log);
    if (interrupted) throw Error("Interrupted");
    await up();
    if (kind === "functional") {
      async function journey(phase) {
        let verified = false;
        await run("journey", [phase], async (line) => {
          if (line === "Verified " + phase) verified = true;
          if (line === "DB_OFF" || line === "DB_ON") {
            log(line);
            await compose(
              line === "DB_OFF" ? ["stop", "db"] : ["up", "-d", "--wait", "db"],
              log,
            );
            await compose([
              "exec",
              "-T",
              "--interactive=false",
              "lab",
              "touch",
              "/state/" + line,
            ]);
          } else log(line);
        });
        assert.ok(verified, "Missing completion marker for " + phase);
      }
      await journey("source");
      await compose(["restart"], log);
      await up();
      await journey("resume");
      const loss = performance.now();
      await down(false);
      await up();
      await journey("recover");
      console.log(
        "RECOVERY37 seconds",
        ((performance.now() - loss) / 1000).toFixed(2),
      );
      await run("checks", []);
    } else {
      for (
        let repeat = 1;
        repeat <= (kind === "soak" || mode === "check" ? 1 : 3);
        repeat++
      )
        for (const scenario of kind === "soak"
          ? ["soak"]
          : [
              "internal",
              "100",
              "1000",
              "unique",
              "10000",
              ...(mode === "check" ? [] : ["unique100"]),
            ]) {
          if (interrupted) throw Error("Interrupted");
          await measure(scenario, repeat);
        }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await down();
    assert.equal(
      await docker([
        "volume",
        "inspect",
        "--format",
        '{{index .Labels "ndv.acceptance"}}',
        vault,
      ]),
      id,
    );
    await docker(["volume", "rm", vault]);
  }
}
if (mode === "check") await project("1x1", "load");
if (["functional", "full"].includes(mode)) await project("2x4", "functional");
for (const profile of Object.keys(profiles))
  if ([profile, "full"].includes(mode)) await project(profile, "load");
if (["soak", "full"].includes(mode)) await project("1x2", "soak");
if (["soak2", "full"].includes(mode)) await project("2x2", "soak");
