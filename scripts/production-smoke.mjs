import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { command, collect, Failed } from "./production-command.mjs";
import { scanSite } from "./production-archive.mjs";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  writeFile,
  readFile,
  rm,
  stat,
  rename,
} from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { localDocker, owned } from "./acceptance-docker.mjs";
import { checkWeb, original } from "./production-browser.mjs";
import { planGallery, projection } from "./production-catalog.mjs";
import history from "../app/src/content/published.json" with { type: "json" };

assert.equal(process.platform, "linux");
assert.equal(
  process.argv[2],
  "--provision",
  "Run on a disposable Linux host with --provision and non-interactive sudo",
);
const gallery = planGallery(history);
const id = "ndv40-" + randomBytes(10).toString("hex");
const roles = ["owner", "migrator", "runtime"];
const services = ["db", "api", "web", "migrate"];
const labels = { "ndv.acceptance": id };
const tagged = (names) =>
  Object.fromEntries(names.map((name) => [name, { labels }]));
const tokens = [];
function safe(value) {
  if (tokens.some((v) => value.includes(v)))
    throw Error("Credential canary leak");
  return value;
}
const metrics = {};
const durations = async (label, work) => {
  console.log(label);
  const started = performance.now();
  await work();
  metrics[label] = Math.round(performance.now() - started);
};
const quantiles = (samples) => {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map(
    (q) => +samples[Math.ceil(q * samples.length) - 1].toFixed(2),
  );
};
let tag = "baseline";
let secretDir;
const controller = new AbortController();
let cleaning = false;
const discard = (stream) => collect(stream, tokens, 0);
const execute = (args, env, consume) =>
  command("docker", args, {
    env: { ...env, NDV_TAG: tag, NDV_SECRET_DIR: secretDir },
    tokens,
    consume,
    signal: cleaning ? undefined : controller.signal,
  });
const docker = await localDocker(process.env, execute);
const temp = await mkdtemp(tmpdir() + "/" + id + "-");
const override = temp + "/probe.json";
const composeStream = (consume, ...args) =>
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
      override,
      ...args,
    ],
    consume,
  );
const compose = (...args) => composeStream(undefined, ...args);
const logs = () => composeStream(discard, "logs", "--no-color");
const exec = (service, ...args) => compose("exec", "-T", service, ...args);
const api = (code) => exec("api", "node", "-e", code);
const sql = (query) =>
  exec("db", "psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-d", "ndv", "-c", query);
const up = (...options) =>
  compose(
    "up",
    "-d",
    "--wait",
    "--wait-timeout",
    "120",
    "--pull",
    "never",
    ...options,
  );
const down = async () => {
  await owned(docker, id);
  await logs();
  await compose("down");
};
const maintenance = async (...args) =>
  JSON.parse(
    await compose("run", "--rm", "--no-deps", "-T", "maintenance", ...args),
  );
const library = async (action) =>
  compose(
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "migrate",
    "node",
    "-e",
    await readFile("scripts/production-library.cjs", "utf8"),
    action,
    String(gallery.selected.work.id),
  );
const http = async (path, status) =>
  api(`
  fetch("http://127.0.0.1:3000${path}").then(r=>{if(r.status!==${status})throw Error("HTTP "+r.status)})
`);
const port = async () => {
  const endpoint = await compose("port", "web", "8080");
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  return "http://" + endpoint + "/";
};
const state = () =>
  sql(`select json_build_array(
  (select storage_id from media_binding),
  (select md5(string_agg(i::text,',' order by i::text)) from catalog_identities i),
  (select md5(string_agg(r::text,',' order by r::text)) from library_receipts r),
  (select md5(string_agg(i::text,',' order by i::text)) from catalog_imports i),
  (select generation from catalog_publication))`);
const inspect = async (service) =>
  JSON.parse(await docker(["inspect", await compose("ps", "-aq", service)]))[0];
