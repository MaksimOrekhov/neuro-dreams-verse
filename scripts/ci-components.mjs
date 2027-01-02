// Orthogonal to Fast: a smaller test plan never authorizes a release.
import { execFileSync } from "node:child_process";
import { readFileSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { repo, workflows } from "./deploy-gate.mjs";
import { standalone } from "./fast-policy.mjs";

const sha = (s) => typeof s === "string" && /^(?!0{40})[a-f0-9]{40}$/.test(s);
const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], {
  encoding: "utf8", maxBuffer: 64 * 1024 ** 2, stdio: ["ignore", "pipe", "pipe"],
});

export function changes({name, event, tip}) {
  const pr = name === "pull_request";
  const base = pr ? event.pull_request?.base?.sha : event.before;
  if (!sha(tip) || !sha(base) || base === tip || git("rev-parse", "HEAD").trim() !== tip)
    throw Error("missing-range");
  if (pr) {
    const {head, base: target} = event.pull_request;
    if (target.ref !== "main" || !sha(head?.sha) || head.sha === base ||
        git("show", "-s", "--format=%P", tip).trim() !== base + " " + head.sha)
      throw Error("wrong-merge");
  } else {
    if (name !== "push" || event.ref !== "refs/heads/main" || event.after !== tip ||
        event.forced || event.created || event.deleted) throw Error("invalid-push");
    git("merge-base", "--is-ancestor", base, tip);
  }
  // Renames become deletion + addition. No path limit or GitHub files API.
  const raw = git("diff", "--no-renames", "--no-relative", "--no-ext-diff",
    "--no-textconv", "--ignore-submodules=none", "--name-status", "-z", base, tip, "--", ":/");
  return {raw, paths: parseDiff(raw)};
}

export function parseDiff(raw) {
  const fields = raw.split("\0");
  if (fields.pop() !== "" || fields.length % 2) throw Error("partial-diff");
  const paths = [];
  for (let i = 0; i < fields.length; i += 2) {
    const path = fields[i + 1];
    if (!/^[AMD]$/.test(fields[i]) || !path || /[\r\n\uFFFD]/.test(path))
      throw Error("unknown-change");
    paths.push(path);
  }
  return paths;
}

function category(path) {
  // Presentation only. Shared runtime, validation, tools and package scripts
  // are intentionally excluded. New root directories default to Full.
  if (/^app\/(src\/(moonlight|ui|components|pages|composables)\/.*\.(vue|ts|css)|src\/(router\.ts|theme\.css)|e2e\/.*\.ts)$/.test(path))
    return "ui";
  if (["app/scripts/desktop-journey.mjs", "app/scripts/readback.mjs", "app/scripts/fast-verify.mjs"].includes(path))
    return "ui";
  if (/^app\/desktop\/(catalog\.json|media\/[a-f0-9]{64}\.png)$/.test(path)) return "contract";
  if (/^docs\/.*\.md$/.test(path)) return "docs";
  if (/^server\/(drizzle\/|src\/db\/|scripts\/(backup|migration|continuity)\/)/.test(path))
    return "data";
  if (/^server\/(src\/|test\/|scripts\/(catalog\/|desktop-[^/]+\.mjs$|contract\.mjs$)|openapi\.json$|package\.json$)/.test(path))
    return "server";
  if (/^app\/(src\/(content\/(?!published\.json$)|generated\/|[^/]+\.ts$)|tests\/|fixtures\/desktop\/|scripts\/desktop-[^/]+\.mjs$|package\.json$|vite\.config\.ts$)/.test(path))
    return "contract";
  return "unknown";
}

export function classifyPaths(paths) {
  const areas = new Set(paths.map(category));
  if (!paths.length || areas.has("unknown")) return "full";
  if (areas.has("data")) return "data";
  if (areas.has("server") || areas.has("contract")) return "integration";
  return "gallery";
}

// A preceding push can still be running or superseded. Only reuse a complete
// same-repository push result. Missing evidence costs a Full run, never a pass.
export function greenBase(base, response) {
  const runs = response?.workflow_runs;
  if (!sha(base) || !Array.isArray(runs) || response.total_count !== runs.length) return false;
  return workflows.every(file => {
    const matches = runs.filter(r => r.path === ".github/workflows/"+file+".yml");
    if (matches.length !== 1) return false;
    const [r] = matches;
    return r.head_sha === base && r.head_branch === "main" && r.event === "push" &&
      r.head_repository?.full_name === repo && r.status === "completed" && r.conclusion === "success";
  });
}

