// Bind every consumer to the exact dist tree produced by this run, including
// the revision embedded by Vite. File modes and timestamps vary across OSes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function fingerprint(root, sha) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.ok((await lstat(root)).isDirectory());
  const hash = createHash("sha256");
  async function visit(dir) {
    for (const name of (await readdir(join(root, dir))).sort()) {
      assert.ok(!name.includes("\\"));
      const path = dir + name;
      const file = join(root, path);
      const entry = await lstat(file);
      if (entry.isDirectory()) {
        hash.update(JSON.stringify([path, "dir"]));
        await visit(path + "/");
      } else {
        assert.ok(entry.isFile() && entry.nlink === 1, path);
        const digest = createHash("sha256")
          .update(await readFile(file))
          .digest("hex");
        hash.update(JSON.stringify([path, digest]));
      }
    }
  }
  await visit("");
  const revision = JSON.parse(
    await readFile(join(root, "revision.json"), "utf8"),
  );
  assert.equal(revision.revision, sha, "Wrong build revision");
  return hash.digest("hex");
}

export function requireBuild(id, digest) {
  assert.match(id, /^[1-9]\d*$/, "Missing artifact ID");
  assert.match(digest, /^[0-9a-f]{64}$/, "Missing build digest");
}

// GitHub can report a workflow as green even with skipped jobs. Only Fast
// may skip these jobs. Keep an explicit allowlist independent of the DAG.
export function requireChecks(needs) {
  const { route } = needs;
  assert.equal(route.result, "success");
  assert.equal(route.outputs.route_error, "false", "Routing failed");
  const { mode, artifact, digest } = route.outputs;
  assert.ok(mode === "full" || mode === "fast", "Unknown route");
  const full = mode === "full";
  requireBuild(artifact, digest);
  for (const name of ["static", "chromium", "firefox", "webkit", "visual"]) {
    assert.equal(needs[name].result, full ? "success" : "skipped", name);
    if (full && name !== "static")
      assert.equal(
        needs[name].outputs.checked,
        digest,
        name + " checked a different build",
      );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  const mode = process.argv[2];
  if (mode === "gate") {
    requireChecks(JSON.parse(env.CHECKS));
  } else if (mode === "require") {
    requireBuild(env.ARTIFACT_ID, env.EXPECTED);
  } else {
    const digest = await fingerprint("app/dist", env.GITHUB_SHA);
    if (mode === "seal") {
      await appendFile(env.GITHUB_OUTPUT, "digest=" + digest + "\n");
    } else {
      assert.equal(mode, "check");
      assert.equal(digest, env.EXPECTED, "Artifact contents changed");
    }
    console.log("Site SHA-256", digest, "revision", env.GITHUB_SHA);
  }
}
