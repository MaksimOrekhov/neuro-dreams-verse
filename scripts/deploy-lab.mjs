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
const gallery = planGallery(history);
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
const setup = async () => {
  const labels = "labels: {ndv.acceptance: " + id + "}";
  const group = (names) =>
    names.map((n) => "  " + n + ":\n    " + labels).join("\n");
  await writeFile(
    dir + "/lab.yaml",
    `services:
${["api", "web", "migrate", "maintenance", "db", "caddy"].map((n) => "  " + n + ":\n    " + labels + "\n    cgroup_parent: " + slice).join("\n")}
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
  const backup = "/tmp/restore" + n;
  await run(
    "--entrypoint",
    "sh",
    "maintenance",
    "-ec",
    "cp -R /data/media " +
      backup +
      ' && test "$(cd ' +
      backup +
      ' && find . -type f -exec sha256sum {} + | sort | sha256sum)" = "$(' +
      media +
      ')"',
  );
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

async function bench(n) {
  let ca;
  const sample = async (scenario, r, action = () => op(r)) => {
    console.log("Starting", scenario);
    r.metrics = {};
    const state = await readState(dir);
    const versions = await Promise.all(
      [state.active, state.previous, state.pending?.candidate]
        .filter(Boolean)
        .map((m) => hydrate(dir, m)),
    );
    if (r.release) versions.push(r.release);
    const stats = await measure(
      { slice, n, dir, ca, port, scenario, versions },
      action,
    );
    const transfer = ["rollback", "repeat", "recovery"].includes(scenario)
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
  await sample("migration", await variant(await active(), "migration"));
}
try {
  await setup();
  const n = Number(process.argv[2]);
  if (n === 0) await faults();
  else {
    assert.ok([1, 10, 25, 50].includes(n));
    await bench(n);
  }
} finally {
  await owned(docker, id);
  await compose(["down", "--volumes", "--timeout", "15"]);
  await rm(dir, { recursive: true, force: true });
}