function verifiedBase(base) {
  try {
    const endpoint = "repos/"+repo+"/actions/runs?event=push&branch=main&per_page=100&head_sha="+base;
    return greenBase(base, JSON.parse(execFileSync("gh", ["api", endpoint], {
      encoding: "utf8", timeout: 15000, maxBuffer: 8 * 1024 ** 2,
    })));
  } catch {
    return false;
  }
}

export function plan(context, read = changes) {
  const {name, mode, reason, event, tip, vps} = context;
  if (name === "schedule" || name === "workflow_dispatch")
    return {scope: "full", reason: name, direct: false};
  if (mode === "fast" && reason === "verified-release")
    return {scope: "release", reason, direct: false};
  const {raw, paths} = read(context);
  const direct = name === "push" && standalone(event, tip, () => raw);
  const areas = [...new Set(paths.map(category))].sort().join(",") || "empty";
  if (name === "push" && vps) {
    // All five standalone wrappers make the same deterministic ownership
    // decision. Only backend queries Actions and owns any necessary fallback.
    if (classifyPaths(paths) === "gallery") {
      if (mode === "full" && reason === "non-content" && context.prove?.(event.before))
        return {scope: "gallery", reason: areas, direct: false};
      return {scope: "full", reason: "unproven-base", direct: false};
    }
    return {scope: "full", reason: "vps-push", direct};
  }
  if (mode !== "full" || reason !== "non-content")
    return {scope: "full", reason: "unverified", direct};
  return {scope: classifyPaths(paths), reason: areas, direct};
}

export const postgres = ["postgres-regression","postgres-browser"];
export const data = ["synthetic-windows","restore-linux","full-catalog-migration","full-continuity"];
export const infrastructure = ["full-acceptance","full-local-stack","full-deployment","full-production","full-edge"];
export function required(scope, direct) {
  switch (scope) {
    case "release": case "gallery": return [];
    case "integration": return postgres;
    case "data": return [...postgres, ...data];
    case "full": return [...postgres, ...data, ...(direct ? [] : infrastructure)];
    default: throw Error("Unknown CI scope");
  }
}

export function verify(needs) {
  const {result, outputs: {scope, direct}} = needs.backend;
  if (result !== "success" || !["true","false"].includes(direct)) throw Error("Routing failed");
  const expected = required(scope, direct === "true");
  for (const job of required("full", false)) {
    const want = expected.includes(job) ? "success" : "skipped";
    if (needs[job]?.result !== want) throw Error(job + " expected " + want);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  if (process.argv[2] === "verify") {
    verify(JSON.parse(env.CHECKS));
  } else {
    const independent = process.argv[2] === "independent";
    const context = {
      prove: independent ? undefined : verifiedBase,
      name: env.GITHUB_EVENT_NAME, tip: env.GITHUB_SHA,
      event: JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")),
      mode: independent ? "full" : env.MODE,
      reason: independent ? "non-content" : env.REASON,
      vps: env.VPS === "true" || env.AUTO === "true",
    };
    let choice;
    try {
      choice = plan(context);
    } catch (error) {
      console.error("Could not verify diff", error.message);
      choice = {scope:"full", reason:"invalid-diff", direct:false};
      process.exitCode = 1;
    }
    const {scope, reason, direct} = choice;
    const run = required(scope, direct);
    const skip = required("full", false).filter(job => !run.includes(job));
    appendFileSync(env.GITHUB_OUTPUT, "scope="+scope+"\ndirect="+direct+"\n");
    appendFileSync(env.GITHUB_STEP_SUMMARY, [
      "### Component CI: "+scope+" ("+reason+")",
      independent ? "Independent infrastructure: "+(direct && scope === "full" ? "run" : "skip") :
        "Backend jobs: "+(run.join(", ") || "contract only")+"\n\nOmitted here: "+(skip.join(", ") || "none")+
        (direct && scope === "full" ? "\n\nInfrastructure runs in independent push workflows." : ""),
      "",
    ].join("\n"));
  }
}
