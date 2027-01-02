import { checkpoints, verifyCheckpoints } from "./deploy-checkpoints.mjs";
import { concurrent } from "./deploy-concurrent.mjs";
import { scale } from "./deploy-scale.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { stat, statfs, readdir } from "node:fs/promises";
import { locked, persist } from "./deploy-state.mjs";
import { hydrate, readIndex } from "./deploy-index.mjs";
import { createReadStream } from "node:fs";
// Linux CI only. No path, daemon or project can be supplied by a caller.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { command, Failed } from "./production-command.mjs";
import {
  engine,
  sha,
  discard,
  inspect,
  pack,
  staticTree,
} from "./deploy-release.mjs";
import { machine, volumes, capacity } from "./deploy-host.mjs";
import { owned } from "./acceptance-docker.mjs";
import { planGallery } from "./production-catalog.mjs";
import history from "../app/src/content/published.json" with { type: "json" };
import { tab } from "./deploy-probe.mjs";
import { transition, readState, Interrupted } from "./deploy-state.mjs";
import { selected } from "./deploy-check.mjs";
import { client } from "./edge-http.mjs";
import { disconnect } from "./deploy-ssh-test.mjs";
import { measure } from "./deploy-measure.mjs";
assert.ok(
  process.platform === "linux" &&
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted",
);
const base = JSON.parse(await readFile(".local/release/release.json"));
assert.equal(base.sha, process.env.GITHUB_SHA);
base.site = await readIndex(
  createReadStream(".local/release/site.index"),
  base.site,
);
// The before controller runs inside a pinned checkout, but the web image
// and its required paths belong to the SHA of the current package job.
const gallery = planGallery(
  process.argv[2] === "95" && process.argv[5] === "before"
    ? JSON.parse(await readFile(".local/release-ledger.json", "utf8"))
    : history,
);
for (const path of gallery.required)
  assert.ok(Object.hasOwn(base.site.files, path), "Missing release file: " + path);
const id = "ndv42-" + randomBytes(10).toString("hex");
const dir = await mkdtemp(tmpdir() + "/" + id + "-");
const secrets = dir + "/keys";
const docker = await engine({ NDV_TAG: "unused", NDV_SECRET_DIR: secrets });
const sudo = (...args) => command("sudo", ["-n", ...args]);
const slice = id.replace("-", "") + ".slice";
const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
const port = await freePort();
const options = async () => ({
  https: port,
  ca: await host.exec(
    "caddy",
    "cat",
    "/data/caddy/pki/authorities/local/root.crt",
  ),
});
let trusted = false;
async function browser(sha, path) {
  if (!trusted) {
    process.env.HOME = dir;
    for (const n of ["/.pki/nssdb", "/.local/share/pki/nssdb"]) {
      const p = dir + n;
      await mkdir(p, { recursive: true });
      await writeFile(dir + "/public.crt", (await options()).ca + "\n");
      await command("certutil", ["-d", "sql:" + p, "-N", "--empty-password"]);
      await command("certutil", [
        "-d",
        "sql:" + p,
        "-A",
        "-n",
        id,
        "-t",
        "C,,",
        "-i",
        dir + "/public.crt",
      ]);
    }
    trusted = true;
  }
  const t = await tab(port, sha, path);
  try {
    await t.exercise();
  } finally {
    await t.close();
  }
}
let head = base.sha;
const host = machine({
  docker,
  dir,
  id,
  secrets,
  rehearsal: true,
  options,
  current: async (sha) => assert.equal(sha, head, "Stale SHA"),
  browser,
});
const { sql, exec, run, compose } = host;
const library = async (action) =>
  run(
    "migrate",
    "node",
    "-e",
    await readFile("scripts/production-library.cjs", "utf8"),
    action,
    String(gallery.selected.work.id),
  );
const localAPI = ["94", "95", "96"].includes(process.argv[2])
  ? "\n    command: " +
    JSON.stringify([
      "node",
      "-e",
      "Object.assign(process.env,{NODE_ENV:'test',NDV_BIND:'127.0.0.1',NDV_WEB_PORT:'3000',NDV_IDENTITY:'loopback',PGPASSWORD:require('node:fs').readFileSync(process.env.PGPASSWORD_FILE,'utf8').trim()});require('./dist/main.js')",
    ])
  : "";
