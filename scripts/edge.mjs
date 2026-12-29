import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  cp,
  appendFile,
  mkdtemp,
  readFile,
  writeFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { localDocker, owned } from "./acceptance-docker.mjs";
import { command, collect } from "./production-command.mjs";
import { planGallery } from "./production-catalog.mjs";
import history from "../app/src/content/published.json" with { type: "json" };
import previews from "../app/src/moonlight/desktop/previews.json" with { type: "json" };
import { client, verify, assets } from "./edge-http.mjs";
import { benchmark } from "./edge-benchmark.mjs";

const mode = process.argv[2];
assert.ok(
  process.platform === "linux" && ["integration", "benchmark"].includes(mode),
);
const id = "ndv41-" + randomBytes(10).toString("hex");
const canary = "ndvprivate" + randomBytes(20).toString("hex");
const forbidden = [canary, "BEGIN PRIVATE KEY", "BEGIN EC PRIVATE KEY"];
const controller = new AbortController();
const interrupt = () => controller.abort();
let cleaning = false;
let tag = "baseline",
  previous;
let tempDir;
const docker = await localDocker(process.env, (args, env, consume) =>
  command("docker", args, {
    env: {
      ...env,
      NDV_TAG: tag,
      NDV_PREVIOUS: previous,
      NDV_SECRET_DIR: tempDir,
    },
    consume,
    tokens: forbidden,
    signal: cleaning ? undefined : controller.signal,
    timeout: 900000,
  }),
);
tempDir = await mkdtemp(tmpdir() + "/" + id + "-");
const config = tempDir + "/test.yaml";
const files = ["-f", "compose.production.yaml", "-f", "compose.edge.yaml"];
const compose = (args, consume, extra = []) =>
  docker(
    [
      "compose",
      "--env-file",
      "scripts/acceptance.env",
      "-p",
      id,
      ...files,
      ...(previous ? ["-f", "compose.compat.yaml"] : []),
      "-f",
      config,
      ...extra,
      ...args,
    ],
    consume,
  );
const discard = (stream) => collect(stream, forbidden, 0);
const exec = (service, ...args) => compose(["exec", "-T", service, ...args]);
const inspect = async (name) =>
  JSON.parse(await docker(["inspect", await compose(["ps", "-q", name])]))[0];
async function port(name, value) {
  const pair = await compose(["port", name, String(value)]);
  assert.match(pair, /^127\.0\.0\.1:\d+$/);
  return Number(pair.split(":")[1]);
}
const up = (...services) =>
  compose([
    "up",
    "--no-deps",
    "--pull",
    "never",
    "--no-build",
    "-d",
    "--wait",
    "--wait-timeout",
    "90",
    ...services,
  ]);
