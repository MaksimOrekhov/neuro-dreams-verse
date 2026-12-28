import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { confirm, standalone } from "./fast-policy.mjs";
import { gate, workflows } from "./deploy-gate.mjs";

const tip = "a".repeat(40);
const base = "b".repeat(40);
const event = { before: base, after: tip, ref: "refs/heads/main" };

test("recovery follows data and Full plans, with independent lab and manual entry points", () => {
  const backend = workflow("backend");
  const recovery = workflow("continuity");
  const bench = workflow("continuity-benchmark");
  assert.equal(
    backend.match(/uses: .\/\.github\/workflows\/continuity\.yml/g)?.length,
    1,
  );
  const caller = backend
    .split("\n  full-continuity:\n")[1]
    .split("\n\n")[0]
    .replace(/\s+/g, " ")
    .trim();
  assert.equal(
    caller,
    "needs: backend if: >- !cancelled() && needs.backend.outputs.scope != 'release' && needs.backend.outputs.scope != 'gallery' && needs.backend.outputs.scope != 'integration' uses: ./.github/workflows/continuity.yml",
  );
  assert.match(
    backend,
    /mode: \$\{\{ steps\.classify\.outputs\.mode \}\}[\s\S]*id: classify\s+working-directory: app\s+run: node --experimental-strip-types \.\.\/scripts\/ci-route\.mjs/,
  );
  assert.doesNotMatch(recovery, /pull_request|paths-ignore|fast-classify/);
  assert.match(recovery, /workflow_call:[\s\S]*workflow_dispatch:/);
  assert.match(recovery, /npm run continuity:test/);
  for (const lab of [recovery, bench]) {
    assert.match(lab, /push:\s+branches: \[feature\/ndv-045-backup-monitoring/);
    assert.doesNotMatch(lab, /branches:.*\bmain\b|pull_request/);
    assert.match(lab, /workflow_dispatch:/);
  }
  assert.doesNotMatch(bench, /workflow_call:/);
  assert.doesNotMatch(backend, /uses: .*continuity-benchmark/);
});
const workflow = (name) =>
  readFileSync(
    new URL("../.github/workflows/" + name + ".yml", import.meta.url),
    "utf8",
  ).replaceAll("\r", "");

test("manual NDV-042 compares both controllers against the packaged publication ledger", () => {
  const deployment = workflow("deployment");
  assert.ok(
    deployment.includes(
      "cp scripts/{production-catalog,production-archive,deploy-probe}.mjs .local/baseline/scripts/",
    ),
  );
  assert.ok(
    deployment.includes(
      'git show "${GITHUB_SHA}:app/src/content/published.json" > .local/baseline/.local/release-ledger.json',
    ),
  );
  assert.match(
    deployment,
    /git diff --exit-code -- scripts\/deploy-state\.mjs scripts\/deploy-host\.mjs server app\/src\/content\/published\.json/,
  );
  const lab = readFileSync(new URL("./deploy-lab.mjs", import.meta.url), "utf8");
  assert.match(lab, /"before"\s*\? JSON.parse\(await readFile\("\.local\/release-ledger\.json"/);
  assert.match(lab, /Object.hasOwn\(base.site.files, path\)/);
});

test("full fallback covers ignored content, missing bases, deletes and truncated GitHub diffs", () => {
  const content =
    "M\0app/src/content/published.json\0A\0app/public/releases/a.webp\0";
  for (const raw of [
    "",
    content,
    "D\0server/old\0" + content,
    "M\0a\0".repeat(300),
    "M\0a",
  ]) {
    assert.equal(
      standalone(event, tip, () => raw),
      false,
    );
  }
  assert.equal(
    standalone(event, tip, () => {
      throw Error("missing");
    }),
    false,
  );
  assert.equal(
    standalone(event, tip, () => content + "M\0app/src/main.ts\0"),
    true,
  );
  assert.equal(
    standalone({ ...event, forced: true }, tip, () => "M\0a\0"),
    false,
  );
});

function fixture() {
  const main = { object: { sha: tip } };
  const run = {
    id: 123,
    path: ".github/workflows/backend.yml",
    head_repository: { full_name: "MaksimOrekhov/neuro-dreams-verse" },
    head_sha: tip,
    head_branch: "main",
    event: "push",
    status: "completed",
    conclusion: "success",
  };
  const step = {
    name: "Validate backend import and production projection",
    conclusion: "success",
  };
  const job = {
    name: "backend",
    head_sha: tip,
    conclusion: "success",
    steps: [step],
  };
  const api = (path) => {
    if (path === "git/ref/heads/main") return main;
    if (path === "actions/runs/123/jobs?per_page=100") return { jobs: [job] };
    assert.equal(
      path,
      "actions/workflows/backend.yml/runs?event=push&branch=main&head_sha=" +
        tip,
    );
    return { workflow_runs: [run] };
  };
  return { api, main, run, job, step };
}

test("a newer main, a failed or skipped contract, a mismatched job or a timeout cannot publish", async () => {
  const { api, main, run } = fixture();
  await confirm(api, "push", tip);
  const retry = (path) =>
    path.startsWith("actions/workflows/")
      ? { workflow_runs: [run, { ...run, id: 124, conclusion: "failure" }] }
      : api(path);
  await assert.rejects(confirm(retry, "push", tip));
  await assert.rejects(confirm(api, "pull_request", tip, base), /Superseded/);
  run.status = "in_progress";
  await assert.rejects(
    confirm(api, "push", tip, null, async () => {}),
    /not ready/,
  );
  await assert.rejects(
    confirm(api, "push", tip, null, async () => {
      main.object.sha = base;
    }),
    /Superseded/,
  );
  await confirm(api, "pull_request", tip, base);
  for (const [part, field, value] of [
    ["step", "conclusion", "skipped"],
    ["run", "conclusion", "failure"],
    ["run", "event", "pull_request"],
    ["run", "head_sha", base],
    ["job", "head_sha", base],
    ["job", "name", "postgres-regression"],
    ["job", "conclusion", "skipped"],
  ]) {
    const f = fixture();
    f[part][field] = value;
    await assert.rejects(confirm(f.api, "push", tip));
  }
});

test("a failed build or deploy blocks downstream steps using Actions success dependencies", () => {
  const q = workflow("quality");
  const [verify, deploy, readback] = q.split(/\n  (?:deploy|readback):\n/);
  assert.match(
    verify,
    /Build once[\s\S]*acceptance-pages[\s\S]*Check release-only changes against the merge base[\s\S]*--require-fast[\s\S]*fast-verify[\s\S]*--confirm[\s\S]*Package verified site/,
  );
  assert.match(
    verify,
    /Package verified site\n +if: .*github.event_name == 'push'.*\n +uses: actions\/upload-pages-artifact/,
  );
  assert.match(
    deploy,
    /needs: verify[\s\S]*github.event_name == 'push'[\s\S]*git\/ref\/heads\/main[\s\S]*exit 1[\s\S]*actions\/deploy-pages/,
  );
  assert.match(
    readback,
    /needs: deploy\n +if: "!cancelled\(\) && needs.deploy.result == 'success'"[\s\S]*if: needs.deploy.outputs.url == ''\s+run: exit 1[\s\S]*scripts\/readback.mjs/,
  );
  assert.doesNotMatch(
    verify.slice(verify.indexOf("Package verified site")) + deploy + readback,
    /continue-on-error|always\(|failure\(/,
  );
  assert.doesNotMatch(q, /workflow_dispatch:/);
});

test("Studio job names stay stable and only independent push runs can satisfy NDV-042", async () => {
  const backend = workflow("backend");
  assert.match(
    backend,
    /\n  backend:\n[\s\S]*Validate backend import and production projection/,
  );
  assert.match(workflow("quality"), /\n  verify:\n/);
  for (const name of workflows.slice(2)) {
    assert.match(
      workflow(name),
      /workflow_call:[\s\S]*push:[\s\S]*paths-ignore:[\s\S]*app\/public\/releases\/\*\*/,
    );
    assert.ok(backend.includes("uses: ./.github/workflows/" + name + ".yml"));
  }
  const api = async (path) =>
    path === "git/ref/heads/main"
      ? { object: { sha: tip } }
      : {
          workflow_runs: path.includes("local-stack")
            ? []
            : [
                {
                  id: 123,
                  path: ".github/workflows/" + path.split("/")[2],
                  event: "push",
                  head_sha: tip,
                  head_branch: "main",
                  head_repository: {
                    full_name: "MaksimOrekhov/neuro-dreams-verse",
                  },
                  status: "completed",
                  conclusion: "success",
                },
              ],
        };
  assert.equal(await gate(api, tip), null);
});
