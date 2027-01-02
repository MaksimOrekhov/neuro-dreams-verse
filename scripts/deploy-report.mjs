import { verifyCheckpoints } from "./deploy-checkpoints.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
const names = [
  "first",
  "repeat",
  "frontend",
  "backend",
  "migration",
  "caddy",
  "combined",
  "rollback",
  "recovery",
  "emergency-web",
  "emergency-api",
  "emergency-caddy",
  "emergency-auto",
  "emergency-interrupted",
];
const counts = [1, 10, 25, 50];
const out = ".local/deployment/";
await mkdir(out, { recursive: true });
const rollback = [];
for (const shard of [1, 2, 3, 4]) {
  const path = ".local/input/metrics-98-" + shard + "/checkpoints.json";
  rollback.push(
    ...verifyCheckpoints(JSON.parse(await readFile(path, "utf8")), shard),
  );
}
await writeFile(
  out + "checkpoints.json",
  JSON.stringify(verifyCheckpoints(rollback)),
);
const rows = [],
  ranges = [];
let columns;
for (const scenario of names)
  for (const n of counts) {
    const samples = [];
    for (const trial of [1, 2, 3]) {
      const r = JSON.parse(
        await readFile(
          ".local/input/metrics-" + n + "-" + trial + "/" + scenario + ".json",
        ),
      );
      assert.ok(
        r.n === n &&
          r.scenario === scenario &&
          r.elapsedMs > 0 &&
          r.peakMiB > 0 &&
          r.peakMiB <= 4096,
      );
      if (scenario !== "first")
        assert.ok(r.requests > 0 && r.failed < r.requests);
      for (const key of [
        "faultAtMs",
        "detectMs",
        "repairStartMs",
        "rollbackMs",
      ])
        r[key] ??= null;
      columns ??= Object.keys(r).filter(
        (k) => !["n", "scenario", "codes", "details", "resources"].includes(k),
      );
      samples.push(r);
      const { details, resources, ...row } = r;
      rows.push({ trial, ...row });
    }
    const range = { scenario, n };
    for (const k of columns) {
      const values = samples
        .map((r) => r[k])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      range[k + "Min"] = values[0] ?? null;
      range[k + "Median"] =
        values.length === 2
          ? (values[0] + values[1]) / 2
          : (values[Math.floor(values.length / 2)] ?? null);
      range[k + "Max"] = values.at(-1) ?? null;
    }
    ranges.push(range);
  }
for (const [file, data] of [
  ["raw", rows],
  ["ranges", ranges],
]) {
  const keys = Object.keys(data[0]);
  await writeFile(
    out + file + ".csv",
    [keys.join(","), ...data.map((r) => keys.map((k) => r[k]).join(","))].join(
      "\n",
    ) + "\n",
  );
}
const colors = ["#9bd4cd", "#239d98", "#24559d", "#382b69"];
for (const [metric, label] of [
  ["elapsedMs", "Operation time · ms"],
  ["downtimeMs", "Single-client downtime · ms"],
  ["failed", "Failed requests"],
  ["peakMiB", "Sampled peak RAM · MiB"],
]) {
  const max = Math.max(1, ...ranges.map((r) => r[metric + "Max"]));
  const x = (v) => 170 + (660 * v) / max;
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="1020" height="1390" viewBox="0 0 1020 1390"><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" fill="#162f42"><text x="20" y="35" font-size="21">Linux CI · ' +
    label +
    "</text>";
  svg +=
    '<text x="20" y="62" font-size="14">Median and range of 3 trials · 2 vCPU / 4 GiB · concurrent clients</text>';
  counts.forEach((v, i) => {
    svg +=
      '<rect x="' +
      (660 + i * 86) +
      '" y="47" width="14" height="14" fill="' +
      colors[i] +
      '"/><text x="' +
      (681 + i * 86) +
      '" y="60">' +
      v +
      "</text>";
  });
  ranges.forEach((r, i) => {
    const y = 94 + Math.floor(i / 4) * 91 + 17 * (i % 4);
    const v = r[metric + "Median"];
    if (i % 4 === 0)
      svg += '<text x="20" y="' + (y + 32) + '">' + r.scenario + "</text>";
    if (v !== null)
      svg +=
        '<rect x="170" y="' +
        y +
        '" width="' +
        (x(v) - 170) +
        '" height="13" fill="' +
        colors[i % 4] +
        '"/><path d="M' +
        x(r[metric + "Min"]) +
        " " +
        (y + 6) +
        " H" +
        x(r[metric + "Max"]) +
        '" stroke="#172339"/>';
    svg +=
      '<text x="850" y="' +
      (y + 11) +
      '" font-size="13">' +
      (v === null
        ? "n/a"
        : v + " (" + r[metric + "Min"] + "–" + r[metric + "Max"] + ")") +
      "</text>";
  });
  await writeFile(out + metric + ".svg", svg + "</g></svg>");
}
const summary = [
  "## Linux CI · 2 vCPU / 4 GiB · 3 trials",
  "| Operation | Clients | Median ms | Client 0 downtime ms (min–max) | Failed (median) | Peak MiB (max) |",
  "|---|---:|---:|---:|---:|---:|",
];
for (const r of ranges)
  summary.push(
    "| " +
      [
        r.scenario,
        r.n,
        r.elapsedMsMedian,
        r.downtimeMsMedian === null
          ? "n/a"
          : r.downtimeMsMedian +
            " (" +
            r.downtimeMsMin +
            "–" +
            r.downtimeMsMax +
            ")",
        r.failedMedian,
        r.peakMiBMax,
      ].join(" | ") +
      " |",
  );
console.log(summary.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary.join("\n") + "\n");
