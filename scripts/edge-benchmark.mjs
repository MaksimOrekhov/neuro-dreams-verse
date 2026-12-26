import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdir, writeFile } from "node:fs/promises";
import { client, assets } from "./edge-http.mjs";

const round = (n) => +n.toFixed(3);
function stats(rows) {
  const sorted = rows.sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((q) =>
    round(sorted[Math.ceil(sorted.length * q) - 1] ?? 0),
  );
}
async function counters(exec, service) {
  const result = await exec(
    service,
    "sh",
    "-ec",
    `
   awk '$1=="usage_usec" {print $2}' /sys/fs/cgroup/cpu.stat
   cat /sys/fs/cgroup/memory.current
   awk '$1 ~ /^eth[0-9]+:/ {rx+=$2; tx+=$10} END {printf "%.0f %.0f\\n",rx,tx}' /proc/net/dev
   awk '$4=="01" {n++} END {print n+0}' /proc/net/tcp /proc/net/tcp6`,
  );
  const [cpu, mem, rx, tx, open] = result.split(/\s+/).map(Number);
  assert.ok(cpu > 0 && mem > 0 && rx > 0 && tx > 0 && open >= 0);
  return { cpu, mem, rx, tx, open, time: performance.now() };
}
function resources(a, b) {
  if (!a) return [0, 0, 0, 0, 0, 0];
  return [
    round((b.cpu - a.cpu) / 1000),
    round((b.cpu - a.cpu) / (b.time - a.time) / 10),
    round(Math.max(a.mem, b.mem) / 1048576),
    b.rx - a.rx,
    b.tx - a.tx,
    b.open,
  ];
}

export async function benchmark(opts, plan, exec) {
  const request = client(opts);
  const { js, css } = await assets(request, plan, "baseline");
  const variants = plan.selected.work.variants;
  const etag = (await request(js)).headers.etag;
  assert.ok(etag);
  const routes = [
    ["html", "/"],
    ["js", js],
    ["css", css],
    ["preview", variants.preview.url.slice(1)],
    ["download", variants.download.url.slice(1)],
    ["304", js],
    ["cold", "/"],
  ];
  const metrics = [
    "cpu_ms",
    "cpu_pct",
    "memory_mib",
    "rx_bytes",
    "tx_bytes",
    "established",
  ];
  const fields = [
    "via",
    "route",
    "clients",
    "trial",
    "requests",
    "errors",
    "timeouts",
    "seconds",
    "rps",
    "connections",
    "reused",
    ...["latency", "ttfb", "handshake"].flatMap((m) =>
      [50, 95, 99].map((q) => m + "_p" + q + "_ms"),
    ),
    ...["web", "caddy"].flatMap((s) => metrics.map((m) => s + "_" + m)),
  ];
  const lines = [fields.join(",")];
  for (const [route, path] of routes) {
    for (const clients of [1, 10, 25, 50]) {
      for (let trial = 1; trial <= 3; trial++) {
        for (const via of ["origin", "https"]) {
          const tls = via === "https",
            cold = route === "cold";
          const agent = cold
            ? false
            : new (tls ? https.Agent : http.Agent)({
                keepAlive: true,
                maxSockets: clients,
                maxFreeSockets: clients,
                keepAliveMsecs: 1000,
              });
          const data = {
            via,
            agent,
            measure: true,
            headers: route === "304" ? { "If-None-Match": etag } : {},
          };
          const expected = route === "304" ? 304 : 200;
          const snapshot = () =>
            Promise.all([
              counters(exec, "web"),
              tls ? counters(exec, "caddy") : undefined,
            ]);
          const parallel = (work) =>
            Promise.all(Array.from({ length: clients }, work));
          const rounds = Math.max(4, Math.ceil(100 / clients));
          const warmed = new Set();
          const samples = [],
            sockets = new Set();
          let errors = 0,
            timeouts = 0;
          try {
            if (!cold)
              await parallel(async () =>
                assert.equal(
                  (
                    await request(path, {
                      ...data,
                      onSocket: (s) => warmed.add(s),
                    })
                  ).status,
                  expected,
                ),
              );
            const start = await snapshot();
            const then = performance.now();
            await parallel(async () => {
              for (let i = 0; i < rounds; i++) {
                try {
                  const r = await request(path, {
                    ...data,
                    onSocket: (s) => sockets.add(s),
                  });
                  if (r.status !== expected || (expected === 200 && !r.bytes))
                    errors++;
                  else samples.push(r);
                } catch (e) {
                  if (/timeout/i.test(e.message)) timeouts++;
                  else errors++;
                }
              }
            });
            const seconds = (performance.now() - then) / 1000;
            const end = await snapshot();
            // Node can hand a busy socket straight to a queued request without
            // setting reusedSocket. Compare the actual socket identities.
            const fresh = [...sockets].filter((s) => !warmed.has(s)).length;
            const reused = samples.length - fresh;
            const handshakes = samples.filter((r) => r.tls > 0);
            const record = [
              via,
              route,
              clients,
              trial,
              rounds * clients,
              errors,
              timeouts,
              round(seconds),
              round(samples.length / seconds),
              sockets.size,
              reused,
              ...stats(samples.map((r) => r.elapsed)),
              ...stats(samples.map((r) => r.ttfb)),
              ...stats(handshakes.map((r) => r.tls)),
              ...resources(start[0], end[0]),
              ...resources(start[1], end[1]),
            ];
            assert.ok(record.slice(2).every(Number.isFinite));
            lines.push(record.join(","));
            console.log("EDGE41", lines.at(-1));
            assert.equal(errors + timeouts, 0);
            assert.equal(sockets.size, cold ? samples.length : clients);
            assert.equal(handshakes.length, cold && tls ? samples.length : 0);
            assert.equal(reused, cold ? 0 : samples.length);
          } finally {
            if (agent) agent.destroy();
          }
        }
      }
    }
  }
  assert.equal(lines.length, 169);
  await mkdir(".local/edge-results", { recursive: true });
  await writeFile(".local/edge-results/benchmark.csv", lines.join("\n") + "\n");
}