async function isolation() {
  const limits = {
    db: [0.65, 1024, 96],
    api: [0.65, 640, 80],
    migrate: [0.3, 384, 64],
    web: [0.15, 96, 32],
  };
  for (const service of services) {
    const { HostConfig: h, Config: c, Mounts, State } = await inspect(service);
    const [cpu, mem, pids] = limits[service];
    assert.deepEqual(
      [h.NanoCpus, h.Memory, h.PidsLimit],
      [cpu * 1e9, mem * 1048576, pids],
    );
    assert.ok(!State.OOMKilled && c.User && !["0", "root"].includes(c.User));
    assert.equal(h.LogConfig.Type, "local");
    assert.equal(h.LogConfig.Config["max-size"], "5m");
    assert.ok(
      !h.Privileged && !Mounts.some((m) => m.Source.includes("docker.sock")),
    );
    if (service !== "web")
      assert.equal(Object.keys(h.PortBindings ?? {}).length, 0);
    if (service !== "db") assert.ok(h.ReadonlyRootfs);
    if (["api", "migrate"].includes(service)) {
      assert.equal(
        Mounts.find((m) => m.Destination === "/data/media").RW,
        false,
      );
      assert.deepEqual(
        Mounts.filter((m) => m.Type === "bind").map((m) => m.Destination),
        ["/run/secrets/" + (service === "api" ? "runtime" : "migrator")],
      );
    }
    if (service === "migrate") assert.equal(State.ExitCode, 0);
  }
  for (const name of ["data", "origin"])
    assert.equal(
      await docker([
        "network",
        "inspect",
        "--format",
        "{{.Internal}}",
        id + "_" + name,
      ]),
      "true",
    );
  await assert.rejects(exec("api", "touch", "/data/media/forbidden"), Failed);
  await composeStream(
    (stream) => scanSite(stream, { required: gallery.required, tokens }),
    "exec",
    "-T",
    "web",
    "tar",
    "-cf",
    "-",
    "-C",
    "/srv",
    ".",
  );
  await assert.rejects(
    exec("web", "wget", "-T", "2", "-O", "-", "http://db:5432/"),
    Failed,
  );
  await api(`const fs=require('node:fs');
    if(fs.existsSync('src')||fs.existsSync('node_modules/tsx')||fs.existsSync('test'))throw Error("development files");
    const db=require("./dist/bootstrap").database();
    db.query("SELECT * FROM library_receipts").then(()=>{throw Error("unexpected access")}, e=>{if(e.code!=="42501")throw e}).finally(()=>db.end())`);
  for (const path of [
    "/api/v1/me",
    "/api/v1/me/library",
    "/api/v1/auth/register",
    "/api/v1/author/publications",
  ])
    await http(path, 404);
  await api(`(async () => {
    for (const path of ['/api/v1/auth/register','/api/v1/auth/login','/api/v1/me/library/operations','/api/v1/author/publications']) {
      const r = await fetch('http://127.0.0.1:3000'+path,{ method:'POST', headers:{Origin:'http://127.0.0.1:5173'} });
      if (r.status !== 404) throw Error('Unexpected mutation endpoint');
    }
  })()`);
  assert.equal(
    await sql(
      "select count(*) from pg_roles where rolname like 'ndv_%' and (rolsuper or rolcreaterole or rolcreatedb or rolbypassrls)",
    ),
    "0",
  );
}
async function cgroups() {
  return Promise.all(
    ["db", "api", "web"].map(async (name) => {
      const values = await exec(
        name,
        "sh",
        "-c",
        "cd /sys/fs/cgroup && cat memory.current && grep '^usage_usec ' cpu.stat && grep '^oom_kill ' memory.events && cat memory.max cpu.max pids.max",
      );
      const [memory, , us, , oom, limit, quota, period, pids] =
        values.split(/\s+/);
      assert.equal(oom, "0");
      assert.ok(+memory < +limit && +quota / +period < 1 && +pids > 0);
      return {
        name,
        memory: +memory,
        us: +us,
        limit: +limit,
        cpu: +quota / +period,
        pids: +pids,
      };
    }),
  );
}
async function benchmark(base) {
  const before = await cgroups();
  const start = performance.now();
  const path = gallery.selected.path;
  const samples = [];
  for (let i = 0; i < 105; i++) {
    const t = performance.now();
    const res = await fetch(base + path);
    assert.ok(res.ok);
    await res.arrayBuffer();
    if (i >= 5) samples.push(performance.now() - t);
  }
  metrics.htmlMs = quantiles(samples);
  const internal = JSON.parse(
    await api(`(async()=>{
    const times=[];
    for(let i=0;i<105;i++){
      const t=performance.now();
      const r=await fetch('http://127.0.0.1:3000/api/v1/catalog');
      if(!r.ok)throw Error('catalog');
      await r.arrayBuffer();
      if(i>=5)times.push(performance.now()-t);
    }
    console.log(JSON.stringify(times))
  })()`),
  );
  metrics.catalogMs = quantiles(internal);
  const after = await cgroups();
  metrics.windowMs = Math.round(performance.now() - start);
  metrics.usage = after.map(({ us, ...row }, i) => ({
    ...row,
    cpuPercent: +((us - before[i].us) / metrics.windowMs / 10).toFixed(2),
  }));
  metrics.volumeKiB = [
    await exec("db", "du", "-sk", "/var/lib/postgresql/data"),
    await exec("api", "du", "-sk", "/data/media"),
  ].map((x) => parseInt(x));
}
// Run only on an isolated Linux runner. The unprivileged driver owns the
// private directory for cleanup. Each file retains its production uid/gid/mode.
const sudo = (...args) => command("sudo", ["-n", ...args], { timeout: 15000 });
async function provision(dir) {
  try {
    await sudo("bash", "production/provision.sh", dir);
  } finally {
    await sudo("chown", String(process.getuid()), dir);
  }
  for (const role of roles) {
    const path = dir + "/" + role;
    const { mode, uid, gid } = await stat(path);
    assert.deepEqual([mode & 0o777, uid, gid], [0o440, 0, 19040]);
    const secret = await sudo("cat", path);
    if (!/^[a-f0-9]{64}$/.test(secret) || tokens.includes(secret))
      throw Error("Invalid synthetic secret");
    tokens.push(secret);
  }
  console.log("Verified provisioned files root:19040 0440");
}

