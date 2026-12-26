import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { command } from "./production-command.mjs";
import { scanSite } from "./production-archive.mjs";

const sizes = [5, 15, 16, 17, 50, 100, 250, 500, 1024];
const shapes = ["single", "many", "mixed"];
const generator = fileURLToPath(
  new URL("./production-archive-fixture.mjs", import.meta.url),
);
if (process.platform !== "linux")
  throw Error("Run the benchmark on Linux with /proc/self/fd");
if (process.argv[2] === "trial") {
  const [size, shape] = process.argv.slice(3);
  const required =
    shape === "mixed" ? ["index.html", "moonlit-valley.webp"] : [];
  let heap = 0,
    external = 0,
    fd = 0;
  const sample = () => {
    const m = process.memoryUsage();
    heap = Math.max(heap, m.heapUsed);
    external = Math.max(external, m.external);
    fd = Math.max(fd, readdirSync("/proc/self/fd").length - 1);
  };
  sample();
  const cpu = process.cpuUsage();
  const start = performance.now();
  const timer = setInterval(sample, 5);
  try {
    const files = await command(process.execPath, [generator, size, shape], {
      consume: (stream) =>
        scanSite(stream, {
          required,
          tokens: Array.from({ length: 6 }, (_, i) => String(i).repeat(64)),
        }),
    });
    const ms = performance.now() - start;
    const used = process.cpuUsage(cpu);
    sample();
    const mib = (n) => +(n / 1048576).toFixed(3);
    const cpuMs = (used.user + used.system) / 1000;
    console.log(
      JSON.stringify({
        ms: +ms.toFixed(2),
        rss: mib(process.resourceUsage().maxRSS * 1024),
        heap: mib(heap),
        external: mib(external),
        cpuMs: +cpuMs.toFixed(2),
        cpuPct: +((cpuMs * 100) / ms).toFixed(2),
        fd,
        files,
        result: "PASS",
      }),
    );
  } finally {
    clearInterval(timer);
  }
} else {
  for (const shape of shapes)
    for (const size of sizes)
      for (let run = 1; run <= 3; run++) {
        const result = await command(process.execPath, [
          fileURLToPath(import.meta.url),
          "trial",
          String(size),
          shape,
        ]);
        console.log(
          "ARCHIVE40",
          JSON.stringify({ shape, size, run, ...JSON.parse(result) }),
        );
      }
}
