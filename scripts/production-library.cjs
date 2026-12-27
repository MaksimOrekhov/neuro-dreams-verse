// Piped into a disposable migrator container only. No account endpoint or session.
const { LibraryService } = require("./dist/library/service");
const { database } = require("./dist/bootstrap");
const { drizzle } = require("drizzle-orm/node-postgres");
const assert = require("node:assert/strict");
const pool = database();
const owner =
  process.argv[1] === "populate"
    ? require("node:crypto").randomUUID()
    : "6112157e-5144-42ed-a432-87b7078cbd93";
const target = "5bb98666-bfb1-424d-a968-494fde6cdcdc";
const library = new LibraryService({
  withViewer: (_, __, fn) => drizzle(pool).transaction((tx) => fn(tx, owner)),
});
async function run() {
  const action = process.argv[1];
  if (action === "populate") {
    await pool.query("insert into users(id) values($1)", [owner]);
    const commands = [
      { type: "save", ids: JSON.parse(process.argv[3]) },
      { type: "bookmark", releaseId: process.argv[2] },
      { type: "createFolder", name: "Trial", ids: JSON.parse(process.argv[3]) },
    ];
    for (const [index, command] of commands.entries()) {
      const r = await library.apply(undefined, {
        operationId: require("node:crypto").randomUUID(),
        expectedRevision: String(index),
        command,
      });
      assert.equal(r.changed, true);
    }
    return;
  }
  const id = Number(process.argv[2]);
  assert.ok(
    Number.isSafeInteger(id) && id >= 0 && String(id) === process.argv[2],
  );
  if (action === "save")
    await pool.query("insert into users(id) values($1)", [owner]);
  const request = {
    operationId: target,
    expectedRevision: "0",
    command: { type: "save", ids: [id] },
  };
  if (action !== "save") assert.deepEqual((await library.read()).saved, [id]);
  const receipt = await library.apply(undefined, request);
  assert.equal(receipt.revision, "1");
  assert.equal(receipt.changed, true);
  assert.deepEqual((await library.read()).saved, [id]);
  if (action === "undo") {
    const result = await library.apply(undefined, {
      operationId: "505da671-2836-4f4e-8040-a1998ef772af",
      expectedRevision: "1",
      command: { type: "undo", target },
    });
    assert.equal(result.changed, true);
    assert.deepEqual((await library.read()).saved, []);
    assert.deepEqual(await library.apply(undefined, request), receipt);
    assert.equal((await library.read()).revision, "2");
  }
}
run()
  .catch(() => {
    process.exitCode = 1;
  })
  .finally(() => pool.end());