const setup = async () => {
  const labels = "labels: {ndv.acceptance: " + id + "}";
  const group = (names) =>
    names.map((n) => "  " + n + ":\n    " + labels).join("\n");
  await writeFile(
    dir + "/lab.yaml",
    `services:
${["api", "web", "migrate", "maintenance", "db", "caddy"].map((n) => "  " + n + ":\n    " + labels + "\n    cgroup_parent: " + slice + (n === "api" ? localAPI : "")).join("\n")}
    environment: {NDV_ISSUER: internal}
    ports: !override ["127.0.0.1:${port}:443"]
networks:
${group(["origin", "data", "uplink"])}
volumes:
${group(volumes)}
`,
  );
  await sudo("bash", "production/provision.sh", secrets);
  await sudo("chown", String(process.getuid()), secrets);
  assert.equal(
    await docker(["info", "--format", "{{.CgroupDriver}}"]),
    "systemd",
  );
  await sudo(
    "systemctl",
    "set-property",
    "--runtime",
    slice,
    "CPUQuota=200%",
    "MemoryMax=4G",
    "MemorySwapMax=0",
  );
  await sudo("systemctl", "start", slice);
  await host.configure(base);
  await owned(docker, id);
};
host.migrate = async (m, first) => {
  await host.configure(m);
  if (first) await host.up("db");
  await run("migrate");
  if (first) {
    await host.maintenance("init");
    for (const step of ["catalog", "media"]) {
      const preview = await host.maintenance(step);
      assert.ok(preview.token && preview.canApply);
      await host.maintenance(step, preview.token);
    }
    assert.ok((await host.maintenance("verify")).ready);
    await library("save");
    const script = await readFile("scripts/production-library.cjs", "utf8");
    await run(
      "migrate",
      "node",
      "-e",
      script,
      "populate",
      gallery.releases[0].id,
      JSON.stringify(gallery.works.slice(0, 2).map((w) => w.id)),
    );
  }
  return host.binding();
};
const tables = [
  "users",
  "libraries",
  "saved_works",
  "release_bookmarks",
  "library_folders",
  "folder_members",
  "library_versions",
  "library_receipts",
  "catalog_identities",
  "catalog_imports",
  "catalog_publication",
  "catalog_revisions",
  "published_media",
  "media_binding",
  "works",
  "releases",
];
const snapshot =
  "select " +
  tables
    .map(
      (t) =>
        "(select md5(coalesce(string_agg(i::text,',' order by i::text),'')) from " +
        t +
        " i)",
    )
    .join(",");
const media =
  "cd /data/media && find . -type f -exec sha256sum {} + | sort | sha256sum";
async function evidence() {
  return [
    await sql(snapshot),
    await exec("api", "sh", "-ec", media),
    await exec(
      "caddy",
      "sh",
      "-ec",
      "find /data/caddy/certificates -name '*.crt' -exec sha256sum {} + | sort | sha256sum",
    ),
  ];
}
host.drill = async (active) => {
  // Isolated fixture only. No public writers. Restore dump into a unique database in this trial cluster.
  const n = randomBytes(6).toString("hex");
  const db = "trial_" + n;
  await exec(
    "db",
    "sh",
    "-ec",
    "pg_dump -Fc -d ndv -f /tmp/" +
      n +
      " && createdb " +
      db +
      " && pg_restore --exit-on-error -d " +
      db +
      " /tmp/" +
      n,
  );
  assert.equal(
    await exec("db", "psql", "-XAt", "-d", db, "-c", snapshot),
    await sql(snapshot),
  );
  // The pinned concurrency baseline copies this controller without the
  // migration-only helpers. Load the drill only for an actual migration.
  const { rehearseMedia } = await import("./deploy-media-drill.mjs");
  await rehearseMedia(run);
  await host.canRestore(active);
};
host.resume = async (old, candidate) => {
  await host.canRestore(candidate);
};
const initial = {
  release: base,
  path: ".local/release/images.tar.gz",
  target: base.sha,
  expected: null,
  mode: "deploy",
};
async function variant(from, kind) {
  const started = performance.now();
  const commit = sha(from.sha + kind).slice(0, 40);
  const folder = dir + "/" + commit;
  await mkdir(folder);
  const m = { ...structuredClone(from), sha: commit };
  const changes = [];
  async function build(role, steps) {
    const ref = id + "-" + role + ":" + commit;
    const path = folder + "/" + role + ".Dockerfile";
    await writeFile(
      path,
      "FROM " +
        from.images[role].ref +
        "\n" +
        steps +
        "\nLABEL org.opencontainers.image.revision=" +
        commit +
        "\n",
    );
    await docker(["build", "-f", path, "-t", ref, folder], discard);
    m.images[role] = await inspect(docker, ref);
    changes.push(role);
  }
  // Inject a small, distinct hashed asset into synthetic HTML. Never touch the checkout.
  const asset = "trial-" + commit.slice(0, 8) + ".js";
  await build(
    "web",
    `USER root
 RUN cd /srv && rm -f assets/trial-${from.sha.slice(0, 8)}.js && find . -name index.html -exec sed -i 's@<script src="/assets/trial-${from.sha.slice(0, 8)}.js"></script>@@g' {} + && echo 'void 0' > assets/${asset} && find . -name index.html -exec sed -i 's/${from.sha}/${commit}/g;s@</head>@<script src="/assets/${asset}"></script></head>@' {} + && sed -i 's/${from.sha}/${commit}/g' revision.json
 USER nginx`,
  );
  m.site = await staticTree(docker, m.images.web.ref, gallery.required);
  if (
    ["api", "combined", "migration", "bad-migration", "bad-api"].includes(kind)
  ) {
    let steps = "RUN echo '// " + commit + "' >> dist/main.js";
    if (kind === "bad-api") steps = "RUN echo 'process.exit(1)' > dist/main.js";
    if (kind.endsWith("migration")) {
      const i = m.migrations.length,
        tag = "trial_" + i,
        statement = kind === "migration" ? "SELECT 1;" : "SELECT 1/0;";
      m.migrations.push({ version: i + 1, hash: sha(statement), tag });
      m.schema.minimum = m.schema.maximum = i + 1;
      steps = `USER root
 RUN node -e 'const fs=require("fs"),p="drizzle/meta/_journal.json",j=JSON.parse(fs.readFileSync(p));j.entries.push({...j.entries.at(-1),idx:${i},tag:"${tag}"});fs.writeFileSync(p,JSON.stringify(j));fs.writeFileSync("drizzle/${tag}.sql","${statement}")'
 USER node`;
    }
    await build("api", "USER root\n" + steps + "\nUSER node");
    m.api = sha(steps);
  }
  if (["caddy", "combined", "bad-edge"].includes(kind))
    await build(
      "edge",
      "USER root\nRUN echo '" +
        (kind === "bad-edge" ? "bad {" : "# " + commit) +
        "' >> /etc/caddy/Caddyfile\nUSER 19041:19041",
    );
  if (changes.includes("edge")) m.edge = m.images.edge.digest;
  m.buildMs = Math.round(performance.now() - started);
  await pack(docker, folder, m, changes);
  return {
    release: m,
    target: commit,
    expected: from.sha,
    path: folder + "/images.tar.gz",
    mode: "deploy",
  };
}

