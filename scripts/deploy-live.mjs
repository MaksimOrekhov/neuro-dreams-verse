// Installed and reviewed by the operator. Never check out a caller-supplied tree on the host.
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { readFile, mkdtemp, rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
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
async function receive(get, target, tmp) {
  const a = await gate(get, target);
  assert.ok(a && a.size > 0 && a.size < 2 ** 31);
  await capacity(tmp, 2 * a.size + 1024 ** 3);
  const zip = tmp + "/release.zip";
  await pipeline(
    await get("actions/artifacts/" + a.id + "/zip", true),
    createWriteStream(zip, { flags: "wx" }),
  );
  assert.equal((await stat(zip)).size, a.size);
  assert.equal("sha256:" + (await fileHash(zip)), a.digest);
  const release = JSON.parse(
    await command("unzip", ["-p", zip, "release.json"]),
  );
  assert.equal(release.sha, target);
  assert.equal(release.build, String(a.build));
  assert.deepEqual(release.archive.roles, roles);
  assert.equal(release.config, await configVersion());
  const path = tmp + "/images.tar.gz";
  await command("unzip", ["-p", zip, "images.tar.gz"], {
    consume: (s) => pipeline(s, createWriteStream(path, { flags: "wx" })),
  });
  return { release, path };
}
async function main() {
  assert.ok(process.getuid() === 0 && process.cwd() === "/opt/ndv/control");
  process.umask(0o077);
  const docker = await engine({
    NDV_TAG: "controlled",
    NDV_SECRET_DIR: secrets,
  });
  const identity = sha(
    (await readFile("/etc/machine-id", "utf8")).trim() +
      ":" +
      (await docker(["info", "--format", "{{.ID}}"])),
  );
  assert.equal(identity, await read("host.sha256"));
  assert.equal(await read("enabled"), "approved-stateless-only");
  const get = github(await read("actions.token"));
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
    const tmp = await mkdtemp(dir + "/incoming-");
    try {
      if (adopt) {
        // Root-only commissioning of a previously provisioned and independently verified stack.
        assert.ok(!state.active && !state.pending);
        const { release } = await receive(get, req.target, tmp);
        await checkImages(docker, release);
        release.mediaUUID = await host.binding();
        release.generation = await host.generation();
        await host.verify(release);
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
      if (req.mode === "status") return result;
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
