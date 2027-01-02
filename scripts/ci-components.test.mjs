import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { classifyPaths, parseDiff, plan, required, verify, infrastructure } from "./ci-components.mjs";

const base = "a".repeat(40);
const tip = "b".repeat(40);
const event = { before: base, after: tip, ref: "refs/heads/main" };
const push = { name: "push", event, tip, mode: "full", reason: "non-content" };
const ui = "app/src/moonlight/Desktop.vue";
const change = (paths) => () => ({paths, raw: paths.map(p => "M\0"+p+"\0").join("")});
const workflow = (name) => readFileSync(
  new URL("../.github/workflows/"+name+".yml", import.meta.url), "utf8",
).replaceAll("\r", "");

test("PR and main compute the same scope without authorizing a release", () => {
  for (const [scope, paths] of [
    ["gallery", [ui, "app/src/router.ts", "app/src/moonlight/app.css"]],
    ["integration", [ui, "app/src/desktopContract.ts", "app/package.json"]],
    ["integration", ["server/src/catalog/desktop.ts"]],
    ["integration", ["app/desktop/catalog.json", "app/desktop/media/" + "a".repeat(64) + ".png"]],
    ["full", ["app/desktop/media/unverified.png"]],
    ["data", [ui, "server/drizzle/0009.sql", "server/scripts/backup/snapshot.mjs"]],
    ["full", ["production/Caddyfile", ui]],
    ["full", ["scripts/ci-components.mjs"]],
    ["full", ["app/package-lock.json"]],
    ["full", [".github/workflows/quality.yml"]],
    ["full", ["some-new-dependency"]],
    ["full", ["app/src/content/published.json"]],
    ["full", []],
  ]) {
    for (const name of ["pull_request", "push"]) {
      const result = plan({...push, name}, change(paths));
      assert.equal(result.scope, scope);
      const local = required(scope, result.direct);
      for (const suite of infrastructure) {
        const independent = result.direct && result.scope === "full";
        assert.equal(Number(local.includes(suite)) + Number(independent), Number(scope === "full"));
      }
    }
  }
  assert.deepEqual(required("gallery", false), []);
  assert.ok(required("data", false).includes("full-continuity"));
  assert.ok(required("data", false).includes("postgres-regression"));
  assert.equal(plan({...push, vps:true},change([ui])).scope,"full");
  assert.equal(plan({...push, mode:"fast", reason:"verified-release"}).scope,"release");
  assert.equal(plan({...push, mode:"fast"},change([ui])).scope,"full");
  for (const name of ["schedule","workflow_dispatch"])
    assert.equal(plan({name}).scope,"full");
});

test("complete diff, including the 301st path, deletion and both sides of moves", () => {
  const raw = ("A\0"+ui+"\0").repeat(300);
  assert.equal(classifyPaths(parseDiff(raw)), "gallery");
  assert.equal(classifyPaths(parseDiff(raw+"D\0production/Caddyfile\0")), "full");
  const large = plan(push, change([...Array(300).fill(ui),"production/Caddyfile"]));
  assert.equal(large.direct, false);
  assert.ok(required(large.scope, large.direct).includes("full-deployment"));
  for (const invalid of ["M\0", "M\0broken", "R100\0a\0b\0", "T\0file\0"])
    assert.throws(() => parseDiff(invalid));
});