const active = async () => (await readState(dir)).active;
const op = async (r, extra = {}) => {
  head = r.target;
  return transition({ ...host, ...extra }, r);
};
let preserved;
async function confirm(label) {
  if (!preserved) preserved = await evidence();
  else assert.deepEqual(await evidence(), preserved);
  await library("replay");
  console.log("NDV42_PASS", label);
}
async function faults() {
  await op(initial);
  await confirm("first");
  const b = await variant(base, "web");
  const c = await variant(b.release, "next");
  const reject = async (label, work, match) => {
    await assert.rejects(work, match);
    await confirm(label);
  };
  const cancel = (point) => ({
    event: (phase) => {
      if (phase === point) throw new Interrupted();
    },
  });
  await writeFile(dir + "/invalid", "FROM scratch\nCOPY missing /missing\n");
  await reject(
    "build",
    docker(["build", "-f", dir + "/invalid", dir + "/" + b.target], discard),
    Failed,
  );
  await reject(
    "stale",
    op(b, { current: host.current.bind(null, base.sha) }),
    /Stale SHA/,
  );
  await writeFile(dir + "/broken", "truncated");
  await reject(
    "archive",
    op({ ...b, path: dir + "/broken" }),
    assert.AssertionError,
  );
  await reject(
    "disk",
    op(b, { preflight: () => capacity(dir, Number.MAX_SAFE_INTEGER) }),
    /Insufficient/,
  );
  await host.compose(["stop", "db"]);
  await assert.rejects(op(b));
  await host.up("db");
  await confirm("postgres offline");
  await reject("before switch", op(b, cancel("prepared")), Interrupted);
  await op(b, {
    event: async (phase) => {
      if (phase === "prepared")
        await assert.rejects(op(b), /Concurrent operation/);
    },
  });
  assert.equal(await op(b), "unchanged");
  await confirm("parallel + B");
  await op(c);
  await confirm("C");
  const current = await active();
  const next = await variant(current, "update");
  const back = { mode: "rollback", expected: c.target, target: b.target };
  await reject(
    "publication fence",
    op({ ...next, release: { ...next.release, publication: sha("revoked") } }),
    /Publication/,
  );
  await reject(
    "migration",
    op(await variant(current, "bad-migration")),
    Failed,
  );
  await reject("readiness", op(await variant(current, "bad-api")), Failed);
  await reject("caddy", op(await variant(current, "bad-edge")), Failed);
  const broken = {
    event: async (phase) => {
      if (phase === "switched") await host.compose(["stop", "web"]);
    },
  };
  await reject("nginx / automatic rollback", op(next, broken));
  assert.equal((await active()).sha, c.target);
  await host.verify(current);
  await disconnect(dir, await freePort(), next, async (intent, cut) => {
    await reject(
      "SSH lost after switch",
      op(
        { ...next, ...intent },
        {
          event: async (phase) => {
            if (phase === "switched") {
              await cut();
              throw new Interrupted();
            }
          },
        },
      ),
      Interrupted,
    );
  });
  await host.compose(["restart", "db", "api", "web", "caddy"]);
  await host.up("db", "api", "web", "caddy");
  assert.equal(await op(next), "recovered");
  await confirm("restart");
  await assert.rejects(
    op(next, {
      event: async (phase) => {
        if (phase === "switched") throw Error("postcheck");
        if (phase === "restore") throw new Interrupted();
      },
    }),
    Interrupted,
  );
  assert.equal(await op(next), "recovered");
  await confirm("interrupted rollback");
  await assert.rejects(
    op(next, {
      event: async (phase) => {
        if (phase === "switched") throw Error("postcheck");
        if (phase === "restore")
          await docker(["image", "rm", current.images.web.ref]);
      },
    }),
    Failed,
  );
  assert.equal((await readState(dir)).pending.phase, "restore");
  await host.load(c.release, c.path);
  assert.equal(await op(next), "recovered");
  await confirm("rollback failure + resume");
  await docker(["image", "rm", b.release.images.web.ref]);
  await reject("missing previous", op(back), Failed);
  await host.load(b.release, b.path);
  await op(back);
  await confirm("manual rollback");
  const migration = await variant(await active(), "migration");
  await reject(
    "unverified restore",
    op(migration, {
      drill: async () => {
        throw Error("Unverified");
      },
    }),
    /Unverified/,
  );
  await assert.rejects(op(migration, cancel("migrated")), Interrupted);
  const journal = await host.journal();
  await op(migration);
  assert.deepEqual(await host.journal(), journal);
  await confirm("migration resumed once");
  await reject(
    "incompatible rollback",
    op({ mode: "rollback", expected: migration.target, target: b.target }),
    /Incompatible/,
  );
  await library("undo");
  console.log("NDV42_PASS undo");
}