async function rejectCredentials() {
  const check = () => compose("run", "--rm", "--no-deps", "-T", "db", "check");
  await check();
  const file = secretDir + "/runtime";
  await rename(file, file + ".held");
  try {
    await assert.rejects(check, Failed);
    for (const invalid of ["", "malformed", tokens[1]]) {
      await writeFile(file, invalid + "\n", { flag: "wx", mode: 0o440 });
      await sudo("chown", "root:19040", file);
      await assert.rejects(check, Failed);
      await rm(file);
    }
  } finally {
    await rename(file + ".held", file);
  }
}

async function run() {
  const config = JSON.parse(await compose("config", "--format", "json"));
  assert.equal(config.name, id);
  assert.equal(config.services.web.ports[0].host_ip, "127.0.0.1");
  for (const name of ["db", "api", "migrate"])
    assert.ok(!config.services[name].ports?.length);
  await durations("buildMs", () =>
    composeStream(discard, "--profile", "maintenance", "build", "--no-cache"),
  );
  metrics.images = {};
  for (const name of ["db", "api", "web", "maintenance"]) {
    const ref = id + "-" + name + ":" + tag;
    const image = JSON.parse(await docker(["image", "inspect", ref]))[0];
    assert.equal(image.Architecture, "amd64");
    metrics.images[name] = { bytes: image.Size, id: image.Id };
    await docker(["history", "--no-trunc", ref], discard);
  }
  await docker(
    [
      "image",
      "save",
      ...Object.keys(metrics.images).map((name) => id + "-" + name + ":" + tag),
    ],
    discard,
  );
  console.log("Credential rejection");
  await rejectCredentials();
  await durations("firstMs", () => up());
  metrics.migration = JSON.parse(
    (await compose("logs", "--tail", "20", "--no-log-prefix", "migrate"))
      .split("\n")
      .find((x) => x.startsWith("{")),
  );
  await isolation();
  await http("/health/ready", 200);
  await http("/api/v1/catalog", 503);
  assert.equal(await sql("select count(*) from works"), "0");
  await exec("api", "test", "!", "-e", "/data/media/.ndv-media");
  console.log("Explicit seed");
  await maintenance("init");
  for (const action of ["catalog", "media"]) {
    const plan = await maintenance(action);
    assert.ok(plan.canApply && plan.token);
    await assert.rejects(maintenance(action, "0".repeat(64)), Failed);
    const { canApply, maxRSS, cpuUs } = await maintenance(action, plan.token);
    assert.ok(canApply && maxRSS > 0 && cpuUs > 0);
    metrics[action + "Apply"] = { maxRSS, cpuUs };
  }
  assert.ok((await maintenance("verify")).ready);
  await library("save");
  const expected = await state();
  const marker = await exec("api", "cat", "/data/media/.ndv-media");
  assert.ok(expected.includes(marker.split(":").at(-1)));
  const digests = {};
  for (const work of gallery.works)
    digests[work.id] = createHash("sha256")
      .update(await original(work.variants.download))
      .digest("hex");
  const expectedCatalog = createHash("sha256")
    .update(projection(gallery, digests))
    .digest("hex");
  const verify = async () => {
    for (const [service, role] of [
      ["api", "runtime"],
      ["db", "owner"],
      ["db", "migrator"],
      ["db", "runtime"],
    ]) {
      assert.equal(
        await exec(service, "stat", "-c", "%u:%g:%a", "/run/secrets/" + role),
        "0:19040:440",
      );
    }
    assert.equal(await state(), expected);
    assert.equal(await exec("api", "cat", "/data/media/.ndv-media"), marker);
    assert.ok((await maintenance("verify")).ready);
    await library("replay");
    const result = await api(`(async()=>{
      const base="http://127.0.0.1:3000";
      const {catalog}=await (await fetch(base+"/api/v1/catalog")).json();
      const {createHash}=require("node:crypto");
      const digests={};
      for(const w of catalog.works){
        const r=await fetch(base+w.variants.download.url);
        if(!r.ok) throw Error("download failed");
        const hash=createHash("sha256");
        for await(const chunk of r.body) hash.update(chunk);
        digests[w.id]=hash.digest("hex");
      }
      const data=(${projection.toString()})(catalog,digests);
      console.log(createHash("sha256").update(data).digest("hex"));
    })()`);
    assert.equal(result, expectedCatalog);
  };
  await verify();
  console.log("Missing bound marker");
  const moveMarker = (from, to) =>
    compose(
      "run",
      "--rm",
      "--no-deps",
      "-T",
      "--entrypoint",
      "mv",
      "maintenance",
      "/data/media/" + from,
      "/data/media/" + to,
    );
  await moveMarker(".ndv-media", ".held");
  try {
    await http("/health/ready", 503);
    await http("/api/v1/catalog", 503);
    await assert.rejects(maintenance("init"), Failed);
    await exec("api", "test", "!", "-e", "/data/media/.ndv-media");
  } finally {
    await moveMarker(".held", ".ndv-media");
  }
  await http("/health/ready", 200);
  console.log("Static origin and browser");
  await checkWeb(await port(), gallery, tag);
  await benchmark(await port());
  console.log("MEASURED", JSON.stringify(metrics));
  await compose("stop");
  await durations("secondMs", () => up());
  await verify();
  await durations("recreateMs", () => up("--force-recreate"));
  await verify();
  console.log("Database outage");
  const apiId = await compose("ps", "-q", "api");
  await compose("stop", "db");
  await http("/health/live", 200);
  await http("/health/ready", 503);
  await http("/api/v1/catalog", 503);
  await durations("recoveryMs", async () => {
    await compose("start", "db");
    for (let i = 0; i < 30; i++) {
      try {
        await http("/health/ready", 200);
        return;
      } catch (e) {
        if (!(e instanceof Failed)) throw e;
        await delay(500);
      }
    }
    throw Error("No recovery");
  });
  assert.equal(await compose("ps", "-q", "api"), apiId);
  await verify();
  console.log("Failed migration");
  await sql(
    "insert into ndv_migrations(version,hash) values(99999,'synthetic')",
  );
  await down();
  await assert.rejects(up(), Failed);
  assert.equal((await inspect("migrate")).State.ExitCode, 1);
  assert.ok(!(await inspect("api")).State.Running);
  assert.ok(
    (await compose("logs", "--tail", "20", "migrate")).includes(
      "Incompatible catalog migration history",
    ),
  );
  await sql(
    "delete from ndv_migrations where version=99999 and hash='synthetic'",
  );
  await up();
  await verify();
  console.log("Rotate credentials");
  await down();
  secretDir = temp + "/second";
  await compose("up", "--no-deps", "-d", "db");
  await assert.rejects(
    compose("run", "--rm", "--no-deps", "-T", "migrate"),
    Failed,
  );
  await exec("db", "ndv-db", "rotate");
  await up();
  await verify();
  console.log("Compatible release and rollback");
  const prior = (await inspect("web")).Image;
  const priorApi = (await inspect("api")).Image;
  tag = "candidate";
  await composeStream(discard, "build", "api", "web");
  await up("--no-deps", "api", "web");
  assert.notEqual((await inspect("web")).Image, prior);
  assert.notEqual((await inspect("api")).Image, priorApi);
  const revision = async () =>
    assert.equal(
      (await (await fetch((await port()) + "revision.json")).json()).revision,
      tag,
    );
  await revision();
  tag = "baseline";
  await up("--no-deps", "api", "web");
  assert.equal((await inspect("web")).Image, prior);
  assert.equal((await inspect("api")).Image, priorApi);
  await revision();
  await verify();
  await library("undo");
  console.log("NDV040", JSON.stringify(metrics));
}

const overrideServices = tagged([...services, "maintenance"]);
Object.assign(overrideServices.web, {
  networks: ["origin", "probe"],
  ports: ["127.0.0.1::8080"],
});
const interrupt = () => controller.abort();
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  await writeFile(
    override,
    JSON.stringify({
      services: overrideServices,
      networks: tagged(["origin", "data", "probe"]),
      volumes: tagged(["pgdata", "media"]),
    }),
  );
  secretDir = temp + "/first";
  await provision(secretDir);
  await provision(temp + "/second");
  await owned(docker, id);
  try {
    await run();
  } finally {
    cleaning = true;
    await owned(docker, id);
    try {
      await logs();
    } finally {
      await compose("--profile", "maintenance", "down", "-v", "--rmi", "all");
      for (const name of ["api", "web"]) {
        const ref = id + "-" + name + ":candidate";
        if (await docker(["image", "ls", "-q", ref]))
          await docker(["image", "rm", ref]);
      }
    }
  }
} catch (error) {
  console.error(safe(String(error.stack)));
  process.exitCode = 1;
} finally {
  process.off("SIGINT", interrupt);
  process.off("SIGTERM", interrupt);
  await rm(temp, { recursive: true, force: true });
}
