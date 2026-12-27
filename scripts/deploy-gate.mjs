import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { validSHA } from "./deploy-release.mjs";
export const repo = "MaksimOrekhov/neuro-dreams-verse";
export const workflows = [
  "quality",
  "backend",
  "local-stack",
  "acceptance",
  "production",
  "edge",
  "deployment",
];
export function github(token) {
  return async (path, download = false) => {
    const response = await fetch(
      "https://api.github.com/repos/" + repo + "/" + path,
      {
        headers: {
          authorization: "Bearer " + token,
          accept: "application/vnd.github+json",
        },
        signal: AbortSignal.timeout(download ? 600000 : 20000),
      },
    );
    if (!response.ok) throw Error("GitHub API " + response.status);
    return download ? response.body : response.json();
  };
}
export async function current(get, target) {
  assert.ok(validSHA(target));
  assert.equal(
    (await get("git/ref/heads/main")).object.sha,
    target,
    "Stale SHA",
  );
}
export async function gate(get, target) {
  await current(get, target);
  let source;
  const runs = [];
  for (const file of workflows) {
    const path = file + ".yml";
    const { workflow_runs: list } = await get(
      "actions/workflows/" +
        path +
        "/runs?branch=main&event=push&head_sha=" +
        target +
        "&per_page=100",
    );
    const r = list.sort((a, b) => b.id - a.id)[0];
    if (!r || r.status !== "completed") return null;
    assert.ok(
      r.path === ".github/workflows/" + path &&
        r.head_branch === "main" &&
        r.event === "push" &&
        r.head_sha === target &&
        r.head_repository.full_name === repo &&
        r.conclusion === "success",
      "CI blocked: " + file,
    );
    runs.push(r.html_url);
    if (file === "deployment") source = r;
  }
  const { artifacts } = await get(
    "actions/runs/" + source.id + "/artifacts?name=release-" + target,
  );
  assert.equal(artifacts.length, 1);
  const [a] = artifacts;
  assert.ok(
    !a.expired &&
      a.name === "release-" + target &&
      a.workflow_run.id === source.id &&
      a.workflow_run.head_sha === target &&
      /^sha256:[0-9a-f]{64}$/.test(a.digest),
  );
  return {
    id: a.id,
    digest: a.digest,
    size: a.size_in_bytes,
    build: source.id,
    runs,
  };
}
export function parse(line) {
  if (line === "status") return { mode: "status" };
  const parts = line.match(
    /^(deploy|rollback) ([0-9a-f]{40}) ([0-9a-f]{40}|none)$/,
  );
  if (!parts) throw Error("Restricted request");
  return {
    mode: parts[1],
    target: parts[2],
    expected: parts[3] === "none" ? null : parts[3],
  };
}
async function workflow(env) {
  const {
    MODE: mode,
    TARGET: target,
    EXPECTED: expected,
    GITHUB_SHA: sha,
  } = env;
  const get = github(env.GH_TOKEN);
  assert.ok(
    env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === "refs/heads/main",
  );
  assert.ok(
    ["deploy", "status", "rollback", "dry-run", "prepare"].includes(mode),
  );
  await current(get, sha);
  let artifact;
  if (mode === "rollback" || mode === "deploy")
    parse(
      mode +
        " " +
        target +
        " " +
        (env.GITHUB_EVENT_NAME === "workflow_run" ? "none" : expected),
    );
  if (!["rollback", "status"].includes(mode)) {
    assert.equal(sha, target);
    for (let i = 0; i < 60; i++) {
      artifact = await gate(get, target);
      if (artifact) break;
      await delay(30000);
    }
    assert.ok(artifact, "CI incomplete");
  }
  await appendFile(
    env.GITHUB_STEP_SUMMARY,
    [
      "## VPS · " + mode,
      "main `" + sha + "`",
      ...(artifact
        ? [
            "Verified release [archive](https://github.com/" +
              repo +
              "/actions/runs/" +
              artifact.build +
              "/artifacts/" +
              artifact.id +
              ")",
            "`" + artifact.digest + "`",
            ...artifact.runs,
          ]
        : ["Local last-good journal and schema checks required."]),
    ].join("\n\n") + "\n",
  );
}
if (process.argv[2] === "--gate") await workflow(process.env);
