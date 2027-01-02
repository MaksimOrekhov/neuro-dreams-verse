import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { repo } from "./deploy-gate.mjs";

const sha = /^[a-f0-9]{40}$/;

// This proof only suppresses duplicate calls of full suites already triggered
// on push. It cannot grant fast mode. Avoid assuming a GitHub paths-ignore
// match on a large diff or a rename from outside the release directory.
export function standalone(event, tip, diff) {
  if (
    !sha.test(event.before) ||
    !sha.test(tip) ||
    event.after !== tip ||
    event.ref !== "refs/heads/main" ||
    event.forced ||
    event.created ||
    event.deleted
  )
    return false;
  try {
    const changes = diff(event.before, tip).split("\0");
    if (changes.pop() !== "" || changes.length % 2 || changes.length >= 600)
      return false;
    for (let i = 0; i < changes.length; i += 2) {
      const file = changes[i + 1];
      if (
        changes[i] !== "D" &&
        file &&
        file !== "app/src/content/published.json" &&
        !file.startsWith("app/public/releases/") &&
        // Desktop-only pushes delegate any Full fallback to backend.yml.
        // Independent workflow wrappers still report their scope to the VPS.
        !/^app\/desktop\/(catalog\.json|media\/[a-f0-9]{64}\.png)$/.test(file)
      )
        return true;
    }
  } catch {
    // Missing base or truncated output. Let the caller run every regression.
  }
  return false;
}

export function contract(api, tip) {
  const { workflow_runs } = api(
    "actions/workflows/backend.yml/runs?event=push&branch=main&head_sha=" + tip,
  );
  const run = workflow_runs.sort((a, b) => b.id - a.id)[0];
  if (!run) return false;
  assert.equal(run.path, ".github/workflows/backend.yml");
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.head_sha, tip);
  assert.equal(run.head_branch, "main");
  assert.equal(run.event, "push");
  if (run.status !== "completed") return false;
  assert.equal(run.conclusion, "success");
  const { jobs } = api("actions/runs/" + run.id + "/jobs?per_page=100");
  assert.ok(
    jobs.some(
      (job) =>
        job.name === "backend" &&
        job.head_sha === tip &&
        job.conclusion === "success" &&
        job.steps.some(
          (step) =>
            step.name === "Validate backend import and production projection" &&
            step.conclusion === "success",
        ),
    ),
    "Missing verified backend contract",
  );
  return true;
}

export async function confirm(api, event, tip, base, pause = sleep) {
  const expected = event === "pull_request" ? base : tip;
  assert.match(expected, sha);
  const current = () =>
    assert.equal(
      api("git/ref/heads/main").object.sha,
      expected,
      "Superseded by another main revision",
    );
  if (event === "push") {
    for (let retry = 0; ; retry++) {
      current();
      if (contract(api, tip)) break;
      if (retry >= 36) throw Error("Backend contract not ready");
      await pause(5000);
    }
  } else assert.equal(event, "pull_request");
  current();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  if (process.argv[2] === "--confirm") {
    const api = (path) =>
      JSON.parse(
        execFileSync(
          "gh",
          ["api", "repos/" + env.GITHUB_REPOSITORY + "/" + path],
          { encoding: "utf8", timeout: 15000 },
        ),
      );
    await confirm(api, env.GITHUB_EVENT_NAME, env.GITHUB_SHA, env.PR_BASE);
  } else {
    const diff = (from, to) =>
      execFileSync(
        "git",
        ["diff", "--no-renames", "--name-status", "-z", from, to, "--"],
        { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 },
      );
    const direct =
      env.GITHUB_EVENT_NAME === "push" &&
      standalone(
        JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")),
        env.GITHUB_SHA,
        diff,
      );
    appendFileSync(env.GITHUB_OUTPUT, "standalone=" + direct + "\n");
  }
}
