import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Rebuild both charts from an edge job CSV, in the same directory.
const dir = process.argv[2] ?? ".local/edge-results";
const [head, ...lines] = (await readFile(join(dir, "benchmark.csv"), "utf8"))
  .trim()
  .split(/\r?\n/);
const names = head.split(",");
assert.equal(lines.length, 168);
const rows = lines.map((line) => {
  const parts = line.split(",");
  assert.equal(parts.length, names.length);
  const row = Object.fromEntries(
    names.map((k, i) => [k, i < 2 ? parts[i] : Number(parts[i])]),
  );
  assert.equal(row.errors + row.timeouts, 0);
  return row;
});
const clients = [1, 10, 25, 50];
const routes = {
  html: "HTML",
  js: "JavaScript",
  css: "CSS",
  preview: "WebP preview",
  download: "WebP original",
  304: "304 validator",
  cold: "Cold HTML",
};
const colors = ["#2479ac", "#b53d55"];
const metric = (route, n, via, key) => {
  const series = rows.filter(
    (r) => r.route === route && r.clients === n && r.via === via,
  );
  assert.deepEqual(series.map((r) => r.trial).sort(), [1, 2, 3]);
  const values = series.map((r) => r[key]);
  assert.ok(values.every((x) => Number.isFinite(x) && x > 0));
  return values.sort((a, b) => a - b)[1];
};
for (const [key, title, unit] of [
  ["latency_p95_ms", "Time to complete a request", "p95 in ms"],
  ["rps", "Successful requests per second", "requests/s"],
]) {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="760" viewBox="0 0 1100 760" role="img" aria-labelledby="title">',
    '<title id="title">' + title + " · Linux CI</title>",
    '<rect width="1100" height="760" fill="#f7fafc" rx="14"/>',
    '<g fill="#183149" font-family="Arial, sans-serif" font-size="16">',
    '<text x="30" y="46" font-size="26" font-weight="700">' + title + "</text>",
    '<text x="30" y="77">Linux CI  /  ' +
      unit +
      "  /  median of three trials</text>",
  ];
  for (const [i, label] of ["nginx HTTP", "Caddy HTTPS"].entries()) {
    const x = 742 + 160 * i;
    svg.push(
      '<rect x="' +
        x +
        '" y="35" width="18" height="12" rx="3" fill="' +
        colors[i] +
        '"/><text x="' +
        (x + 26) +
        '" y="47">' +
        label +
        "</text>",
    );
  }
  clients.forEach((c, i) =>
    svg.push(
      '<text x="' +
        (204 + 220 * i) +
        '" y="121" font-weight="700">' +
        c +
        (c === 1 ? " client" : " clients") +
        "</text>",
    ),
  );
  for (const [r, route] of [
    "html",
    "js",
    "css",
    "preview",
    "download",
    "304",
    "cold",
  ].entries()) {
    const y = 144 + r * 80;
    const values = clients.map((c) =>
      ["origin", "https"].map((v) => metric(route, c, v, key)),
    );
    const max = Math.max(...values.flat());
    svg.push(
      '<path d="M30 ' +
        (y - 10) +
        ' H1070" stroke="#cfdae2"/><text x="30" y="' +
        (y + 32) +
        '" font-weight="600">' +
        routes[route] +
        "</text>",
    );
    values.forEach((pair, i) =>
      pair.forEach((v, j) => {
        const x = 204 + 220 * i,
          top = y + 7 + j * 24;
        const width = Math.max(1, Math.round((v / max) * 123));
        svg.push(
          '<rect x="' +
            x +
            '" y="' +
            top +
            '" width="' +
            width +
            '" height="13" rx="3" fill="' +
            colors[j] +
            '"/><text x="' +
            (x + width + 6) +
            '" y="' +
            (top + 12) +
            '" font-size="14">' +
            v.toFixed(key === "rps" ? 0 : 2) +
            "</text>",
        );
      }),
    );
  }
  svg.push(
    '<text x="30" y="732" fill="#45647c">Each row has its own linear scale from zero. Cold HTML uses a fresh connection per request.</text></g></svg>',
  );
  await writeFile(join(dir, key + ".svg"), svg.join("\n") + "\n");
}
