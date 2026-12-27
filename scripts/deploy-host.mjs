import { libraryGuard } from "./deploy-integrity.mjs";
import { client } from "./edge-http.mjs";
import { hydrate, storeIndex } from "./deploy-index.mjs";
import { plan } from "./deploy-state.mjs";

import assert from "node:assert/strict";
import {
  readdir,
  rm,
  statfs,
  readFile,
  writeFile,
  mkdtemp,
  lstat,
} from "node:fs/promises";

import {
  checkImages,
  configVersion,
  verifyArchive,
  discard,
  staticTree,
} from "./deploy-release.mjs";
import { schema } from "./deploy-state.mjs";
import { readback, ready, selected } from "./deploy-check.mjs";
import { owned } from "./acceptance-docker.mjs";
export const volumes = ["pgdata", "media", "certificates", "edgeconfig"];
const service = {
  db: "db",
  api: "api",
  web: "web",
  caddy: "edge",
  migrate: "api",
  maintenance: "maintenance",
};
export async function capacity(path, bytes) {
  const { bavail, bsize, ffree } = await statfs(path);
  assert.ok(
    bavail * bsize > bytes && ffree > 10000,
    "Insufficient disk or inodes",
  );
  const mem = await readFile("/proc/meminfo", "utf8");
  assert.ok(
    Number(mem.match(/MemAvailable:\s+(\d+)/)[1]) > 1024 * 1024,
    "Insufficient memory",
  );
}
export function machine({
  docker,
  dir,
  id,
  secrets,
  rehearsal,
  options,
  current,
  browser,
}) {
  let override = dir + "/probe.json";
  const compose = (args, consume) =>
    docker(
      [
        "compose",
        "--env-file",
        "scripts/acceptance.env",
        "-p",
        id,
        "-f",
        "compose.production.yaml",
        "-f",
        "compose.edge.yaml",
        "-f",
        override,
        ...(rehearsal ? ["-f", dir + "/lab.yaml"] : []),
        ...args,
      ],
      consume,
    );
  const name = (role) => id + "-" + role + "-1";
  const exec = (role, ...args) => docker(["exec", name(role), ...args]);
  const sql = (q) =>
    exec("db", "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-d", "ndv", "-c", q);
  const run = (...args) =>
    compose(["run", "-T", "--rm", "--no-deps", "--pull", "never", ...args]);
  const maintenance = async (...args) =>
    JSON.parse(await run("maintenance", ...args));
  const configure = async (m, fallback, activate = false) => {
    override = dir + (activate ? "/images.json" : "/probe.json");
    const services = Object.fromEntries(
      Object.entries(service).map(([k, v]) => [
        k,
        { image: m.images[v].ref, pull_policy: "never" },
      ]),
    );
    if (fallback) services.web.volumes = [fallback + ":/previous:ro"];
    await writeFile(override, JSON.stringify({ services }));
    if (rehearsal) {
      const config = JSON.parse(await compose(["config", "--format", "json"]));
      assert.equal(config.services.caddy.environment.NDV_ISSUER, "internal");
      assert.equal(config.name, id);
      for (const s of Object.values(config.services))
        for (const p of s.ports ?? []) assert.equal(p.host_ip, "127.0.0.1");
    }
  };
  const up = (...names) =>
    compose([
      "up",
      "--no-deps",
      "--no-build",
      "--pull",
      "never",
      "-d",
      "--wait",
      "--wait-timeout",
      "75",
      ...names,
    ]);
  const journal = async () =>
    JSON.parse(
      await sql(
        "select coalesce(json_agg(json_build_array(version,hash) order by version),'[]') from ndv_migrations",
      ),
    );
  const binding = () => sql("select storage_id from media_binding");
  const generation = () => sql("select generation from catalog_publication");
  async function checkState(m, first = false) {
    await docker([
      "volume",
      "inspect",
      "--format",
      "{{.Name}}",
      ...(first ? ["pgdata", "media"] : volumes).map((v) => id + "_" + v),
    ]);
    assert.deepEqual(await journal(), schema(m), "Schema drift");
    assert.equal(await binding(), m.mediaUUID);
    assert.ok(
      m.generation && (await generation()) === m.generation,
      "Publication changed",
    );
    assert.match(m.mediaUUID, /^[0-9a-f-]{36}$/);
  }
  async function live(m) {
    await checkState(m);
    const names = ["db", "api", "web", "caddy"];
    const rows = await docker([
      "inspect",
      "--format",
      "{{.Image}} {{.State.Health.Status}}",
      ...names.map(name),
    ]);
    assert.deepEqual(
      rows.split("\n"),
      names.map((k) => m.images[service[k]].digest + " healthy"),
    );
    assert.equal(
      (await exec("api", "cat", "/data/media/.ndv-media")).split(":").at(-1),
      m.mediaUUID,
    );
    await apiCheck();
    await ready(await options(), m.sha);
  }
  async function canRestore(m) {
    await checkImages(docker, m);
    await checkState(m);
  }
  async function platform(m) {
    assert.equal(m.config, await configVersion());
    const data = await docker([
      "info",
      "--format",
      "{{.Architecture}} {{.DockerRootDir}}",
    ]);
    const [, root] = data.match(/^(?:x86_64|amd64) (\/.+)$/);
    await capacity(dir, 512 * 1024 ** 2);
    await capacity(
      rehearsal ? "/" : root,
      1024 ** 3 + Object.values(m.images).reduce((n, i) => n + i.size, 0),
    );
    for (const role of ["runtime", "owner", "migrator"]) {
      const f = await lstat(secrets + "/" + role);
      assert.ok(
        f.isFile() &&
          f.uid === 0 &&
          f.gid === 19040 &&
          (f.mode & 511) === 0o440,
      );
    }
    if (rehearsal) await owned(docker, id);
  }
  async function services() {
    const result = {};
    for (const role of ["db", "api", "web", "caddy"]) {
      const report = await docker([
        "inspect",
        "--type",
        "container",
        "--format",
        '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Running}} {{if .State.Health}}{{.State.Health.Status}}{{else}}unknown{{end}} {{.Image}}',
        name(role),
      ]).catch(() => null);
      if (!report) {
        result[role] = { health: "missing" };
        continue;
      }
      const [project, key, running, health, image] = report.split(" ");
      assert.ok(project === id && key === role, "Foreign service");
      result[role] = { health: running === "true" ? health : "stopped", image };
    }
    return result;
  }
  async function ownership(m, other) {
    if (rehearsal) await owned(docker, id);
    for (const [kind, keys] of [
      ["volume", volumes],
      ["network", ["origin", "data", "uplink"]],
    ]) {
      const labels = await docker([
        kind,
        "inspect",
        "--format",
        '{{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.' +
          kind +
          '"}}',
        ...keys.map((v) => id + "_" + v),
      ]);
      assert.deepEqual(
        labels.split("\n"),
        keys.map((v) => id + " " + v),
        "Foreign resource",
      );
    }
    const report = await services();
    for (const [role, { image }] of Object.entries(report)) {
      if (!image) {
        const present = await docker([
          "ps",
          "-aq",
          "--filter",
          "name=^/" + name(role) + "$",
        ]);
        assert.ok(!present && role !== "db", "Unknown service identity");
      } else
        assert.ok(
          [
            m.images[service[role]].digest,
            other?.images[service[role]].digest,
          ].includes(image),
          "Unrecognized running image",
        );
    }
    assert.equal(report.db.health, "healthy", "PostgreSQL unavailable");
    for (const [role, destination, volume] of [
      ["db", "/var/lib/postgresql/data", "pgdata"],
      ["api", "/data/media", "media"],
      ["caddy", "/data", "certificates"],
      ["caddy", "/config", "edgeconfig"],
    ]) {
      if (!report[role].image) continue;
      const mount = await docker([
        "inspect",
        "--format",
        '{{range .Mounts}}{{if eq .Destination "' +
          destination +
          '"}}{{.Name}}{{end}}{{end}}',
        name(role),
      ]);
      assert.equal(mount, id + "_" + volume, "Foreign mount");
    }
    return report;
  }
  const apiCheck = () =>
    exec(
      "api",
      "node",
      "-e",
      "Promise.all(['/health/ready','/api/v1/catalog'].map(p=>fetch('http://127.0.0.1:3000'+p).then(r=>{if(!r.ok)process.exit(1)})))",
    );
  async function media(m) {
    await configure(m);
    assert.equal(
      (
        await run(
          "--entrypoint",
          "cat",
          "maintenance",
          "/data/media/.ndv-media",
        )
      )
        .split(":")
        .at(-1),
      m.mediaUUID,
      "Media UUID",
    );
    assert.ok((await maintenance("verify")).ready, "Media integrity");
  }
  const safe = async (work) => {
    try {
      await work();
      return true;
    } catch {
      return false;
    }
  };
  async function diagnose(active, previous, pending) {
    const reasons = [];
    const check = async (reason, work) => {
      const ok = await safe(work);
      if (!ok) reasons.push(reason);
      return ok;
    };
    const report = await services().catch(() => ({}));
    const states = Object.fromEntries(
      ["db", "web", "api", "caddy"].map((r) => [
        r,
        report[r]?.health ?? "unknown",
      ]),
    );
    if (!active)
      return {
        services: states,
        postgres: false,
        media: false,
        api: false,
        https: false,
        site: false,
        rollback: false,
        reasons: ["uninitialized"],
        operator: true,
      };
    const trusted = (role) =>
      [active, pending?.candidate].some(
        (m) => m && report[role]?.image === m.images[service[role]].digest,
      );
    const postgres = await check("postgres", async () => {
      assert.ok(trusted("db"));
      await exec("db", "ndv-db", "ready");
    });
    const api = trusted("api") && (await safe(apiCheck));
    const https = await safe(async () => {
      await client(await options())("/", { timeout: 3000 });
    });
    const site =
      https &&
      (await safe(async () =>
        readback(await options(), await hydrate(dir, active), 1),
      ));
    if (pending) reasons.push("pending");
    if (!previous) reasons.push("no-previous");
    const target = previous ?? active;
    if (previous)
      await check("incompatible", () => plan(active, previous, true));
    const resources = await check("resources", () =>
      ownership(active, pending?.candidate),
    );
    await check("capacity-config", () => platform(target));
    const images = await check("images", () => checkImages(docker, target));
    await check("index", () => hydrate(dir, target));
    const db = postgres && (await check("state", () => checkState(target)));
    const storage = !!(
      db &&
      images &&
      resources &&
      (await check("media", () => media(target)))
    );
    return {
      services: states,
      postgres,
      api,
      https,
      site,
      media: storage,
      rollback: !reasons.length,
      reasons,
      operator:
        !!pending ||
        !(await safe(() => checkImages(docker, active))) ||
        reasons.some((r) => r !== "no-previous") ||
        !api ||
        !site ||
        Object.values(states).some((s) => s !== "healthy"),
    };
  }
  const userData = async () =>
    sql(
      "select " +
        [
          "users",
          "libraries",
          "saved_works",
          "release_bookmarks",
          "library_folders",
          "folder_members",
          "library_versions",
          "library_receipts",
        ]
          .map(
            (t) =>
              "(select row(count(*),bit_xor(hashtextextended(i::text,0)))::text from " +
              t +
              " i)",
          )
          .join(","),
    );
  async function recoverable(m, other) {
    await platform(m);
    const report = await ownership(m, other);
    await exec("db", "ndv-db", "ready");
    await canRestore(m);
    await hydrate(dir, m);
    await media(m);
    return report;
  }
  async function preflight(active, m, rollback) {
    if (!active) {
      await platform(m);
      assert.equal(
        await docker([
          "volume",
          "ls",
          "-q",
          "--filter",
          "label=com.docker.compose.project=" + id,
        ]),
        "",
      );
      return [];
    }
    if (!rollback) {
      await ownership(active);
      await platform(m);
      await live(active);
      await exec("db", "ndv-db", "ready");
      await checkImages(docker, active);
      await media(active);
      await readback(await options(), await hydrate(dir, active));
      return [];
    }
    const stats = await recoverable(m, active);
    const force = ["api", "web", "caddy"].filter(
      (r) => stats[r].health !== "healthy",
    );
    if (!force.includes("api") && !(await safe(apiCheck))) force.push("api");
    const website = await safe(async () =>
      readback(await options(), await hydrate(dir, active), 1),
    );
    if (!website && !force.includes("web")) force.push("web");
    if (!website && stats.web.health === "healthy" && !force.includes("caddy"))
      force.push("caddy");
    if (
      !(await safe(() => checkImages(docker, active))) &&
      !force.includes("web")
    )
      force.push("web");
    return force;
  }

  async function load(m, path) {
    await verifyArchive(path, m);
    await storeIndex(dir, m, path);
    await docker(["image", "load", "-i", path], discard);
    await checkImages(docker, m);
  }
  async function stage(m, old, change) {
    m = await hydrate(dir, m);
    await configure(m);
    await checkState(m, !old);
    assert.equal(
      (await staticTree(docker, m.images.web.ref, Object.keys(m.site.files)))
        .sha256,
      m.site.sha256,
    );
    await run(
      "--entrypoint",
      "sh",
      "web",
      "-ec",
      "nginx -t && nginx && wget -qO- http://127.0.0.1:8080/revision.json | grep -q " +
        m.sha,
    );
    if (change.includes("caddy"))
      await docker([
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        "none",
        "--cap-drop=ALL",
        "--memory=192m",
        "--cpus=.25",
        "-e",
        "NDV_ISSUER=" + (rehearsal ? "internal" : "acme"),
        m.images.edge.ref,
        "validate",
        "--config",
        "/etc/caddy/Caddyfile",
        "--adapter",
        "caddyfile",
      ]);
    if (change.includes("api"))
      await run(
        "--entrypoint",
        "sh",
        "api",
        "-ec",
        `node dist/main.js &
 node -e 'let n=0;setInterval(async()=>{if(++n>80)process.exit(1);try{const r=await fetch("http://127.0.0.1:3000/health/ready");if(r.ok)process.exit(0)}catch{}},250)'`,
      );
  }
  async function switchTo(m, old, change, force = [], recovery = false) {
    let fallback;
    if (
      old &&
      !force.length &&
      old.publication === m.publication &&
      change.includes("web") &&
      (await safe(() => checkImages(docker, old)))
    ) {
      fallback = await mkdtemp(dir + "/adjacent-");
      // Only the two hashed namespaces reachable through NDV-041 nginx.
      await docker([
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        "none",
        "--cap-drop=ALL",
        "--user",
        process.getuid() + ":" + process.getgid(),
        "--entrypoint",
        "sh",
        "-v",
        fallback + ":/out",
        old.images.web.ref,
        "-ec",
        "cp -R /srv/assets /srv/social /out/ && chmod 755 /out",
      ]).catch(async (error) => {
        await rm(fallback, { recursive: true, force: true });
        fallback = undefined;
        if (!recovery) throw error;
        await platform(m);
      });
    }
    await configure(m, fallback, true);
    await checkState(m, !old);
    // Compose can stop dependents together before waiting for API readiness.
    // Keep serving the old site throughout unrelated service health checks.
    for (const role of change)
      await up(...(force.includes(role) ? ["--force-recreate"] : []), role);
    await cleanup();
  }
  async function cleanup() {
    const ids = await docker(["ps", "-aq"]);
    const mounted = ids
      ? (
          await docker([
            "inspect",
            "--format",
            "{{range .Mounts}}{{println .Source}}{{end}}",
            ...ids.split(/\s+/),
          ])
        ).split("\n")
      : [];
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^adjacent-[a-zA-Z0-9]{6}$/.test(item.name))
        continue;
      const path = dir + "/" + item.name;
      if (!mounted.some((p) => p === path || p.startsWith(path + "/")))
        await rm(path, { recursive: true });
    }
  }
  async function verify(m, onReady) {
    m = await hydrate(dir, m);
    await live(m);
    onReady?.();
    await readback(await options(), m);
    await browser(m.sha, selected(m));
  }
  return {
    id,
    dir,
    compose,
    configure,
    up,
    exec,
    sql,
    run,
    maintenance,
    binding,
    generation,
    journal,
    preflight,
    ownership,
    diagnose,
    userData,
    guard: libraryGuard(dir, docker, name("db")),
    recoverable,
    cleanup,
    current,
    load,
    canRestore,
    stage,
    switchTo,
    verify,
    rehearsal,
  };
}
