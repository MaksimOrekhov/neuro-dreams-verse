// Installed root-owned together with the reviewed controller. Only built-ins and
// checked-in controller code run before dropping privilege. No npm or tsx as root.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { locked, readState } from "../../scripts/deploy-state.mjs";
import { containers } from "../../server/scripts/continuity/docker.mjs";
const mode = process.argv[2];
const dir = "/var/lib/ndv";
async function main() {
  const state = await readState(dir + "/releases").catch(() => null);
  if (["cycle","local"].includes(mode) && (!state?.active || state.pending)) throw Error();
  const deploy = state?.active
    ? { active: state.active.sha, pending: !!state.pending }
    : null;
  const names = ["api", "db", "web", "caddy"].map(
    (s) => "ndv-production-" + s + "-1",
  );
  const docker =
    mode === "tick" ? await containers(names).catch(() => null) : undefined;
  const failed = [];
  if (mode === "tick")
    for (const job of ["cycle", "send", "weekly", "diagnose"]) {
      try {
        const state = execFileSync(
          "/usr/bin/systemctl",
          ["show", "--property=Result", "--value", "ndv-" + job + ".service"],
          { timeout: 2000, encoding: "utf8" },
        ).trim();
        if (state !== "success") failed.push(job);
      } catch {
        failed.push(job);
      }
    }
  process.setgroups([]);
  process.setgid("ndv-backup");
  process.setuid("ndv-backup");
  if (!process.getuid()) throw Error();
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/continuity/cli.mjs", mode, "--json"],
    {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env,
        NDV_PIN_ROOT: "/mnt/ndv-receipts",
        NDV_HOST_SAMPLE: JSON.stringify({ mode, deploy, docker, failed }),
      },
    },
  );
  const [code] = await once(child, "close");
  process.exitCode = code ?? 1;
}
try {
  if (
    process.getuid() !== 0 ||
    !["cycle", "local", "tick"].includes(mode) ||
    process.argv.length !== 3
  )
    throw Error();
  if (mode !== "tick") await locked(dir, main);
  else await main();
} catch {
  console.error(
    "Host preflight failed. Check deployment lock, journal and service account.",
  );
  process.exitCode = 1;
}
