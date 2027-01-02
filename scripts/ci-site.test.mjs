import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  readFile,
  link,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decision } from "./ci-route.mjs";
import test from "node:test";
import { fingerprint, requireChecks } from "./ci-site.mjs";

const sha = "a".repeat(40);
const digest = "b".repeat(64);
const projects = ["chromium", "firefox", "webkit", "visual"];

test("the verified inventory binds every byte and path to the checkout", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gallery-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "assets"));
  const file = join(root, "assets", "app.js");
  const extra = join(root, "extra");
  await writeFile(
    join(root, "revision.json"),
    JSON.stringify({ revision: sha }),
  );
  await writeFile(file, "AB");
  const expected = await fingerprint(root, sha);
  await assert.rejects(fingerprint(root, "c".repeat(40)), /revision/);
  await writeFile(file, "BA");
  assert.notEqual(await fingerprint(root, sha), expected);
  await writeFile(file, "AB");
  await writeFile(extra, "");
  assert.notEqual(await fingerprint(root, sha), expected);
  await rm(extra);
  assert.equal(await fingerprint(root, sha), expected);
  await link(file, extra);
  await assert.rejects(fingerprint(root, sha));
  await rm(extra);
  await rm(file);
  assert.notEqual(await fingerprint(root, sha), expected);
});

function jobs(mode) {
  const route = {
    result: "success",
    outputs: { mode, route_error: "false", artifact: "123", digest },
  };
  const needs = { route };
  for (const name of ["static", ...projects]) {
    needs[name] =
      mode === "full"
        ? { result: "success", outputs: { checked: digest } }
        : { result: "skipped", outputs: {} };
  }
  return needs;
}

test("only a proved Fast decision permits a skipped Full suite", () => {
  for (const mode of ["fast", "full"]) {
    const good = jobs(mode);
    requireChecks(good);
    for (const name of Object.keys(good)) {
      for (const result of ["success", "skipped", "failure", "cancelled"]) {
        if (result === good[name].result) continue;
        const bad = structuredClone(good);
        bad[name].result = result;
        assert.throws(() => requireChecks(bad));
      }
    }
  }
  for (const value of ["true", undefined]) {
    const bad = jobs("full");
    bad.route.outputs.route_error = value;
    assert.throws(() => requireChecks(bad));
  }
  for (const mode of ["", "unknown", undefined]) {
    assert.throws(() => requireChecks(jobs(mode)));
  }
  for (const key of ["artifact", "digest"]) {
    const bad = jobs("full");
    bad.route.outputs[key] = "";
    assert.throws(() => requireChecks(bad));
  }
  for (const name of projects) {
    const bad = jobs("full");
    bad[name].outputs.checked = "c".repeat(64);
    assert.throws(() => requireChecks(bad));
    delete bad[name];
    assert.throws(() => requireChecks(bad));
  }
});

test("one build per route, independent consumers, fail closed before Pages", async () => {
  const read = async (path) =>
    (
      await readFile(new URL("../.github/" + path, import.meta.url), "utf8")
    ).replaceAll("\r", "");
  const q = await read("workflows/quality.yml");
  const action = await read("actions/gallery-project/action.yml");
  const backend = await read("workflows/backend.yml");
  for (const workflow of [q, backend]) {
    assert.match(workflow, /group: .*github.event.pull_request.number/);
  }
  assert.match(
    backend,
    /cancel-in-progress: .*pull_request.*push.*github.run_attempt == 1/,
  );
  assert.match(
    q,
    /cancel-in-progress: \$\{\{ github.event_name == 'pull_request' \}\}/,
  );
  const [route, suites, verify, deploy, readback] = q.split(
    /\n  (?:static|verify|deploy|readback):\n/,
  );
  for (const flow of [route, backend])
    assert.match(
      flow,
      /id: classify\s+working-directory: app\s+run: node --experimental-strip-types \.\.\/scripts\/ci-route\.mjs/,
    );
  assert.match(
    backend,
    /steps.classify.outputs.route_error != 'false'\s+run: exit 1/,
  );
  const [, database, browser] = backend.split(
    /\n  postgres-(?:regression|browser):\n/,
  );
  for (const job of [database, browser]) {
    assert.match(
      job,
      /needs: backend\s+if: "!cancelled\(\) && needs.backend.outputs.scope != 'release' && needs.backend.outputs.scope != 'gallery'"/,
    );
    assert.match(job, /services: [*&]test-database[\s\S]*npm run migrate/);
  }
  assert.match(
    database,
    /contract:check[\s\S]*test:integration[\s\S]*backup:test[\s\S]*migration:test/,
  );
  assert.match(
    browser,
    /publication:review[\s\S]*identity:browser[\s\S]*account:browser[\s\S]*publication:test[\s\S]*publication:browser/,
  );
  assert.equal(q.match(/npm exec -- vite build/g)?.length, 1);
  assert.match(
    route,
    /Build once[\s\S]*vite build[\s\S]*acceptance-pages[\s\S]*ci-site.mjs seal[\s\S]*upload-artifact/,
  );
  assert.doesNotMatch(
    suites + action,
    /vite build|continue-on-error|--update-snapshots|--pass-with-no-tests/,
  );
  assert.match(
    suites,
    /npm run lint[\s\S]*format:check[\s\S]*npm test[\s\S]*typecheck[\s\S]*fast-lab/,
  );
  for (const name of projects) {
    const section = suites.split("\n  " + name + ":\n")[1].split("\n\n")[0];
    assert.ok(section.includes("project: " + name));
    assert.match(
      section,
      /needs: route\s+if: needs.route.outputs.mode == 'full'/,
    );
    assert.match(
      section,
      /checked: .*steps.project.outputs.checked[\s\S]*uses: .\/.github\/actions\/gallery-project[\s\S]*needs.route.outputs.artifact[\s\S]*needs.route.outputs.digest/,
    );
    if (name === "visual") assert.match(section, /runs-on: windows-2025/);
  }
  assert.match(
    action,
    /artifact-ids: .*inputs.artifact[\s\S]*ci-site.mjs check[\s\S]*npm run test:e2e -- --project=[\s\S]*check-preview.mjs[\s\S]*ci-site.mjs check/,
  );
  assert.match(
    verify,
    /needs: \[route, static, chromium, firefox, webkit, visual\][\s\S]*toJSON\(needs\)[\s\S]*ci-site.mjs gate/,
  );
  assert.match(
    verify,
    /artifact-ids: .*needs.route.outputs.artifact[\s\S]*--gate.*--require-fast.*--require-full[\s\S]*ci-site.mjs check[\s\S]*upload-pages-artifact/,
  );
  assert.match(
    deploy,
    /needs.verify.result == 'success'[\s\S]*heads\/main[\s\S]*GITHUB_SHA[\s\S]*artifact_name: .*needs.verify.outputs.pages/,
  );
  assert.match(readback, /needs.deploy.result == 'success'[\s\S]*readback.mjs/);
});

test("malformed classifier results run Full and cannot release", () => {
  const valid = { mode: "fast", reason: "verified-release", base: sha };
  assert.deepEqual(decision(valid), { mode: "fast", route_error: false });
  for (const value of [
    undefined,
    {},
    { mode: "fast" },
    { ...valid, base: "" },
    { ...valid, reason: "unverified-release" },
    { ...valid, mode: "other" },
  ]) {
    assert.deepEqual(decision(value), { mode: "full", route_error: true });
  }
  assert.deepEqual(decision({ mode: "full", reason: "manual", base: "" }), {
    mode: "full",
    route_error: false,
  });
});
