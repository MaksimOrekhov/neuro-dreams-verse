import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { createReadStream } from "node:fs";
import { mkdtemp, writeFile, readFile, rm, chmod } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { localDocker, owned } from "./acceptance-docker.mjs";
import { checkWeb, works, original } from "./production-browser.mjs";

assert.equal(process.platform, "linux");
const id = "ndv40-" + randomBytes(10).toString("hex");
const roles = ["owner", "migrator", "runtime"];
const services = ["db", "api", "web", "migrate"];
const labels = { "ndv.acceptance": id };
const tagged = (names) =>
  Object.fromEntries(names.map((name) => [name, { labels }]));
const tokens = [];
const generate = () => {
  const value = randomBytes(32).toString("hex");
  tokens.push(value);
  return value;
};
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
class Failed extends Error {}
let tag = "baseline";
const temp = await mkdtemp(tmpdir() + "/" + id + "-");
const override = temp + "/probe.json";
const execute = async (args, env) => {
  let result;
  try {
    result = await promisify(execFile)("docker", args, {
      env: { ...env, NDV_TAG: tag, NDV_SECRET_DIR: temp },
      maxBuffer: 16 * 1024 * 1024,
      timeout: 600000,
    });
  } catch (e) {
    const message = safe((e.stdout ?? "") + (e.stderr ?? ""));
    if (typeof e.code !== "number" || e.killed)
      throw Error("Docker unavailable or timed out");
    throw new Failed(message.slice(-1800));
  }
  safe(result.stderr);
  return safe(result.stdout.trim());
};
const docker = await localDocker(process.env, execute);
const compose = (...args) =>
  docker([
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
  ]);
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
  await compose("logs", "--no-color");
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
  const files = await exec("web", "tar", "-cf", "-", "-C", "/srv", ".");
  assert.ok(files.includes("revision.json"));
  assert.ok(
    !/NDV_PRIVATE_CANARY|PGPASSWORD|APPROVE-TEST-|\/api\/v1|art0\.webp|holly-archer|\.map\x00/.test(
      files,
    ),
    "Unexpected private or sample artifact",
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
  const path = "wallpapers/" + works[0].slug + "/";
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
async function write(role, value) {
  const path = temp + "/" + role;
  // Synthetic only. Private parent, readable through Compose's individual file mounts.
  await rm(path, { force: true });
  await writeFile(path, value + "\n");
  await chmod(path, 0o444);
}
async function scanImages(refs) {
  // Inspect the saved archive, including intermediate layer bytes where uncompressed.
  // The served filesystem is checked separately, regardless of layer compression.
  const path = temp + "/images.tar";
  await docker(["image", "save", "-o", path, ...refs]);
  const needles = tokens.map((value) => Buffer.from(value));
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(path, {
    highWaterMark: 1024 * 1024,
  })) {
    const data = Buffer.concat([tail, chunk]);
    if (needles.some((needle) => data.includes(needle)))
      throw Error("Image canary leak");
    tail = data.subarray(-63);
  }
  await rm(path);
}
async function run() {
  const config = JSON.parse(await compose("config", "--format", "json"));
  assert.equal(config.name, id);
  assert.equal(config.services.web.ports[0].host_ip, "127.0.0.1");
  for (const name of ["db", "api", "migrate"])
    assert.ok(!config.services[name].ports?.length);
  await durations("buildMs", () =>
    compose("--profile", "maintenance", "build", "--no-cache"),
  );
  metrics.images = {};
  for (const name of ["db", "api", "web", "maintenance"]) {
    const ref = id + "-" + name + ":" + tag;
    const image = JSON.parse(await docker(["image", "inspect", ref]))[0];
    assert.equal(image.Architecture, "amd64");
    metrics.images[name] = { bytes: image.Size, id: image.Id };
    await docker(["history", "--no-trunc", ref]);
  }
  await scanImages(
    Object.keys(metrics.images).map((name) => id + "-" + name + ":" + tag),
  );
  console.log("Credential rejection");
  const check = () => compose("run", "--rm", "--no-deps", "-T", "db", "check");
  await check();
  await rm(temp + "/owner");
  await assert.rejects(check, Failed);
  await write("owner", generate());
  for (const invalid of ["", "malformed", tokens[1]]) {
    await write("runtime", invalid);
    await assert.rejects(check, Failed);
  }
  await write("runtime", generate());
  await durations("firstMs", () => up());
  metrics.migration = JSON.parse(
    (await compose("logs", "--no-log-prefix", "migrate"))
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
  const verify = async () => {
    assert.equal(await state(), expected);
    assert.equal(await exec("api", "cat", "/data/media/.ndv-media"), marker);
    assert.ok((await maintenance("verify")).ready);
    await library("replay");
    const result = JSON.parse(
      await api(`(async()=>{
      const base="http://127.0.0.1:3000";
      const {catalog}=await (await fetch(base+"/api/v1/catalog")).json();
      const digests={};
      for(const w of catalog.works){
        const r=await fetch(base+w.variants.download.url);
        digests[w.id]=require("node:crypto").createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex");
      }
      console.log(JSON.stringify(digests));
    })()`),
    );
    assert.equal(Object.keys(result).length, works.length);
    for (const w of works)
      assert.equal(
        result[w.id],
        createHash("sha256")
          .update(await original(w.variants.download))
          .digest("hex"),
      );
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
  await checkWeb(await port());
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
    (await compose("logs", "migrate")).includes(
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
  for (const role of roles) await write(role, generate());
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
  await compose("build", "api", "web");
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
await writeFile(
  override,
  JSON.stringify({
    services: overrideServices,
    networks: tagged(["origin", "data", "probe"]),
    volumes: tagged(["pgdata", "media"]),
  }),
);
for (const role of roles) await write(role, generate());
try {
  await owned(docker, id);
  await run();
} catch (error) {
  console.error(safe(String(error.stack)));
  console.error((await compose("logs", "--tail", "12")).slice(-2200));
  process.exitCode = 1;
} finally {
  try {
    await owned(docker, id);
    await compose("logs");
    await compose("--profile", "maintenance", "down", "-v", "--rmi", "all");
    for (const name of ["api", "web"]) {
      const ref = id + "-" + name + ":candidate";
      if (await docker(["image", "ls", "-q", ref]))
        await docker(["image", "rm", ref]);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
