import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkpoints, verifyCheckpoints } from "./deploy-checkpoints.mjs";

test("both matrices require every rollback case exactly once and keep recovery ordered", () => {
  const source = readFileSync(
    new URL("../.github/workflows/deployment.yml", import.meta.url),
    "utf8",
  );
  const plans = [...source.matchAll(/'(\[\{"clients":0,.*?\])'/g)];
  assert.equal(plans.length, 2);
  for (const [, json] of plans) {
    const shards = JSON.parse(json)
      .filter((job) => job.clients === 98)
      .map((job) => job.trial);
    assert.deepEqual(shards, [1, 2, 3, 4]);
    const rows = shards.flatMap((shard) =>
      checkpoints(shard).map((id) => ({ id, outcome: "pass" })),
    );
    verifyCheckpoints(rows);
    assert.equal(checkpoints(4)[0], 14);
    assert.throws(() => verifyCheckpoints(rows.slice(1)));
    assert.throws(() => verifyCheckpoints([...rows, rows[0]]));
    rows[0].outcome = "failure";
    assert.throws(() => verifyCheckpoints(rows));
  }
  assert.throws(() => checkpoints("5"));
});
