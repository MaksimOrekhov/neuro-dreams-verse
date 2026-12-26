import assert from "node:assert/strict";
import { statfs, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Agent } from "node:https";
import { client } from "./edge-http.mjs";
const disk = async () => {
  const { bsize, blocks, bfree } = await statfs("/");
  return Math.round(((blocks - bfree) * bsize) / 1048576);
};
export async function measure({ slice, n, ca, port, scenario }, action) {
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
  const start = performance.now();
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
  async function load(i) {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    let outage;
    try {
      while (!stop) {
        const now = performance.now();
        const ok = await get(i % 2 ? "/" : "/revision.json", {
          agent,
          measure: true,
        }).then(
          (r) => r.status === 200,
          () => false,
        );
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
  let elapsedMs;
  try {
    await action();
    elapsedMs = Math.round(performance.now() - start);
  } finally {
    stop = true;
    await Promise.all(jobs);
  }
  return {
    elapsedMs,
    downtimeMs: ca ? Math.round(downtimeMs) : null,
    recoveryMs: scenario === "recovery" ? elapsedMs : 0,
    requests,
    failed,
    peakMiB: Math.round(peakMiB),
    cpuPeak: +cpuPeak.toFixed(2),
    diskBeforeMiB,
    diskAfterMiB: await disk(),
  };
}
