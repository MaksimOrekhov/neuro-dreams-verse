// Disposable runner only. A client outside the Compose slice shares only the API
// network namespace. A private Unix socket keeps identity strictly on loopback.
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { request } from "node:http";
import { mkdir, rm, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { sha } from "./deploy-release.mjs";

const connector = `
const net=require('node:net')
net.createServer(client=>{
 const remote=net.connect(3000,"127.0.0.1")
 client.on("error",()=>remote.destroy()).on("error",()=>client.destroy())
 remote.on("error",()=>client.destroy())
 client.on("close",()=>remote.destroy())
 remote.on("close",()=>client.destroy())
 client.pipe(remote).pipe(client)
}).listen('/io/api')
`;
const empty = () => ({ saved: [], bookmarks: [], folders: [] });
export async function viewers({
  dir,
  id,
  docker,
  sql,
  base,
  gallery,
  clock,
  log,
}) {
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  // The loopback SSH fixture reserves "client" for its ephemeral key.
  const io = dir + "/viewer-socket";
  await mkdir(io, { mode: 0o700 });
  let container;
  async function close() {
    if (!container) return;
    assert.match(container, /^[0-9a-f]{64}$/);
    assert.equal(
      await docker([
        "inspect",
        "--format",
        '{{index .Config.Labels "ndv.client"}}',
        container,
      ]),
      id,
    );
    await docker(["rm", "-f", container]);
    container = null;
    await rm(io + "/api", { force: true });
  }
  async function start() {
    await close();
    container = await docker([
      "run",
      "-d",
      "--rm",
      "--pull",
      "never",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--user",
      process.getuid() + ":" + process.getgid(),
      "--label",
      "ndv.client=" + id,
      "--network",
      "container:" + id + "-api-1",
      "-v",
      io + ":/io",
      base.images.api.ref,
      "node",
      "-e",
      connector,
    ]);
    for (let i = 0; i < 80; i++) {
      if (
        await stat(io + "/api").then(
          (f) => f.isSocket(),
          () => false,
        )
      )
        return;
      await delay(50);
    }
    throw Error("Loopback client unavailable");
  }

  const users = Array.from({ length: 6 }, (_, i) => ({
    alias: "lab" + i,
    password: randomBytes(24).toString("hex"),
    rev: 0,
    state: empty(),
    tail: Promise.resolve(),
    receipts: new Map(),
    step: 0,
  }));
  const serialize = (u, fn) => (u.tail = u.tail.then(fn));
  const works = gallery.works.map((w) => w.id),
    releaseId = gallery.releases[0].id;
  assert.ok(works.length >= 2);
  const library = "me/library";
  async function http(
    u,
    path,
    data,
    kind,
    client = "control",
    owner = u.id,
    drop = false,
  ) {
    const row = {
      client,
      user: u.alias,
      operationId: data?.operationId ?? "",
      type: kind,
      expected: data?.expectedRevision ?? "",
      target: data?.command?.target ?? "",
      send: clock(),
    };
    const reply = await new Promise((resolve) => {
      const req = request(
        {
          socketPath: io + "/api",
          path: "/api/v1/" + path,
          method: data ? "POST" : "GET",
          agent: false,
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            "X-NDV-Request": "1",
            "Content-Type": "application/json",
            ...(u.cookie ? { cookie: u.cookie } : {}),
            ...(owner ? { "X-NDV-Owner": owner } : {}),
          },
        },
        (r) => {
          // Drop the reply after the server has committed, before the client reads the result.
          if (drop && r.statusCode === 200) {
            r.destroy();
            resolve({ status: "lost" });
            return;
          }
          let text = "";
          r.setEncoding("utf8")
            .on("data", (s) => (text += s))
            .on("error", () => resolve({ status: "connection" }))
            .on("end", () => {
              if (r.headers["set-cookie"])
                u.cookie = r.headers["set-cookie"][0].split(";")[0];
              if (path === "me" && r.statusCode === 200)
                u.id = r.headers["x-ndv-owner"];
              resolve({ status: r.statusCode, text });
            });
        },
      );
      req.on("error", () => resolve({ status: "connection" }));
      req.setTimeout(3000, () => req.destroy());
      req.end(data ? JSON.stringify(data) : undefined);
    });
    const body = reply.text ? JSON.parse(reply.text) : {};
    Object.assign(row, {
      end: clock(),
      status: reply.status,
      revision: body.revision ?? body.currentRevision ?? "",
      reason: body.reason ?? "",
      changed: body.changed ?? "",
      response: body.operationId ? sha(JSON.stringify(body)) : "",
    });
    log(row);
    return { body, row };
  }
  const send = (u, ...args) => http(u, library + "/operations", ...args);
  async function auth(u, action) {
    const creds = { username: u.alias, password: u.password };
    const { row } = await http(
      u,
      "auth/" + action,
      ["register", "login"].includes(action) ? creds : {},
      action,
    );
    assert.equal(
      row.status,
      action === "register" ? 202 : action === "login" ? 200 : 204,
      action,
    );
    if (action === "login") {
      const prev = u.id;
      const me = await http(u, "me", null, "me");
      assert.ok(
        me.row.status === 200 &&
          u.id &&
          (!prev || prev === u.id) &&
          me.body.username === u.alias,
      );
    } else if (action.startsWith("logout")) {
      assert.equal((await http(u, library, null, "revoked")).row.status, 401);
    }
  }
  // Client-side model, independent of server code, revision clocks and receipts.
  function apply(u, cmd, prior) {
    const s = u.state,
      ids = cmd.ids;
    const f = s.folders.find((f) => f.id === cmd.folderId);
    const add = (a, x) => a.push(...x.filter((i) => !a.includes(i)));
    const remove = (a) => a.filter((i) => !ids.includes(i));
    switch (cmd.type) {
      case "save":
        add(s.saved, ids);
        break;
      case "unsave":
        s.saved = remove(s.saved);
        for (const f of s.folders) f.ids = remove(f.ids);
        break;
      case "bookmark":
        add(s.bookmarks, [releaseId]);
        break;
      case "unbookmark":
        s.bookmarks = [];
        break;
      case "createFolder":
        s.folders.push({ id: cmd.folderId, name: cmd.name, ids: [] });
        break;
      case "renameFolder":
        f.name = cmd.name;
        break;
      case "deleteFolder":
        s.folders = s.folders.filter((x) => x !== f);
        break;
      case "add":
        add(f.ids, ids);
        break;
      case "remove":
        f.ids = remove(f.ids);
        break;
      case "undo":
        assert.equal(cmd.target, prior.request.operationId);
        u.state = structuredClone(prior.before);
        break;
      default:
        throw Error("Unknown operation");
    }
  }
  async function write(u, cmd, client = "control", drop = false) {
    const operationId = randomUUID();
    const req = { operationId, expectedRevision: String(u.rev), command: cmd };
    let { row, body } = await send(u, req, cmd.type, client, u.id, drop);
    if (
      row.status === "lost" ||
      row.status === "connection" ||
      row.status >= 500
    ) {
      const uncertain = row;
      for (let i = 0; i < 200; i++) {
        await delay(300);
        const retry = await send(u, req, "resolve", client);
        row = retry.row;
        body = retry.body;
        if (row.status === 200) break;
      }
      assert.equal(row.status, 200, "Unresolved operation");
      uncertain.resolved = row.revision;
    }
    if (row.status === 429) return row;
    assert.equal(row.status, 200, cmd.type);
    assert.equal(body.operationId, operationId);
    const before = structuredClone(u.state);
    apply(u, cmd, u.last);
    assert.equal(
      body.changed,
      JSON.stringify(before) !== JSON.stringify(u.state),
    );
    if (body.changed) u.rev++;
    assert.equal(body.revision, String(u.rev));
    if (cmd.type === "undo")
      assert.ok(body.undo.restored.length && !body.undo.skipped.length);
    u.last = { request: req, body, before };
    u.receipts.set(operationId, u.last);
    return row;
  }
  async function replay(u, client = "control") {
    const r = await send(u, u.last.request, "replay", client);
    if (r.row.status === 200) assert.deepEqual(r.body, u.last.body);
    else assert.ok([429, "connection", 503].includes(r.row.status));
    return r.row;
  }
  function toggle(u) {
    const ids = works.slice(0, Math.max(1, works.length - 1));
    return { type: u.state.saved.includes(ids[0]) ? "unsave" : "save", ids };
  }
  async function dispatch(user, slot, client) {
    const u = users[user % 5];
    if (slot === "read")
      return (await http(u, library, null, "read", client)).row;
    return serialize(u, async () => {
      if (slot === "repeat" && u.last) {
        if (
          ["bookmark", "save"].includes(u.last.request.command.type) &&
          u.last.body.changed
        )
          return write(
            u,
            { type: "undo", target: u.last.request.operationId },
            client,
          );
        return replay(u, client);
      }
      if (slot === "bookmark")
        return write(
          u,
          {
            type: u.state.bookmarks.length ? "unbookmark" : "bookmark",
            releaseId,
          },
          client,
        );
      if (slot === "folder") {
        const f = u.state.folders[0],
          folderId = f?.id ?? randomUUID(),
          ids = u.state.saved.slice(0, 2);
        const cmd = !f
          ? { type: "createFolder", folderId, name: "A" }
          : f.name === "A"
            ? { type: "renameFolder", folderId, name: "B" }
            : f.ids.length
              ? { type: "remove", folderId, ids: f.ids }
              : ids.length && u.step++ % 2 === 0
                ? { type: "add", folderId, ids }
                : { type: "deleteFolder", folderId };
        return write(u, cmd, client);
      }
      return write(u, toggle(u), client);
    });
  }
  const control = users[5];
  async function marker(drop = false) {
    const row = await write(control, toggle(control), "control", drop);
    assert.equal(row.changed, true);
    return row;
  }
  async function seed() {
    await start();
    for (const u of users) {
      await auth(u, "register");
      await auth(u, "login");
      await write(u, { type: "save", ids: works.slice(0, 2) });
    }
    assert.equal(new Set(users.map((u) => u.id)).size, users.length);
    const u = control;
    const invalid = { ...u.last.request, operationId: randomUUID() };
    const wrong = await send(u, invalid, "wrongOwner", "control", users[0].id);
    assert.equal(wrong.row.status, 401);
    const stale = await send(u, invalid, "stale");
    assert.equal(stale.row.status, 409);
    assert.equal(stale.body.reason, "STALE_REVISION");
    await replay(u);
    const reused = await send(
      u,
      { ...u.last.request, expectedRevision: "1" },
      "reuse",
    );
    assert.equal(reused.body.reason, "OPERATION_REUSED");
    const folderId = randomUUID(),
      ids = works.slice(0, 2);
    for (const command of [
      { type: "createFolder", folderId, name: "A" },
      { type: "renameFolder", folderId, name: "B" },
      { type: "add", folderId, ids },
      { type: "remove", folderId, ids: [ids[0]] },
      { type: "add", folderId, ids: [ids[0]] },
      { type: "deleteFolder", folderId },
      { type: "bookmark", releaseId },
    ])
      await write(u, command);
    const target = u.last.request.operationId;
    await write(u, { type: "undo", target });
    const undo = await send(
      u,
      {
        operationId: randomUUID(),
        expectedRevision: String(u.rev),
        command: { type: "undo", target },
      },
      "secondUndo",
    );
    assert.equal(undo.body.reason, "ALREADY_UNDONE");
  }
  async function account() {
    await auth(
      { alias: "joined", password: randomBytes(24).toString("hex") },
      "register",
    );
    const stale = await send(
      control,
      { ...control.last.request, operationId: randomUUID() },
      "conflict",
    );
    assert.equal(stale.row.status, 409);
    assert.equal(stale.body.reason, "STALE_REVISION");
    // An intervening write to the same entity prevents an older inverse from undoing it.
    await write(control, { type: "bookmark", releaseId });
    const target = control.last.request.operationId;
    await write(control, { type: "unbookmark", releaseId });
    const req = {
      operationId: randomUUID(),
      expectedRevision: String(control.rev),
      command: { type: "undo", target },
    };
    const { row, body } = await send(control, req, "undoModified");
    assert.equal(row.status, 200);
    assert.deepEqual(body, {
      operationId: req.operationId,
      revision: req.expectedRevision,
      changed: false,
      undo: {
        restored: [],
        skipped: [
          { item: { kind: "bookmark", releaseId }, reason: "MODIFIED" },
        ],
      },
    });
    control.receipts.set(req.operationId, { request: req, body });
    await write(control, { type: "bookmark", releaseId });
    await write(control, {
      type: "undo",
      target: control.last.request.operationId,
    });
    await replay(control);
    for (const action of ["logout", "login", "logout-all", "login"])
      await auth(control, action);
  }
  async function audit() {
    let total = 0;
    for (const u of users)
      await serialize(u, async () => {
        const api = await http(u, library, null, "audit");
        assert.equal(api.row.status, 200);
        assert.deepEqual(api.body, { revision: String(u.rev), ...u.state });
        const db = JSON.parse(
          await sql(`select json_build_object(
 'revision',l.revision::text,
 'saved',coalesce((select json_agg(work_id order by rank) from saved_works where owner=l.owner),'[]'),
 'bookmarks',coalesce((select json_agg(release_id order by rank) from release_bookmarks where owner=l.owner),'[]'),
 'folders',coalesce((select json_agg(json_build_object('id',f.folder_id,'name',name,'ids',
 coalesce((select json_agg(work_id order by rank) from folder_members where owner=l.owner and folder_id=f.folder_id),'[]')) order by rank) from library_folders f where owner=l.owner),'[]'),
 'receipts',(select json_agg(json_build_array(operation_id,fingerprint,result,undo_of) order by revision) from library_receipts where owner=l.owner)
 ) from libraries l join login_identities a on a.user_id=l.owner where a.subject='${u.alias}'`),
        );
        const { receipts, ...state } = db;
        assert.deepEqual(state, api.body);
        assert.equal(receipts.length, u.receipts.size);
        for (const [id, fingerprint, result, undo] of receipts) {
          const expected = u.receipts.get(id);
          assert.ok(expected);
          assert.equal(fingerprint, sha(JSON.stringify(expected.request)));
          assert.deepEqual(result, expected.body);
          assert.equal(undo, expected.request.command.target ?? null);
        }
        total += receipts.length;
        log({
          client: "audit",
          user: u.alias,
          type: "reconciled",
          revision: u.rev,
          status: 200,
          send: api.row.send,
          end: clock(),
          receipts: receipts.length,
          response: sha(JSON.stringify(state)),
        });
      });
    return total;
  }
  return { seed, marker, account, dispatch, audit, start, close, users, write };
}
