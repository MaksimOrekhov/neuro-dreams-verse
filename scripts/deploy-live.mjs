import { pathToFileURL } from "node:url";
import {
  transfer,
  maxArchive,
  maxIndex,
  maxManifest,
  finiteJSON,
  checkManifest,
  storeIndex,
  readIndex,
} from "./deploy-index.mjs";
import { createReadStream } from "node:fs";
import { verifyArchive } from "./deploy-release.mjs";
// Installed and reviewed by the operator. Never check out a caller-supplied tree on the host.
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, readdir } from "node:fs/promises";
import {
  engine,
  fileHash,
  sha,
  roles,
  configVersion,
  checkImages,
} from "./deploy-release.mjs";
import { capacity, machine } from "./deploy-host.mjs";
import { gate, github, current, parse } from "./deploy-gate.mjs";
import { locked, transition, persist, readState } from "./deploy-state.mjs";
import { command } from "./production-command.mjs";
const dir = "/var/lib/ndv/releases";
const secrets = "/etc/ndv/db";
const read = async (file) =>
  (await readFile("/etc/ndv/" + file, "utf8")).trim();
export async function receive(get, target, tmp) {
  const a = await gate(get, target);
  assert.ok(a && a.size > 0 && a.size < 2 ** 31);
  await capacity(tmp, 2 * a.size + 1024 ** 3);
  const zip = tmp + "/release.zip";
  await transfer(
    await get("actions/artifacts/" + a.id + "/zip", true),
    zip,
    maxArchive,
    a.size,
  );
  assert.equal("sha256:" + (await fileHash(zip)), a.digest);
  return unpack(zip, tmp, target, a.build);
}
export async function unpack(zip, tmp, target, build) {
  const names = await command("unzip", ["-Z1", zip]);
  assert.deepEqual(names.split("\n").sort(), [
    "images.tar.gz",
    "release.json",
    "site.index",
  ]);
  const extract = (name, limit, exact) =>
    command("unzip", ["-p", zip, name], {
      consume: (s) => transfer(s, tmp + "/" + name, limit, exact),
    });
  await extract("release.json", maxManifest);
  const release = checkManifest(await finiteJSON(tmp + "/release.json"));
  assert.equal(release.sha, target);
  assert.equal(release.build, String(build));
  assert.deepEqual(release.archive.roles, roles);
  assert.equal(release.config, await configVersion());
  const path = tmp + "/images.tar.gz";
  await extract("site.index", maxIndex, release.site.bytes);
  await readIndex(createReadStream(tmp + "/site.index"), release.site);
  await extract("images.tar.gz", maxArchive, release.archive.bytes);
  await verifyArchive(path, release);
  return { release, path };
}
async function main() {
  assert.ok(process.getuid() === 0 && process.cwd() === "/opt/ndv/control");
  process.umask(0o077);
  const machineID = (await readFile("/etc/machine-id", "utf8")).trim();
  assert.equal(await read("enabled"), "approved-stateless-only");
  let docker, daemon;
  try {
    docker = await engine({ NDV_TAG: "controlled", NDV_SECRET_DIR: secrets });
    daemon = await docker(["info", "--format", "{{.ID}}"]);
  } catch (e) {
    if (process.argv[2] !== "status") throw e;
    return locked(dir, async () => {
      const { active, previous, pending, machine } = await readState(dir);
      assert.equal(machine, sha(machineID));
      return {
        active: active?.sha ?? null,
        previous: previous?.sha ?? null,
        pending: pending
          ? {
              phase: pending.phase,
              mode: pending.mode,
              target: pending.candidate.sha,
            }
          : null,
        services: {
          db: "unknown",
          web: "unknown",
          api: "unknown",
          caddy: "unknown",
        },
        postgres: false,
        media: false,
        api: false,
        https: false,
        site: false,
        rollback: false,
        reasons: ["docker"],
        operator: true,
      };
    });
  }
  assert.equal(sha(machineID + ":" + daemon), await read("host.sha256"));
  const get = async (...args) => github(await read("actions.token"))(...args);
  const host = machine({
    docker,
    dir,
    id: "ndv-production",
    secrets,
    options: async () => ({ https: 443 }),
    current: (target) => current(get, target),
    browser: (sha, path) =>
      command(
        "runuser",
        [
          "-u",
          "ndv-probe",
          "--",
          "/usr/bin/node",
          "scripts/deploy-probe.mjs",
          "--readback",
          sha,
          path,
        ],
        {
          env: {
            PATH: "/usr/bin:/bin",
            PLAYWRIGHT_BROWSERS_PATH: "/opt/ndv/browsers",
          },
        },
      ),
  });
  const adopt = process.argv[2] === "--adopt";
  const req = adopt
    ? parse("deploy " + process.argv[3] + " none")
    : parse(process.argv[2]);
  return locked("/var/lib/ndv", async () => {
    const state = await readState(dir);
    if (state.active) assert.equal(state.machine, sha(machineID));
    if (req.mode === "status") return transition(host, req);
    // Only the controller owns this root-only directory. The outer lock covers downloads.
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && /^incoming-[a-zA-Z0-9]{6}$/.test(entry.name))
        await rm(dir + "/" + entry.name, { recursive: true });
      if (entry.isFile() && /^[a-f0-9]{64}\.index\.partial$/.test(entry.name))
        await rm(dir + "/" + entry.name);
    }
    const tmp = await mkdtemp(dir + "/incoming-");
    try {
      if (adopt) {
        // Root-only commissioning of a previously provisioned and independently verified stack.
        assert.ok(!state.active && !state.pending);
        const { release, path } = await receive(get, req.target, tmp);
        await checkImages(docker, release);
        await storeIndex(dir, release, path);
        await host.ownership(release);
        release.mediaUUID = await host.binding();
        release.generation = await host.generation();
        await host.recoverable(release);
        await host.verify(release);
        state.machine = sha(machineID);
        state.active = release;
        state.history.push({
          phase: "adopted",
          sha: release.sha,
          at: new Date().toISOString(),
        });
        await persist(dir, release.sha + ".json", release);
        await persist(dir, "state.json", state);
        return { active: release.sha };
      }
      if (req.mode === "deploy" && !state.pending) {
        assert.ok(state.active, "NDV-045 required");
        Object.assign(req, await receive(get, req.target, tmp));
      }
      const result = await transition(host, req);

      const updated = await readState(dir);
      return {
        result,
        active: updated.active.sha,
        previous: updated.previous?.sha,
      };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main()
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      const frame = error.stack
        .split("\n")
        .find((x) => x.includes("/scripts/deploy-"))
        ?.match(/deploy-[\w-]+\.mjs:\d+/)?.[0];
      console.error("Deployment blocked", frame ?? "preflight");
      process.exitCode = 1;
    });