test("actual Git push and PR use the event range, not the last commit", (t) => {
  const root = mkdtempSync(join(tmpdir(),"ndv-053-"));
  const cwd = process.cwd();
  t.after(() => {process.chdir(cwd); rmSync(root,{recursive:true,force:true})});
  process.chdir(root);
  const git = (...args) => execFileSync("git",args,{encoding:"utf8",stdio:"pipe"}).trim();
  git("init","-q","-b","main");
  git("config","user.name","test");
  git("config","user.email","test@example.invalid");
  const commit = () => {
    git("add","-A");
    git("commit","-qm","fixture");
    return git("rev-parse","HEAD");
  };
  mkdirSync("app/src/moonlight",{recursive:true});
  writeFileSync("infra","old");
  const before = commit();
  git("checkout","-qb","ui");
  git("mv","infra",ui);
  commit();
  writeFileSync(ui,"new");
  const head = commit();
  const context = {...push,tip:head,event:{...event,before,after:head}};
  assert.equal(plan(context).scope,"full");
  assert.throws(()=>plan({...context,event:{...context.event,forced:true}}));
  assert.throws(()=>plan({...context,event:{...context.event,before:base}}));
  git("checkout","-q","main");
  git("merge","--no-ff","-qm","merge","ui");
  const pr = {base:{ref:"main",sha:before},head:{sha:head}};
  const ctx = {...push,name:"pull_request",event:{pull_request:pr},tip:git("rev-parse","HEAD")};
  assert.equal(plan(ctx).scope,"full");
  pr.head.sha = tip;
  assert.throws(()=>plan(ctx),/wrong-merge/);
});

test("gate fails on cancellation, omitted checks, extra skips or failed routing", () => {
  for (const scope of ["gallery","integration","data","full"]) {
    for (const direct of [true,false]) {
      const needs = {backend:{result:"success", outputs:{scope,direct:String(direct)}}};
      for (const job of required("full",false))
        needs[job] = {result:required(scope,direct).includes(job)?"success":"skipped"};
      verify(needs);
      for (const name of Object.keys(needs)) {
        for (const result of ["failure","cancelled","skipped","success"]) {
          if (needs[name].result !== result)
            assert.throws(()=>verify({...needs,[name]:{...needs[name],result}}));
        }
        assert.throws(()=>verify({...needs,[name]:undefined}));
      }
    }
  }
});

test("workflows bind all planned jobs, protect VPS and keep nightly off Pages", () => {
  const backend = workflow("backend");
  assert.match(backend,/schedule:\s+- cron: '17 1 \* \* \*'/);
  assert.match(backend,/schedule'[\s\S]*uses: .\/.github\/workflows\/quality.yml/);
  const gate = backend.split("\n  component-gate:")[1];
  for (const job of required("full", false)) assert.ok(gate.includes(job));
  assert.match(gate,/toJSON\(needs\)[\s\S]*ci-components.mjs verify/);
  for (const name of infrastructure) {
    const job = backend.split("\n  "+name+":")[1].split("\n\n")[0];
    assert.match(job,/direct != 'true'[\s\S]*delegated: true/);
    const child = workflow(name.slice(5));
    assert.match(child,/uses: .\/.github\/workflows\/infra-route.yml/);
    assert.match(child,/needs: infrastructure-scope\s+if: needs.infrastructure-scope.outputs.run == 'true'/);
  }
  assert.match(workflow("infra-route"), /github.event_name == 'push'.*!inputs.delegated/);
  assert.match(workflow("vps"), /steps.package.outputs.result == 'success'[\s\S]*needs.verify.outputs.verified == 'success'/);
  assert.doesNotMatch(workflow("quality"),/\n  schedule:/);
});

test("Desktop pushes delegate infra once on Full fallback and never on verified releases", () => {
  const files = ["app/desktop/catalog.json", "app/desktop/media/" + "a".repeat(64) + ".png"];
  const fallback = plan({ ...push, vps: true }, change(files));
  assert.equal(fallback.direct, false);
  assert.equal(fallback.scope, "full");
  assert.ok(infrastructure.every(job => required(fallback.scope, fallback.direct).includes(job)));
  const fast = plan({ ...push, vps: true, mode: "fast", reason: "verified-release" }, change(files));
  assert.deepEqual(required(fast.scope, fast.direct), []);
  assert.equal(plan({ ...push, vps: true }, change([...files, "server/src/main.ts"])).direct, true);
});
