import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { viewers } from "./deploy-viewers.mjs";
export async function folderChecks(ctx) {
  const { host, op, initial, sql, privateFixture } = ctx;
  await op(initial);
  await privateFixture();
  const version = await sql("show server_version");
  assert.match(version, /^17\./);
  console.log("R4_POSTGRES", version);
  const v = await viewers({ ...ctx, clock: Date.now, log: () => {} });
  try {
    await v.seed();
    const folderId = randomUUID(),
      u = v.users[0];
    const query = " from library_folders where folder_id='" + folderId + "'";
    const write = async (type, name) => {
      const r = await v.write(u, { type, folderId, ...(name ? { name } : {}) });
      assert.equal(r.status, 200);
      assert.equal(r.changed, true);
      console.log("R4_HTTP", type, r.status, "rev", r.revision);
    };
    await write("createFolder", "A");
    assert.equal(await sql("select name" + query), "A");
    const proof = await host.guard();
    console.log("R4_PROOF", proof.version, proof.digest);
    await write("renameFolder", "B");
    assert.equal(await sql("select name" + query), "B");
    await host.guard(proof);
    console.log("R4_RENAME PASS");
    const clocks = () =>
      sql(
        "select entity,revision from library_versions where entity like '%" +
          folderId +
          "' order by entity",
      );
    const ledger = () => sql("select count(*) from library_receipts");
    const before = [await clocks(), await ledger()];
    assert.equal(await sql("delete" + query), "DELETE 1");
    assert.equal(await sql("select count(*)" + query), "0");
    assert.deepEqual([await clocks(), await ledger()], before);
    await host.guard(proof);
    console.log(
      "R4_REPRO missing folder accepted with unchanged versions and receipts",
    );
  } finally {
    await v.close();
  }
}
