import { finiteJSON, checkManifest } from "./deploy-index.mjs";
// Operator console only. Fail closed if recovery inventory is absent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  engine,
  validSHA,
  checkImages,
  fingerprint,
} from "./deploy-release.mjs";
import { locked, readState } from "./deploy-state.mjs";
export function retirement(state, archive, pins, running) {
  assert.ok(
    state.active &&
      state.previous &&
      !state.pending &&
      Array.isArray(pins) &&
      pins.length > 0,
  );
  const keep = new Set([
    ...pins,
    ...running,
    ...[state.active, state.previous].flatMap((m) =>
      Object.values(m.images).map((i) => i.digest),
    ),
  ]);
  assert.ok([...keep].every((d) => /^sha256:[a-f0-9]{64}$/.test(d)));
  assert.ok(![state.active.sha, state.previous.sha].includes(archive.sha));
  const remove = Object.values(archive.images)
    .filter((i) => !keep.has(i.digest))
    .map((i) => i.ref);
  return {
    remove,
    confirmation: fingerprint([archive.sha, remove, [...keep].sort()]),
  };
}
if (process.argv[2] === "--retire") {
  const dir = "/var/lib/ndv/releases";
  const [, , , target, confirmation] = process.argv;
  assert.ok(process.getuid() === 0 && validSHA(target));
  const docker = await engine();
  await locked(dir, async () => {
    const state = await readState(dir);
    const archive = checkManifest(
      await finiteJSON(dir + "/" + target + ".json", 2 * 1024 ** 2),
    );
    assert.equal(archive.sha, target);
    await checkImages(docker, archive);
    const pins = JSON.parse(await readFile("/etc/ndv/recovery-images.json"));
    const ids = await docker(["ps", "-aq"]);
    const running = ids
      ? (
          await docker([
            "inspect",
            "--format",
            "{{.Image}}",
            ...ids.split(/\s+/),
          ])
        ).split("\n")
      : [];
    const proposal = retirement(state, archive, pins, running);
    if (!confirmation) return console.log(JSON.stringify(proposal));
    assert.equal(proposal.confirmation, confirmation);
    if (proposal.remove.length)
      await docker(["image", "rm", "--no-prune", ...proposal.remove]);
  });
}