const build = (...services) => compose(["build", ...services], discard);
const logs = () => compose(["logs", "--no-color"], discard);
const plan = planGallery(history);
const label = "labels: {ndv.acceptance: " + id + "}";
const override = `services:
  web:
    ${label}
    depends_on: !reset {}
    networks: !override [origin,probe]
    ports: ["127.0.0.1::8080"]
  caddy:
    ${label}
    environment:
      NDV_ISSUER: internal
    ports: !override ["127.0.0.1::80", "127.0.0.1::443"]
    networks: !override
      origin: {}
      uplink: {}
      browsers:
        aliases: [ndverse.net, www.ndverse.net]
  client:
    ${label}
    image: ${id}-client:ci
    profiles: [client]
    build:
      context: .
      dockerfile: scripts/edge-browser.Dockerfile
    networks: [browsers]
    volumes:
      - ${tempDir}/root.crt:/usr/local/share/ca-certificates/ndv.crt:ro
    shm_size: 512m
networks:
  probe:
    ${label}
  browsers:
    internal: true
    ${label}
  origin:
    ${label}
  uplink:
    ${label}
  data:
    ${label}
volumes:
  certificates:
    ${label}
  edgeconfig:
    ${label}
  media:
    ${label}
  pgdata:
    ${label}
`;
async function isolation() {
  const { services, networks } = JSON.parse(
    await docker([
      "compose",
      "--env-file",
      "scripts/acceptance.env",
      "-p",
      id,
      ...files,
      "config",
      "--format",
      "json",
    ]),
  );
  assert.deepEqual(
    Object.keys(services).filter((k) => services[k].ports?.length),
    ["caddy"],
  );
  assert.deepEqual(
    services.caddy.ports.map((p) => Number(p.published)).sort((a, b) => a - b),
    [80, 443],
  );
  for (const port of services.caddy.ports) {
    assert.equal(port.host_ip, "0.0.0.0");
    assert.equal(port.protocol, "tcp");
    assert.equal(Number(port.published), port.target);
  }
  assert.equal(services.caddy.environment.NDV_ISSUER, "acme");
  assert.deepEqual(Object.keys(services.caddy.networks).sort(), [
    "origin",
    "uplink",
  ]);
  assert.ok(
    networks.origin.internal &&
      networks.data.internal &&
      !networks.uplink.internal,
  );
  const test = JSON.parse(await compose(["config", "--format", "json"]));
  assert.equal(test.services.caddy.environment.NDV_ISSUER, "internal");
  assert.ok(test.networks.browsers.internal);
  for (const s of Object.values(test.services))
    for (const p of s.ports ?? []) assert.equal(p.host_ip, "127.0.0.1");
}
async function validate() {
  console.log("Validate internal issuer and adapt public policy offline");
  const check = async (args) =>
    compose(
      [
        "run",
        "--rm",
        "--no-deps",
        "-T",
        "--entrypoint",
        "sh",
        "caddy",
        "-ec",
        "(" + args + ") 2>&1",
      ],
      async (stream) => {
        const report = await collect(stream, forbidden);
        if (!report.startsWith("{") && report.includes("Error:"))
          console.log(report.slice(-500));
        return report;
      },
    );
  const dir = " --config /etc/caddy/Caddyfile --adapter caddyfile";
  const policy = JSON.parse(
    await check("NDV_ISSUER=acme ndv-edge adapt" + dir + " 2>/dev/null"),
  );
  assert.equal(policy.admin.disabled, true);
  assert.match(JSON.stringify(policy.apps.tls), /"module":"acme"/);
  await check("ndv-edge validate" + dir);
}
async function certificates() {
  for (let n = 0; n < 40; n++) {
    try {
      const ca = await exec(
        "caddy",
        "cat",
        "/data/caddy/pki/authorities/local/root.crt",
      );
      assert.match(ca, /^-----BEGIN CERTIFICATE-----/);
      const opts = {
        ca,
        https: await port("caddy", 443),
        http: await port("caddy", 80),
        origin: await port("web", 8080),
      };
      const request = client(opts);
      const serials = [];
      for (const name of ["ndverse.net", "www.ndverse.net"]) {
        const { cert } = await request("/", { name });
        assert.ok(cert.subjectaltname.split(", ").includes("DNS:" + name));
        assert.ok(Date.parse(cert.valid_to) > Date.now());
        serials.push(cert.fingerprint256);
      }
      return { opts, serials };
    } catch (error) {
      if (n === 39 || controller.signal.aborted) throw error;
      await delay(400);
    }
  }
}
async function start() {
  await isolation();
  console.log("Build real web and Caddy");
  await build("web", "caddy");
  await validate();
  await up("web");
  await up("caddy");
  const {
    HostConfig: h,
    Config: c,
    NetworkSettings: ns,
    Mounts,
  } = await inspect("caddy");
  assert.equal(c.User, "19041:19041");
  assert.deepEqual(h.CapDrop, ["ALL"]);
  assert.ok(
    h.ReadonlyRootfs &&
      !h.Privileged &&
      h.PidsLimit === 64 &&
      h.NanoCpus === 250000000 &&
      h.Memory === 192 * 1048576,
  );
  assert.ok(h.SecurityOpt.some((v) => v.includes("no-new-privileges")));
  assert.equal(h.LogConfig.Type, "local");
  assert.equal(h.RestartPolicy.Name, "unless-stopped");
  assert.deepEqual(
    Object.keys(ns.Networks).sort(),
    ["browsers", "origin", "uplink"].map((n) => id + "_" + n),
  );
  assert.deepEqual(
    Mounts.filter((v) => v.Type === "volume")
      .map((v) => v.Destination)
      .sort(),
    ["/config", "/data"],
  );
  const first = await certificates();
  console.log("Both TLS names verified");
  return first;
}
async function browser(ca) {
  await writeFile(tempDir + "/root.crt", ca + "\n", { flag: "wx" });
  console.log("Build isolated browser client");
  await build("client");
  await compose(
    [
      "run",
      "--rm",
      "-T",
      "--no-deps",
      "--entrypoint",
      "sh",
      "client",
      "-ec",
      "(update-ca-certificates >/dev/null && node --experimental-strip-types scripts/edge-browser.mjs) 2>&1",
    ],
    async (stream) => {
      const result = await collect(stream, forbidden);
      for (const line of result.split("\n")) {
        if (
          /^EDGE_BROWSER /.test(line) ||
          /Error:|^\s*at .*edge-browser|^\s*at .*production-browser|waiting for|ERR_CERT|SEC_ERROR/.test(
            line,
          )
        )
          console.log(line.slice(0, 200));
      }
      assert.equal(
        (result.match(/EDGE_BROWSER \w+ \d+ passed/g) ?? []).length,
        6,
      );
    },
  );
}
async function integration(first) {
  console.log("Redirects, isolation, cache and response policy");
  await verify(first.opts, plan, canary);
  await logs();
  console.log("Persistence across edge recreation");
  await owned(docker, id);
  await up("--force-recreate", "caddy");
  const second = await certificates();
  assert.deepEqual(second.serials, first.serials);
  assert.ok(second.opts.ca === first.opts.ca);
  const request = client(second.opts);
  console.log("Unavailable upstream");
  await compose(["stop", "web"]);
  const failure = await request("/?sensitive=" + canary, {
    headers: { Cookie: "viewer=" + canary, Authorization: "Bearer " + canary },
    keep: true,
  });
  assert.ok([502, 503, 504].includes(failure.status));
  assert.ok(!failure.text.includes(canary));
  assert.equal(failure.headers["cache-control"], "no-store");
  await logs();
  await compose(["start", "web"]);
  await up("web");
  assert.equal((await request("/")).status, 200);
  await forwarded(request);
  await release(request);
  await browser(second.opts.ca);
}
// Observe request headers inside nginx only during this disposable probe.
async function forwarded(request) {
  console.log("Verify untrusted forwarding and credentials at the upstream");
  const nginx = await readFile("production/nginx.conf", "utf8");
  const probe = nginx.replace(
    "location / {",
    `location / {
   add_header X-Test-Client "$http_x_forwarded_for";
   add_header X-Test-Site "$http_x_forwarded_proto://$http_x_forwarded_host";
   add_header X-Test-Spoof "$http_x_real_ip$http_forwarded$http_cookie$http_authorization$http_x_forwarded_port$http_x_original_url";`,
  );
  await writeFile(tempDir + "/nginx.conf", probe);
  const override = tempDir + "/headers.yaml";
  await writeFile(
    override,
    "services:\n  web:\n    volumes: ['" +
      tempDir +
      "/nginx.conf:/etc/nginx/nginx.conf:ro']\n",
  );
  await owned(docker, id);
  await compose(
    [
      "up",
      "-d",
      "--wait",
      "--no-deps",
      "--force-recreate",
      "--no-build",
      "web",
    ],
    undefined,
    ["-f", override],
  );
  const { headers: h } = await request("/", {
    headers: {
      "X-Forwarded-For": "203.0.113.8",
      "X-Forwarded-Host": "bad.invalid",
      "X-Forwarded-Proto": "http",
      "X-Forwarded-Port": "88",
      "X-Original-URL": "/debug",
      Forwarded: "for=203.0.113.8",
      "X-Real-IP": "203.0.113.8",
      Authorization: "Bearer " + canary,
      Cookie: "session=" + canary,
    },
  });
  assert.ok(!h["x-test-spoof"] && h["x-test-site"] === "https://ndverse.net");
  assert.ok(
    h["x-test-client"] &&
      !h["x-test-client"].includes(",") &&
      !h["x-test-client"].includes("203.0.113.8"),
  );
  await logs();
  await owned(docker, id);
  await up("--force-recreate", "web");
  assert.ok(!(await request("/")).headers["x-test-client"]);
}
async function release(request) {
  async function inventory(revision) {
    const active = await assets(request, plan, revision);
    const desktop = [];
    // Include lazy chunks and fonts that the initial HTML does not preload.
    for (const dir of ["assets", "social"]) {
      for (const name of (await exec("web", "ls", "-1", "/srv/" + dir)).split(
        "\n",
      )) {
        if (name === "licenses.md") continue;
        const path = "/" + dir + "/" + name;
        const r = await request(path);
        assert.equal(r.status, 200, path);
        assert.match(r.headers["cache-control"], /immutable/);
        if (dir === "assets" && name.endsWith(".webp")) {
          assert.match(r.headers["content-type"], /^image\/webp/);
          desktop.push(r.digest);
        }
        active.hashes.set(path, r.digest);
      }
    }
    assert.deepEqual(desktop.sort(), previews.map((item) => item.sha256).sort());
    return active;
  }
  const baseline = await inventory("baseline");
  console.log("Candidate and compatible rollback");
  await logs();
  tag = "candidate";
  // Change the JS hash in a throwaway build context, without touching the checkout.
  const copy = tempDir + "/candidate";
  for (const dir of [
    "app",
    "production",
    "production.Dockerfile",
    "production.Dockerfile.dockerignore",
  ])
    await cp(dir, copy + "/" + dir, {
      recursive: true,
      filter: (file) =>
        !["node_modules", "dist", ".local", ".e2e-local"].includes(
          file.split("/").at(-1),
        ),
    });
  await appendFile(
    copy + "/app/src/main.ts",
    '\ndocument.documentElement.dataset.edgeTrial = "candidate"\n',
  );
  await writeFile(
    tempDir + "/candidate.yaml",
    "services:\n  web:\n    build:\n      context: " + copy + "\n",
  );
  await compose(["build", "web"], discard, ["-f", tempDir + "/candidate.yaml"]);
  let previousAssets = baseline;
  for (const current of ["candidate", "baseline"]) {
    tag = current;
    previous = current === "baseline" ? "candidate" : "baseline";
    await build("web");
    await owned(docker, id);
    await up("--force-recreate", "web");
    const currentAssets = await inventory(current);
    assert.notEqual(currentAssets.js, previousAssets.js);
    for (const [path, digest] of previousAssets.hashes)
      assert.equal((await request(path)).digest, digest);
    previousAssets = currentAssets;
    await logs();
  }
}
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  await writeFile(config, override, { flag: "wx" });
  await owned(docker, id);
  try {
    const first = await start();
    if (mode === "integration") await integration(first);
    else await benchmark(first.opts, plan, exec);
  } finally {
    cleaning = true;
    await owned(docker, id);
    try {
      await logs();
    } finally {
      await compose(["--profile", "client", "down", "-v", "--remove-orphans"]);
      for (const suffix of [
        "client:ci",
        "edge:baseline",
        "web:baseline",
        "web:candidate",
        "web-pair:baseline-candidate",
        "web-pair:candidate-baseline",
      ]) {
        const ref = id + "-" + suffix;
        if (await docker(["image", "ls", "-q", ref]))
          await docker(["image", "rm", ref]);
      }
    }
  }
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
  await rm(tempDir, { recursive: true, force: true });
}
