import assert from "node:assert/strict";
import { statfs, readFile, writeFile, mkdtemp, lstat } from "node:fs/promises";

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
  const override = dir + "/images.json";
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
  const configure = async (m, fallback) => {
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
    await exec(
      "api",
      "node",
      "-e",
      "Promise.all(['/health/ready','/api/v1/catalog'].map(p=>fetch('http://127.0.0.1:3000'+p).then(r=>{if(!r.ok)process.exit(1)})))",
    );
    await ready(await options(), m.sha);
  }
  async function canRestore(m) {
    await checkImages(docker, m);
    await checkState(m);
  }
  async function preflight(active, m) {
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
    if (!active) {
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
      return;
    }
    await live(active);
    await exec("db", "ndv-db", "ready");
    await checkImages(docker, active);
    await configure(active);
    assert.ok((await maintenance("verify")).ready);
  }
  async function load(m, path) {
    await verifyArchive(path, m);
    await docker(["image", "load", "-i", path], discard);
    await checkImages(docker, m);
  }
  async function stage(m, old, change) {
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
  async function switchTo(m, old, change) {
    let fallback;
    if (old && old.publication === m.publication && change.includes("web")) {
      fallback = await mkdtemp(dir + "/adjacent-");
      // Only the two hashed namespaces reachable through NDV-041 nginx.
      await docker([
        "run",
        "--rm",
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
      ]);
    }
    await configure(m, fallback);
    await checkState(m, !old);
    // Compose can stop dependents together before waiting for API readiness.
    // Keep serving the old site throughout unrelated service health checks.
    for (const role of change) await up(role);
  }
  async function verify(m) {
    await live(m);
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
    current,
    load,
    canRestore,
    stage,
    switchTo,
    verify,
    rehearsal,
  };
}