async function emergencyMatrix(sample) {
  const r = await variant(await active(), "rescue");
  const deploy = () => op(r);
  const rollback = () => ({
    mode: "rollback",
    expected: r.target,
    target: r.expected,
  });
  for (const service of ["web", "api", "caddy", "interrupted", "auto"]) {
    if (service !== "auto") await deploy();
    const req = service === "auto" ? { ...r } : rollback();
    const label = "emergency-" + service;
    await sample(label, req, async () => {
      const start = performance.now();
      const ms = () => Math.round(performance.now() - start);
      let outage, detected, repair;
      if (service === "auto") {
        await assert.rejects(
          op(req, {
            event: async (phase) => {
              if (phase === "switched") {
                outage = ms();
                await compose(["stop", "web"]);
              } else if (phase === "failed") detected = ms();
              else if (phase === "restore") repair = ms();
            },
          }),
        );
      } else {
        outage = ms();
        await compose(["stop", service === "interrupted" ? "web" : service]);
        const status = await diagnostic();
        assert.ok(status.rollback && status.operator);
        detected = ms();
        if (service === "interrupted") {
          await assert.rejects(
            op(req, {
              event: async (phase) => {
                if (phase === "switch") throw new Interrupted();
              },
            }),
            Interrupted,
          );
          assert.equal((await readState(dir)).pending.mode, "rollback");
        }
        repair = ms();
        assert.equal(
          await op(req),
          service === "interrupted" ? "recovered" : "committed",
        );
      }
      assert.ok(Number.isFinite(repair));
      Object.assign(req.metrics, {
        faultAtMs: outage,
        detectMs: detected - outage,
        repairStartMs: repair - outage,
        rollbackMs: ms() - repair,
      });
      assert.equal((await active()).sha, r.expected);
      assert.equal((await readState(dir)).pending, null);
    });
  }
}
async function diagnostic() {
  const status = await transition(host, { mode: "status" });
  await writeFile(dir + "/status.json", JSON.stringify(status));
  const filtered = await command(
    "jq",
    ["-sce", "-f", "production/deploy-reply.jq", dir + "/status.json"],
    { env: { ...process.env, MODE: "status" } },
  );
  assert.deepEqual(JSON.parse(filtered), status);
  return status;
}
// Ordered cases and expected outcomes are recorded before injecting the faults.
async function regressions() {
  const shard = process.env.NDV_ROLLBACK_SHARD;
  const cases = checkpoints(shard);
  const rows = [];
  const record = async (id, expected) => {
    await confirm("R" + id);
    rows.push({ id, expected, outcome: "pass" });
    await writeFile(".local/metrics/checkpoints.json", JSON.stringify(rows));
  };
  await mkdir(".local/metrics", { recursive: true });
  await op(initial);
  await confirm("seed");
  const b = await variant(base, "committed");
  const back = { mode: "rollback", expected: b.target, target: base.sha };
  const ensureB = async () => {
    if ((await active()).sha !== b.target) await op(b);
    assert.equal((await readState(dir)).pending, null);
  };
  const original = await options();
  async function damage(role, kind) {
    if (kind === "missing") return compose(["rm", "-s", "-f", role]);
    if (kind === "stopped") return compose(["stop", role]);
    await host.configure(await active());
    const images = dir + "/probe.json";
    const cfg = JSON.parse(await readFile(images));
    if (kind === "unhealthy") {
      cfg.services[role].healthcheck = {
        test: ["CMD", "false"],
        interval: "1s",
        timeout: "1s",
        retries: 1,
        start_period: "0s",
      };
    } else {
      const file = dir + "/override-" + kind;
      const data =
        kind === "revision"
          ? "{}"
          : kind === "asset"
            ? "throw new Error()"
            : "events {} http { server { listen 8080; location / { return " +
              kind +
              "; } } }";
      await writeFile(file, data, { mode: 0o644 });
      const asset = Object.keys(b.release.site.files).find((s) =>
        s.endsWith(".js"),
      );
      const target =
        kind === "revision"
          ? "/srv/revision.json"
          : kind === "asset"
            ? "/srv/" + asset
            : "/etc/nginx/nginx.conf";
      cfg.services.web.volumes = [file + ":" + target + ":ro"];
      if (["502", "503"].includes(kind)) {
        await writeFile(
          file,
          "pid /tmp/nginx.pid; error_log /dev/null; events {} http { access_log off; client_body_temp_path /tmp/body; proxy_temp_path /tmp/proxy; fastcgi_temp_path /tmp/fastcgi; uwsgi_temp_path /tmp/uwsgi; scgi_temp_path /tmp/scgi; server { listen 8080; location / { return " +
            kind +
            "; } } }",
        );
        cfg.services.web.healthcheck = { test: ["CMD", "true"] };
      }
    }
    await writeFile(images, JSON.stringify(cfg));
    await compose([
      "up",
      "--no-deps",
      "--no-build",
      "--pull",
      "never",
      "-d",
      "--force-recreate",
      role,
    ]);
    await delay(7000);
  }
  const faults = [
    ["web", "unhealthy"],
    ["web", "stopped"],
    ["web", "missing"],
    ["api", "unhealthy"],
    ["api", "stopped"],
    ["caddy", "unhealthy"],
    ["caddy", "stopped"],
    ["web", "502"],
    ["web", "503"],
    ["web", "revision"],
    ["web", "asset"],
    ["caddy", "missing"],
    ["web", "image"],
  ];
  for (const [i, [role, kind]] of faults.entries()) {
    if (!cases.includes(i + 1)) continue;
    await ensureB();
    console.log("Fault", i + 1, role, kind);
    if (kind === "image") {
      await damage("web", "missing");
      await docker([
        "image",
        "tag",
        b.release.images.web.ref,
        id + "-held:current",
      ]);
      await docker(["image", "rm", b.release.images.web.ref]);
    } else await damage(role, kind);
    const status = await diagnostic();
    console.log("Diagnostic", JSON.stringify(status));
    assert.ok(status.rollback && status.operator);
    if (i === 0) {
      const reject = async (obj) => {
        await writeFile(dir + "/invalid-reply", obj);
        await assert.rejects(
          command(
            "jq",
            [
              "-sce",
              "-f",
              "production/deploy-reply.jq",
              dir + "/invalid-reply",
            ],
            { env: { ...process.env, MODE: "status" } },
          ),
          Failed,
        );
      };
      await reject(JSON.stringify({ ...status, extra: "unexpected" }));
      await reject(JSON.stringify({ ...status, reasons: ["invalid"] }));
      await reject(JSON.stringify(status) + "\n" + JSON.stringify(status));
    }
    assert.equal(status.active, b.target);
    assert.equal(status.previous, base.sha);
    if (["stopped", "missing", "unhealthy"].includes(kind))
      assert.equal(status.services[role], kind);
    if (["502", "503"].includes(kind))
      assert.equal((await client(original)("/")).status, +kind);
    if (["revision", "asset"].includes(kind)) assert.equal(status.site, false);
    if (i === 0) await assert.rejects(op(await variant(b.release, "strict")));
    assert.equal(await op(back), "committed");
    await record(i + 1, "recover");
  }
  if (!cases.includes(14)) return verifyCheckpoints(rows, shard);
  await ensureB();
  const oldWeb = base.images.web;
  // Remove only the previous tag, preserving the verified CI archive.
  await docker(["image", "tag", oldWeb.ref, id + "-held:fixture"]);
  await docker(["image", "rm", oldWeb.ref]);
  await assert.rejects(op(back));
  assert.equal((await diagnostic()).rollback, false);
  await host.load(base, initial.path);
  await record(14, "block");
  const originalState = await readState(dir);
  async function block(id, alter) {
    const copy = structuredClone(originalState);
    alter(copy);
    await persist(dir, "state.json", copy);
    try {
      assert.equal((await diagnostic()).rollback, false);
      await assert.rejects(op(back));
    } finally {
      await persist(dir, "state.json", originalState);
    }
    await record(id, "block");
  }
  await block(15, (s) => (s.previous.migrations[0].hash = sha("foreign")));
  await compose(["stop", "db"]);
  assert.equal((await diagnostic()).postgres, false);
  await assert.rejects(op(back));
  await host.up("db");
  await record(16, "block");
  await block(
    17,
    (s) => (s.previous.mediaUUID = s.active.mediaUUID = "1".repeat(36)),
  );
  await block(
    18,
    (s) => (s.previous.generation = s.active.generation = "different"),
  );
  await writeFile(dir + "/state.json", "{}");
  await assert.rejects(op(back));
  await assert.rejects(diagnostic());
  await persist(dir, "state.json", originalState);
  await record(19, "block");
  await op(back);
  assert.equal(await op(back), "unchanged");
  await record(20, "idempotent");
  await ensureB();
  await op(back, {
    event: async (phase) => {
      if (phase === "prepared") await assert.rejects(op(back), /Concurrent/);
    },
  });
  await record(21, "serialize");
  await ensureB();
  await damage("web", "stopped");
  await disconnect(dir, await freePort(), back, async (intent, cut) => {
    await assert.rejects(
      op(intent, {
        event: async (phase) => {
          if (phase === "switch") {
            await cut();
            throw new Interrupted();
          }
        },
      }),
      Interrupted,
    );
  });
  assert.equal((await diagnostic()).pending.phase, "switch");
  await record(22, "pending");
  await assert.rejects(
    op(back, {
      event: (phase) => {
        if (phase === "switched") throw new Interrupted();
      },
    }),
    Interrupted,
  );
  assert.equal(await op(back), "recovered");
  await record(23, "resume");
  await ensureB();
  await damage("web", "stopped");
  await assert.rejects(
    op(back, {
      event: async (phase) => {
        if (phase === "switched") await compose(["stop", "web"]);
      },
    }),
  );
  assert.equal((await diagnostic()).pending.phase, "repair");
  await record(24, "stop without bouncing");
  assert.equal(await op(back), "recovered");
  await record(25, "retry target");
  verifyCheckpoints(rows, shard);
}
async function soak() {
  await op(initial);
  await confirm("seed");
  const web = await variant(base, "soak");
  const bad = await variant(base, "bad-edge");
  const back = { mode: "rollback", expected: web.target, target: base.sha };
  const ca = (await options()).ca;
  const keys = Object.keys(base.site.files);
  const extra = {
    keys: [
      "index.html",
      "revision.json",
      ...["collections/", "wallpapers/"].map((s) =>
        keys.find((k) => k.startsWith(s) && k.endsWith("index.html")),
      ),
      ...[".js", ".css", "-preview.webp", "-download.webp"].map((ext) =>
        keys.find((k) => k.endsWith(ext)),
      ),
      "api",
    ],
    api: async () => {
      const ip = await docker([
        "inspect",
        "--format",
        '{{(index .NetworkSettings.Networks "' + id + '_origin").IPAddress}}',
        id + "-api-1",
      ]);
      assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
      const res = await fetch("http://" + ip + ":3000/health/ready", {
        signal: AbortSignal.timeout(3000),
      });
      return (await res.json()).status === "ready" ? res.status : 503;
    },
  };
  assert.ok(extra.keys.every(Boolean));
  const steps = [];
  let phase = "steady";
  const resource = async (t) => {
    const counters = JSON.parse(
      await sudo("python3", "scripts/deploy-counters.py", slice),
    );
    const entries = await readdir(dir);
    const v = await docker([
      "volume",
      "ls",
      "-q",
      "--filter",
      "label=com.docker.compose.project=" + id,
    ]);
    const { blocks, bfree, bsize } = await statfs("/");
    return {
      t: Math.round(t),
      phase,
      ...counters,
      driverRSS: Math.round(process.memoryUsage().rss / 1048576),
      volumes: v.split("\n").length,
      diskMiB: Math.round(((blocks - bfree) * bsize) / 1048576),
      stateBytes: (await stat(dir + "/state.json")).size,
      adjacent: entries.filter((x) => x.startsWith("adjacent-")).length,
      incoming: entries.filter((x) => x.startsWith("incoming-")).length,
    };
  };
  const stats = await measure(
    {
      slice,
      n: 25,
      ca,
      port,
      scenario: "soak",
      versions: [base, web.release],
      extra,
      resource,
    },
    async () => {
      const start = performance.now();
      const wait = async (ms) =>
        delay(Math.max(0, start + ms - performance.now()));
      for (let i = 0; i < 10; i++) {
        await wait(60000 + i * 170000);
        if (i === 4) {
          phase = "rejected";
          const t = performance.now() - start;
          await assert.rejects(op(bad), Failed);
          steps.push({ phase, start: t, end: performance.now() - start });
          await confirm("rejected");
        }
        phase = i % 2 ? "rollback" : "deploy";
        const t = performance.now() - start;
        await op(i % 2 ? back : web);
        steps.push({ phase, start: t, end: performance.now() - start });
        phase = "steady";
        await confirm("soak " + i);
        await locked(dir, async () =>
          assert.equal((await readState(dir)).pending, null),
        );
      }
      await wait(1800000);
    },
  );
  await confirm("final");
  const status = await diagnostic();
  assert.ok(status.api && status.site && status.media && status.rollback);
  const rows = stats.resources;
  assert.ok(stats.elapsedMs >= 1800000 && rows.length >= 340);
  assert.ok(
    rows.every((r) => r.volumes === 4 && r.adjacent <= 2 && !r.incoming),
  );
  assert.ok(rows.at(-1).adjacent <= 1 && rows.at(-1).stateBytes < 1024 ** 2);
  assert.ok(
    stats.details.length === 9 && stats.details.every((r) => r.success > 0),
  );
  await writeFile(
    ".local/metrics/soak.json",
    JSON.stringify({ ...stats, steps }),
  );
  console.log(
    "SOAK",
    stats.elapsedMs,
    stats.requests,
    stats.failed,
    rows.length,
  );
}
async function bench(n) {
  let ca;
  const sample = async (scenario, r, action = () => op(r)) => {
    console.log("Starting", scenario);
    r.metrics = {};
    const state = await readState(dir);
    const versions = await Promise.all(
      [
        state.active,
        r.mode === "rollback" ? state.previous : null,
        state.pending?.candidate,
      ]
        .filter(Boolean)
        .map((m) => hydrate(dir, m)),
    );
    if (r.release) versions.push(r.release);
    const stats = await measure(
      { slice, n, dir, ca, port, scenario, versions },
      action,
    );
    const transfer =
      (scenario.startsWith("emergency-") && scenario !== "emergency-auto") ||
      ["rollback", "repeat", "recovery"].includes(scenario)
        ? null
        : r.release;
    const row = {
      n,
      scenario,
      buildMs: transfer?.buildMs ?? 0,
      packMs: transfer?.packMs ?? 0,
      bytes: transfer?.archive.bytes ?? 0,
      loadMs: 0,
      preflightMs: 0,
      switchMs: 0,
      readyMs: null,
      ...r.metrics,
      ...stats,
    };
    console.log("NDV42_ROW", scenario, row.elapsedMs, row.failed);
    await mkdir(".local/metrics", { recursive: true });
    await writeFile(
      ".local/metrics/" + scenario + ".json",
      JSON.stringify(row),
    );
    await confirm(scenario);
  };
  await sample("first", initial);
  ca = (await options()).ca;
  const repeat = { ...initial, expected: base.sha };
  await sample("repeat", repeat);
  const web = await variant(base, "web");
  const before = await docker([
    "inspect",
    "--format",
    "{{.Id}}",
    id + "-db-1",
    id + "-api-1",
    id + "-caddy-1",
  ]);
  await sample("frontend", web);
  assert.equal(
    await docker([
      "inspect",
      "--format",
      "{{.Id}}",
      id + "-db-1",
      id + "-api-1",
      id + "-caddy-1",
    ]),
    before,
  );
  const held = await tab(port, web.target, selected(web.release));
  try {
    await held.exercise();
    const api = await variant(await active(), "api");
    await sample("backend", api);
    const key = "assets/trial-" + web.target.slice(0, 8) + ".js";
    assert.ok(!api.release.site.files[key]);
    assert.equal(
      (await client({ https: port, ca })("/" + key)).digest,
      web.release.site.files[key],
    );
    await held.exercise();
    console.log(
      "NDV42_TAB Preview and JPG before/after, prior asset available",
    );
  } finally {
    await held.close();
  }
  await sample("caddy", await variant(await active(), "caddy"));
  const combined = await variant(await active(), "combined");
  await sample("combined", combined);
  const back = {
    mode: "rollback",
    expected: combined.target,
    target: combined.expected,
  };
  await sample("rollback", back);
  await assert.rejects(
    op(combined, {
      event: (phase) => {
        if (phase === "switched") throw new Interrupted();
      },
    }),
    Interrupted,
  );
  await sample("recovery", combined, async () =>
    assert.equal(await op(combined), "recovered"),
  );
  await emergencyMatrix(sample);
  await sample("migration", await variant(await active(), "migration"));
}
async function privateFixture() {
  assert.ok(["94", "95", "96"].includes(process.argv[2]));
  await owned(docker, id);
  assert.equal(
    await sql(
      "select has_column_privilege('ndv_runtime','users','id','INSERT')",
    ),
    "f",
  );
  await run(
    "migrate",
    "node",
    "-e",
    `
 const pool=require("./dist/bootstrap").database()
 pool.connect().then(async c=>{
 try {await require("./dist/db/access").enforceAccess(c,"ndv_runtime","ndv",false)}
 finally {c.release()}
 }).catch(()=>process.exitCode=1).finally(()=>pool.end())`,
  );
  assert.equal(
    await sql(
      "select has_column_privilege('ndv_runtime','users','id','INSERT')",
    ),
    "t",
  );
  console.log("R3_LOOPBACK enabled on fixture only");
}
async function reproduce() {
  await op(initial);
  const b = await variant(base, "committed");
  await op(b);
  await confirm("B committed");
  await privateFixture();
  assert.match(await sql("show server_version"), /^17\./);
  const back = { mode: "rollback", target: base.sha, expected: b.target };
  await compose(["stop", "web"]);
  const since = performance.now(),
    ms = () => Math.round(performance.now() - since);
  let checkpoint;
  const api = async () =>
    JSON.parse(
      await exec(
        "api",
        "node",
        "-e",
        `
 const assert=require('node:assert/strict')
 const origin="http://127.0.0.1:3000"
 const body={username:"review",password:require("node:crypto").randomBytes(20).toString("hex")}
 let cookie="",step=0,code=0
 async function send(path,payload,status){
 const r=await fetch(origin+"/api/v1/"+path,{method:payload?"POST":"GET",headers:{origin,cookie,"X-NDV-Request":"1","Content-Type":"application/json"},body:JSON.stringify(payload)})
 step++; code=r.status;assert.equal(r.status,status)
 if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0]
 return r.text()
 }
 ;(async()=>{
 await send("auth/register",body,202)
 await send("auth/login",body,200)
 const saved=JSON.parse(await send("me/library/operations",{operationId:require('node:crypto').randomUUID(),expectedRevision:"0",command:{type:"save",ids:[${gallery.selected.work.id}]}},200))
 assert.equal(saved.changed,true)
 assert.equal(JSON.parse(await send("me/library",undefined,200)).revision,"1")
 console.log(JSON.stringify({http:200,revision:saved.revision}))
 })().catch(()=>console.log(JSON.stringify({step,code})))`,
      ),
    );

  const result = await op(back, {
    event: async (phase) => {
      if (phase === "switch") {
        checkpoint = (await readState(dir)).pending.users;
        assert.equal(checkpoint.version, 1);
        console.log("R3_INTENT", ms());
        const write = await api();
        assert.equal(write.http, 200);
        console.log("R3_SAVE", write, ms());
      }
    },
  });
  assert.equal(result, "committed");
  assert.equal(await op(back), "unchanged");
  assert.equal(
    await sql(
      "select count(*) from library_receipts r join login_identities l on l.user_id=r.owner where subject='review' and r.revision=1",
    ),
    "1",
  );
  console.log("R3_FIXED", ms());
  await op(b);
  await compose(["stop", "web"]);
  const q =
    " where owner=(select user_id from login_identities where subject='review')";
  await assert.rejects(
    op(back, {
      event: async (phase) => {
        if (phase === "switched")
          await sql("update saved_works set rank=rank+1" + q);
      },
    }),
    /integrity/,
  );
  const broken = (await readState(dir)).pending;
  assert.equal(broken.phase, "repair");
  await assert.rejects(op(back), /integrity/);
  assert.deepEqual((await readState(dir)).pending.users, broken.users);
  await sql("update saved_works set rank=rank-1" + q);
  assert.equal(await op(back), "recovered");
  console.log("R3_CORRUPTION blocked, proof unchanged, recovered");
}
try {
  await setup();
  const n = Number(process.argv[2]);
  if (n === 94 || n === 95)
    await (
      n === 94
        ? (await import("./deploy-folders.mjs")).folderChecks
        : concurrent
    )({
      op,
      initial,
      variant,
      base,
      host,
      options,
      dir,
      slice,
      sql,
      compose,
      docker,
      id,
      sudo,
      freePort,
      privateFixture,
      evidence,
      gallery,
    });
  else if (n === 96) await reproduce();
  else if (n === 97)
    await scale({
      dir,
      id,
      docker,
      base,
      gallery,
      initial,
      op,
      active,
      diagnostic,
      confirm,
    });
  else if (n === 99) await soak();
  else if (n === 98) await regressions();
  else if (n === 0) await faults();
  else {
    assert.ok([1, 10, 25, 50].includes(n));
    await bench(n);
  }
} finally {
  await owned(docker, id);
  await compose(["down", "--volumes", "--timeout", "15"]);
  await rm(dir, { recursive: true, force: true });
}
