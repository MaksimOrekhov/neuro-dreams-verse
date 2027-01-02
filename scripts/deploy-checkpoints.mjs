import assert from "node:assert/strict";

// Faults 1–13 each return to the seed. Keep the stateful tail together.
export function checkpoints(shard) {
  const ranges = { 1: [1, 5], 2: [6, 9], 3: [10, 13], 4: [14, 25] };
  const bounds = shard == null ? [1, 25] : ranges[shard];
  assert.ok(Array.isArray(bounds), "Unknown rollback shard");
  return Array.from(
    { length: bounds[1] - bounds[0] + 1 },
    (_, i) => bounds[0] + i,
  );
}

export function verifyCheckpoints(rows, shard) {
  assert.deepEqual(
    rows.map((row) => row.id),
    checkpoints(shard),
  );
  assert.ok(rows.every((row) => row.outcome === "pass"));
  return rows;
}
