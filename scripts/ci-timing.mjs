// Read-only comparison of main push runs. Never consulted by a release gate.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { github, workflows } from "./deploy-gate.mjs";
import { greenBase } from "./ci-components.mjs";

function seconds(start, end) {
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null;
}

export function timing(job) {
  const setup = job.steps.filter((step) =>
    /^(Set up job|Run actions\/(checkout|setup-node|download-artifact|cache)@|Run (npm ci|sudo apt-get update|npm exec -- playwright install))/.test(
      step.name,
    ),
  );
  const setupSeconds = setup.reduce(
    (sum, step) => sum + (seconds(step.started_at, step.completed_at) ?? 0),
    0,
  );
  const elapsed = seconds(job.started_at, job.completed_at);
  return {
    name: job.name,
    waitAfterCreation: seconds(job.created_at, job.started_at),
    setupSeconds,
    otherSeconds: elapsed == null ? null : elapsed - setupSeconds,
    elapsed,
    end: job.completed_at,
  };
}

export async function report(get, sha, observed) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  const list = await get(
    "actions/runs?event=push&branch=main&per_page=100&head_sha=" + sha,
  );
  assert.ok(
    greenBase(sha, list),
    "Expected all seven completed green main push workflows",
  );
  const runs = list.workflow_runs.filter((r) =>
    workflows.some((w) => r.path === ".github/workflows/" + w + ".yml"),
  );
  const jobs = (
    await Promise.all(
      runs.map(async (run) => {
        const data = await get("actions/runs/" + run.id + "/jobs?per_page=100");
        assert.equal(data.total_count, data.jobs.length);
        return data.jobs.filter((j) => j.conclusion === "success").map(timing);
      }),
    )
  )
    .flat()
    .sort((a, b) => Date.parse(b.end) - Date.parse(a.end));
  const start = runs.map((r) => r.created_at).sort()[0];
  const end = jobs[0].end;
  return {
    sha,
    start,
    end,
    lastJob: jobs[0].name,
    ciSeconds: seconds(start, end),
    observedDelayUpperBound: seconds(end, observed),
    jobs,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(
    JSON.stringify(
      await report(
        github(process.env.GH_TOKEN),
        process.argv[2],
        process.argv[3],
      ),
      null,
      2,
    ),
  );
}
