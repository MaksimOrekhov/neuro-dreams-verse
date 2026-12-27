import { retirement } from "./deploy-retire.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { parse, workflows, gate, repo } from "./deploy-gate.mjs";
import {
  plan,
  effective,
  transition,
  readState,
  locked,
} from "./deploy-state.mjs";
import { journal, sha } from "./deploy-release.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
const a = "1".repeat(40),
  b = "2".repeat(40);
const migrations = await journal();
const active = {
  format: 2,
  sha: a,
  config: "layout",
  publication: "public",
  mediaUUID: "storage",
  migrations,
  schema: {
    postgres: 17,
    minimum: migrations.length,
    maximum: migrations.length,
  },
  images: {
    edge: { digest: "caddy" },
    api: { digest: "api" },
    db: { digest: "db" },
  },
  api: "one",
};
const next = {
  ...active,
  sha: b,
  images: { ...active.images, api: { digest: "labelOnly" } },
};
test("remote grammar is closed", () => {
  assert.deepEqual(parse("status"), { mode: "status" });
  for (const mode of ["deploy", "rollback"])
    assert.deepEqual(parse(mode + " " + b + " " + a), {
      mode,
      target: b,
      expected: a,
    });
  for (const line of [
    "",
    "shell",
    "status; id",
    "status\nid",
    "deploy HEAD " + a,
    "deploy " + a + " " + b + " --force",
    "rollback latest",
    "deploy " + a + " " + a + "\n",
  ])
    assert.throws(() => parse(line));
});
test("main gate verifies each exact workflow and sealed artifact", async () => {
  const get = async (path) => {
    if (path.startsWith("git/")) return { object: { sha: b } };
    if (path.includes("/artifacts"))
      return {
        artifacts: [
          {
            id: 2,
            name: "release-" + b,
            digest: "sha256:" + sha("ok"),
            workflow_run: { head_sha: b, id: 5 },
          },
        ],
      };
    return {
      workflow_runs: [
        {
          id: 5,
          path: ".github/workflows/" + path.split("/")[2],
          status: "completed",
          conclusion: "success",
          event: "push",
          head_repository: { full_name: repo },
          head_sha: b,
          head_branch: "main",
        },
      ],
    };
  };
  assert.equal((await gate(get, b)).runs.length, workflows.length);
  await assert.rejects(gate(get, a));
  for (const field of [
    { name: "release-" + a },
    { workflow_run: { head_sha: a, id: 5 } },
    { workflow_run: { head_sha: b, id: 6 } },
    { expired: true },
    { digest: "sha256:invalid" },
  ])
    await assert.rejects(
      gate(async (path) => {
        const data = await get(path);
        if (data.artifacts) Object.assign(data.artifacts[0], field);
        return data;
      }, b),
    );
  for (const field of [
    { conclusion: "failure" },
    { event: "pull_request" },
    { head_sha: a },
    { path: "other" },
    { head_branch: "dev" },
  ])
    await assert.rejects(
      gate(async (path) => {
        const data = await get(path);
        if (path.includes("/edge.yml/"))
          data.workflow_runs.push({
            ...data.workflow_runs[0],
            ...field,
            id: 6,
          });
        return data;
      }, b),
    );
  assert.equal(
    await gate(
      (path) =>
        path.includes("/backend.yml/") ? { workflow_runs: [] } : get(path),
      b,
    ),
    null,
  );
});
test("service selection and exact rollback boundaries", () => {
  const { change } = plan(active, next);
  assert.deepEqual(change, ["web"]);
  assert.equal(effective(active, next, change).images.api.digest, "api");
  assert.deepEqual(plan(active, { ...next, api: "two" }).change, [
    "api",
    "web",
  ]);
  assert.deepEqual(
    plan(active, { ...next, images: { edge: { digest: "new" } } }).change,
    ["web", "caddy"],
  );
  for (const diff of [
    { mediaUUID: "other" },
    { publication: "withdrawn" },
    { config: "unknown" },
    { migrations: [{ version: 1, hash: "corrupt" }, ...migrations.slice(1)] },
  ])
    assert.throws(() => plan(active, { ...next, ...diff }, true));
});
test(
  "no live initialization or migration",
  { skip: process.platform !== "linux" },
  async () => {
    const dir = await mkdtemp(tmpdir() + "/ndv42-");
    try {
      const host = { dir, current: async () => {} };
      await assert.rejects(
        transition(host, {
          mode: "deploy",
          expected: null,
          target: a,
          release: active,
        }),
        /NDV-045/,
      );
      assert.equal((await readState(dir)).active, null);
      await locked(dir, () =>
        assert.rejects(
          locked(dir, async () => {}),
          /Concurrent/,
        ),
      );
    } finally {
      await rm(dir, { recursive: true });
    }
  },
);
test("retirement protects active, last-good, running, pinned and pending", () => {
  const img = (v) => ({ digest: "sha256:" + sha(v), ref: v });
  const state = {
    active: { sha: a, images: { web: img("a") } },
    previous: { sha: b, images: { web: img("b") } },
  };
  const archive = {
    sha: "3".repeat(40),
    images: ["a", "b", "pin", "busy", "old"].map(img),
  };
  assert.deepEqual(
    retirement(state, archive, [img("pin").digest], [img("busy").digest])
      .remove,
    ["old"],
  );
  assert.throws(() =>
    retirement({ ...state, pending: {} }, archive, [img("pin").digest], []),
  );
  assert.throws(() => retirement(state, archive, [], []));
});
