import assert from "node:assert/strict";
import { statfs, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Agent } from "node:https";
import { classify, schedule, summarize } from "./deploy-availability.mjs";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { finished } from "node:stream/promises";
import { client } from "./edge-http.mjs";
const disk = async () => {
  const { bsize, blocks, bfree } = await statfs("/");
  return Math.round(((blocks - bfree) * bsize) / 1048576);
};
export async function measure(
  { slice, n, ca, port, scenario, versions = [], extra, resource },
  action,
) {
  const c = (key) => readFile("/sys/fs/cgroup/" + slice + "/" + key, "utf8");
  assert.equal(Number(await c("memory.max")), 4 * 1024 ** 3);
  const [quota, period] = (await c("cpu.max")).split(" ").map(Number);
  assert.equal(quota / period, 2);
  const diskBeforeMiB = await disk();
  let stop = false,
    peakMiB = 0,
    cpuPeak = 0,
    downtimeMs = 0,
    failed = 0,
    requests = 0;
  await mkdir(".local/metrics", { recursive: true });
  const trace = createWriteStream(".local/metrics/" + scenario + ".trace.csv");
  trace.write(
    "client,endpoint,startMs,endMs,code,valid\\n".replace("\\n", "\n"),
  );
  const start = performance.now();
  const clock = () => performance.now() - start;
  const samples = [],
    details = [],
    resources = [];
  const request = async (id, key, agent) => {
    const start = clock();
    let code,
      ok = false;
    try {
      if (key === "api") {
        code = await extra.api();
        ok = code === 200;
      } else {
        const path = key.replace(/(^|\/)index\.html$/, "$1");
        const r = await get("/" + path, { agent, timeout: 3000 });
        code = r.status;
        ok =
          code === 200 && versions.some((v) => v.site.files[key] === r.digest);
      }
    } catch (error) {
      code = classify(error);
    }
    const row = { id, key, start, end: clock(), code, ok };
    trace.write(
      [id, key, start.toFixed(2), row.end.toFixed(2), code, +ok].join(",") +
        "\n",
    );
    return row;
  };
  async function poll() {
    let last = 0,
      t = start;
    do {
      const cpu = Number((await c("cpu.stat")).match(/usage_usec (\d+)/)[1]);
      const now = performance.now();
      if (t !== start)
        cpuPeak = Math.max(cpuPeak, (cpu - last) / 1000 / (now - t));
      peakMiB = Math.max(peakMiB, Number(await c("memory.current")) / 1048576);
      last = cpu;
      t = now;
      await delay(200);
    } while (!stop);
  }
  const get = client({ ca, https: port });
  const stopProbe = ca
    ? schedule(100, () => request("probe", "revision.json", false), clock)
    : null;
  const stopExtra = extra
    ? schedule(
        200,
        (i) => request("route", extra.keys[i % extra.keys.length], false),
        clock,
      )
    : null;
  const stopResource = resource
    ? schedule(5000, () => resource(clock()), clock)
    : null;
  async function load(i) {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    let outage;
    try {
      while (!stop) {
        const now = performance.now();
        const row = await request(
          i,
          i % 2 ? "index.html" : "revision.json",
          agent,
        );
        samples.push(row);
        const ok = row.code === 200;
        requests++;
        if (!ok) failed++;
        if (i === 0) {
          if (!ok) outage ??= now;
          else if (outage !== undefined) {
            downtimeMs += performance.now() - outage;
            outage = undefined;
          }
        }
        await delay(i === 0 ? 50 : 200);
      }
      if (outage !== undefined) downtimeMs += performance.now() - outage;
    } finally {
      agent.destroy();
    }
  }
  const jobs = [
    poll(),
    ...(ca ? Array.from({ length: n }, (_, i) => load(i)) : []),
  ];
  let elapsedMs, probe, extended;
  try {
    await action();
    elapsedMs = Math.round(performance.now() - start);
  } finally {
    stop = true;
    const draining = [stopProbe?.(), stopExtra?.(), stopResource?.()];
    await Promise.all(jobs);
    const [p, e, res] = await Promise.all(draining);
    probe = p;
    extended = e;
    resources.push(...(res?.rows ?? []));
    trace.end();
    await finished(trace);
  }
  const end = clock();
  const availability = summarize(samples, end, probe?.rows);
  const routes = [...samples, ...(extended?.rows ?? [])];
  for (const key of new Set(routes.map((r) => r.key)))
    details.push({
      key,
      ...summarize(
        routes.filter((r) => r.key === key),
        end,
        probe?.rows,
      ),
    });
  const independent = summarize(probe?.rows ?? [], end);
  return {
    elapsedMs,
    downtimeMs: ca ? Math.round(downtimeMs) : null,
    recoveryMs: scenario === "recovery" ? elapsedMs : 0,
    ...availability,
    legacyFailed: failed,
    probeFailed: independent.failed,
    probeRequests: independent.requests,
    probeMissed: probe?.missed ?? 0,
    probeMs: independent.observedMs,
    probeP99: independent.p99,
    extendedMissed: extended?.missed ?? 0,
    details,
    resources,
    peakMiB: Math.round(peakMiB),
    cpuPeak: +cpuPeak.toFixed(2),
    diskBeforeMiB,
    diskAfterMiB: await disk(),
  };
}
