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
      const command =
        type === "undo"
          ? { type, target: u.last.request.operationId }
          : { type, folderId, ...(name ? { name } : {}) };
      const r = await v.write(u, command);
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
    // Retain a copy only inside the disposable fixture. No edits to clocks or receipts.
    const restore = await sql(
      "select format('insert into library_folders(owner,folder_id,name,rank) values(%L,%L,%L,%L)',owner,folder_id,name,rank)" +
        query,
    );
    const reject = async () => {
      await assert.rejects(host.guard(proof), /Library integrity failure/);
    };
    const missing = async () => {
      const before = [await clocks(), await ledger()];
      assert.equal(await sql("delete" + query), "DELETE 1");
      assert.equal(await sql("select count(*)" + query), "0");
      assert.deepEqual([await clocks(), await ledger()], before);
      await reject();
      await sql(restore);
      await host.guard(proof);
    };
    await missing();
    await write("renameFolder", "C");
    await host.guard(proof);
    await write("undo");
    assert.equal(await sql("select name" + query), "B");
    await missing();
    await write("deleteFolder");
    await host.guard(proof);
    await sql(restore);
    await reject();
    await sql("delete" + query);
    await write("undo");
    await missing();
    const ids = u.state.saved.slice(0, 2);
    assert.ok(ids.length);
    const add = await v.write(u, { type: "add", folderId, ids });
    assert.equal(add.changed, true);
    await write("renameFolder", "D");
    await host.guard(proof);
    await write("deleteFolder");
    await host.guard(proof);
    await write("undo");
    await host.guard(proof);
    await v.audit();
    console.log("R4_PASS rename, deletion, Undo, missing and unexpected folders");
  } finally {
    await v.close();
  }
}
