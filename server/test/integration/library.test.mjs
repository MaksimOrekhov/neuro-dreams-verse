import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setup, op, path, post, account } from '../library-http.mjs'
const save = (...ids) => ({ type: 'save', ids })
const unsave = (...ids) => ({ type: 'unsave', ids })
const create = (name, ids = []) => ({ type: 'createFolder', ids, name })
const edit = (type, folderId, ...ids) => ({ type, folderId, ids })
const rename = (folderId, name) => ({ type: 'renameFolder', folderId, name })
const drop = (folderId) => ({ type: 'deleteFolder', folderId })
const bookmark = (releaseId) => ({ type: 'bookmark', releaseId })
const reverse = (target) => ({ type: 'undo', target: target.operationId })
test('real catalog, ordering, moves, deletion and no-op revision', () =>
  setup(async ({ apply, read, undo, conflict, login }) => {
    assert.deepEqual(await read(), { revision: '0', saved: [], bookmarks: [], folders: [] })
    await apply(save(10001, 0, 1))
    assert.deepEqual((await read()).saved, [10001, 0, 1])
    const repeat = await apply(save(0))
    assert.equal(repeat.changed, false)
    assert.equal(repeat.revision, '1')
    await apply(bookmark('winter-watch'))
    await apply(bookmark('Myth'))
    const { folderId: a } = await apply(create('  Луна  ', [0, 10001]))
    const { folderId: b } = await apply(create('stars'))
    await conflict('NAME_TAKEN', rename(b, 'ЛУНА'))
    await conflict('NOT_SAVED', edit('add', a, 2))
    await apply(edit('add', b, 10001))
    const moved = await apply({ type: 'move', from: a, to: b, ids: [0, 10001] })
    assert.deepEqual(
      (await read()).folders.map((f) => f.ids),
      [[], [10001, 0]],
    )
    await undo(moved)
    const before = await read()
    assert.deepEqual(before.folders, [
      { id: a, name: 'Луна', ids: [0, 10001] },
      { id: b, name: 'stars', ids: [10001] },
    ])
    const removed = await apply(unsave(10001))
    assert.deepEqual(
      (await read()).folders.map((f) => f.ids),
      [[0], []],
    )
    await undo(removed)
    assert.deepEqual(await read(await login()), {
      ...before,
      revision: String(+before.revision + 2),
    })
    const deletion = await apply(drop(a))
    assert.deepEqual((await read()).saved, before.saved)
    await undo(deletion)
    assert.deepEqual((await read()).folders, before.folders)
    await apply({ type: 'unbookmark', releaseId: 'Myth' })
    assert.deepEqual((await read()).bookmarks, ['winter-watch'])
  }))
test('Undo preserves re-saved favorites, independent changes and partial bulk results', () =>
  setup(async ({ apply, login, read, undo, conflict }) => {
    const other = await login()
    await apply(save(0, 10001, 1))
    const a = await apply(create('a', [10001, 0])),
      b = await apply(create('b', [0, 1]))
    const removed = await apply(unsave(0, 10001))
    await apply(save(0), other)
    await apply(bookmark('winter-watch'), other)
    const result = await undo(removed)
    assert.equal(result.undo.restored.length, 2)
    assert.equal(result.undo.skipped.length, 3)
    assert.deepEqual(await read(), {
      revision: '7',
      saved: [10001, 1, 0],
      bookmarks: ['winter-watch'],
      folders: [
        { id: a.folderId, name: 'a', ids: [10001] },
        { id: b.folderId, name: 'b', ids: [1] },
      ],
    })
    await conflict('ALREADY_UNDONE', reverse(removed))
    const again = await apply(unsave(0))
    await apply(save(0), other)
    assert.equal((await undo(again)).changed, false)
  }))
test('Undo checks membership, folder lifetime, dependent edits and conflicting names', () =>
  setup(async ({ apply, read, undo, login }) => {
    const other = await login()
    const start = await apply(save(0, 10001))
    const a = await apply(create('one', [0])),
      id = a.folderId
    const removed = await apply(edit('remove', id, 0))
    await apply(edit('add', id, 0), other)
    assert.equal((await undo(removed)).changed, false)
    assert.equal((await undo(a)).changed, false)
    const first = await apply(rename(id, 'two'))
    await apply(rename(id, 'three'), other)
    assert.equal((await undo(first)).changed, false)
    const deleted = await apply(drop(id))
    await apply(create('THREE', [0]), other)
    assert.equal((await undo(deleted)).changed, false)
    await undo(start)
    assert.deepEqual((await read()).saved, [0])
    const folder = (await read()).folders[0]
    const unfile = await apply(edit('remove', folder.id, 0))
    await apply(unsave(0), other)
    await apply(save(0), other)
    assert.equal((await undo(unfile)).changed, false)
    assert.deepEqual((await read()).folders[0].ids, [])
  }))
test('private routes enforce session, ownership, strict DTO, CSRF, no-store and clean logs', () =>
  setup(async (ctx) => {
    const { cookie, apply, expect, read, events, login, query } = ctx
    const body = op('0', save(0))
    await expect(401, path)
    await expect(401, post, body)
    await expect(403, post, body, cookie, { origin: 'null' })
    await expect(403, post, body, cookie, { 'x-ndv-request': '' })
    await expect(400, post, { ...body, userId: randomUUID() }, cookie)
    await expect(400, post, op('0', create('Saved')), cookie)
    await expect(413, post, { text: 'x'.repeat(65536) }, cookie)
    const secret = 'private-test-label'
    const original = await apply(create(secret))
    const bob = await account(ctx, 'bob', cookie)
    await expect(401, path, undefined, cookie)
    await bob.conflict('FOLDER_NOT_FOUND', drop(original.folderId))
    await bob.conflict('NOT_UNDOABLE', reverse(original))
    await bob.execute(op('0', save(10001), original.operationId))
    assert.deepEqual((await bob.read()).folders, [])
    assert.equal((await read(await login())).folders[0].name, secret)
    await expect(204, 'auth/logout', {}, bob.cookie)
    await expect(401, post, body, bob.cookie)
    const second = await login()
    await expect(204, 'auth/logout-all', {}, await login())
    await expect(401, path, undefined, second)
    const expired = await login()
    await query(
      "update sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'",
    )
    await expect(401, post, body, expired)
    for (const value of [secret, cookie, original.operationId, original.folderId])
      assert.ok(!JSON.stringify(events).includes(value))
  }))

test('receipt replay before revision checks, concurrent ID, no-op and bigint revisions', () =>
  setup(async ({ execute, query, read, login }) => {
    const other = await login()
    const first = op('0', save(0))
    const [a, b] = await Promise.all([execute(first), execute(first, 200, other)])
    assert.deepEqual(a, b)
    const noOp = op('1', save(0))
    const unchanged = await execute(noOp)
    const conflict = op('0', save(1))
    assert.equal((await execute(conflict, 409)).reason, 'STALE_REVISION')
    await execute({ ...conflict, expectedRevision: '1' })
    assert.deepEqual(await execute(noOp), unchanged)
    assert.deepEqual(await execute({ ...first, command: { ids: [0], type: 'save' } }), a)
    assert.equal((await execute({ ...first, command: save(2) }, 409)).reason, 'OPERATION_REUSED')
    assert.equal((await query('select * from library_receipts')).rowCount, 3)
    await query('update libraries set revision=9007199254740993')
    assert.equal((await execute(op('9007199254740993', save(3)))).revision, '9007199254740994')
    assert.equal((await read()).revision, '9007199254740994')
  }))
test('optimistic concurrency on separate sessions including simultaneous Undo', () =>
  setup(async ({ call, apply, read, login, cookie }) => {
    const second = await login()
    async function race(left, right) {
      const { revision } = await read()
      const results = await Promise.all([
        call(post, op(revision, left), cookie),
        call(post, op(revision, right), second),
      ])
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
      const loser = JSON.parse(results.find((r) => r.status === 409).data)
      assert.equal(loser.reason, 'STALE_REVISION')
      assert.equal(loser.currentRevision, (await read()).revision)
      return JSON.parse(results.find((r) => r.status === 200).data)
    }
    await race(save(0), save(0))
    const created = await race(create('one'), create('ONE'))
    await race(rename(created.folderId, 'two'), rename(created.folderId, 'three'))
    await race(save(1, 2, 3), save(2, 3, 4))
    await race(save(0, 10001), unsave(0, 2))
    const target = await apply(bookmark('Myth'))
    await race(reverse(target), reverse(target))
    assert.deepEqual((await read()).bookmarks, [])
  }))
test('fault after bulk changes rolls back data, versions, revision and receipt', () =>
  setup(async ({ apply, query, execute, read }) => {
    await apply(save(0, 1, 10001))
    await apply(create('all', [1, 0, 10001]))
    const before = await read()
    const body = op(before.revision, unsave(0, 1, 10001))
    await query(
      "create function fail_receipt() returns trigger language plpgsql as $$begin raise exception 'test failure';end$$;create trigger fail before insert on library_receipts for each row execute function fail_receipt()",
    )
    await execute(body, 503)
    assert.deepEqual(await read(), before)
    assert.equal((await query('select * from library_versions where revision>2')).rowCount, 0)
    await query('drop trigger fail on library_receipts')
    assert.equal((await execute(body)).revision, '3')
  }))
async function blocked(query, user, pattern, count = 1) {
  const deadline = performance.now() + 10000
  while (performance.now() < deadline) {
    const { rows } = await query(
      "select pid from pg_stat_activity where usename=$1 and wait_event_type='Lock' and query ilike $2",
      [user, pattern],
    )
    if (rows.length === count) return rows[0].pid
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw Error('Missing PostgreSQL lock waiter')
}
test('distinct connections make progress for Bob while Alice loses her connection before commit', () =>
  setup(async (ctx) => {
    const { query, execute, read, runtime } = ctx
    const bob = await account(ctx, 'bob')
    const body = op('0', save(0, 1))
    await query(
      "create function pause_receipt() returns trigger language plpgsql as $$begin perform pg_advisory_xact_lock(33001);return new;end$$;create trigger pause before insert on library_receipts for each row when (new.operation_id='" +
        body.operationId +
        "') execute function pause_receipt()",
    )
    await query('select pg_advisory_lock(33001)')
    const pending = execute(body, 503)
    try {
      const pid = await blocked(query, runtime.database.user, '%insert into library_receipts%')
      await bob.execute(op('0', save(10001)))
      await query('select pg_terminate_backend($1)', [pid])
      await pending
    } finally {
      await query('select pg_advisory_unlock(33001)')
    }
    assert.equal((await read()).revision, '0')
    assert.equal((await execute(body)).revision, '1')
    assert.deepEqual((await bob.read()).saved, [10001])
  }))
test('logout-all winning the owner lock makes the waiting library transaction unauthorized', () =>
  setup(async ({ query, pool, runtime, cookie, expect, login, read }) => {
    // A long transaction may reuse its pg_stat_activity snapshot. Observe
    // both waiting backends in autocommit on a separate connection.
    const observe = pool.query.bind(pool)
    await query('begin')
    try {
      await query('select id from users for update')
      const logout = expect(204, 'auth/logout-all', {}, cookie)
      await blocked(observe, runtime.database.user, '%for update%')
      const write = expect(401, post, op('0', save(0)), cookie)
      await blocked(observe, runtime.database.user, '%for update%', 2)
      await query('commit')
      await Promise.all([logout, write])
    } finally {
      await query('rollback')
    }
    assert.equal((await read(await login())).revision, '0')
  }))
test('lost response can be replayed after application restart', () =>
  setup(async ({ runtime, media, execute, apply, cookie }) => {
    const { identity } = await import('../identity-http.mjs')
    const body = op('0', create('restart'))
    const original = await execute(body)
    await apply(save(0))
    await identity({ ...runtime, media }, async ({ expect }) => {
      assert.deepEqual(JSON.parse((await expect(200, post, body, cookie)).data), original)
      const state = JSON.parse((await expect(200, path, undefined, cookie)).data)
      assert.equal(state.folders.length, 1)
      assert.equal(state.revision, '2')
    })
  }))
test('Unicode case, JS whitespace and UTF-16 limits are enforced at both boundaries', () =>
  setup(async ({ expect, cookie, apply, conflict, query }) => {
    for (const name of ['  ', 'ReCeNt', ' downloads ', 'SAVED', 'All saved', '🌙'.repeat(17)])
      await expect(400, post, op('0', create(name)), cookie)
    for (const name of ['ФОТО', 'İ', 'ΟΣ', '🌙'.repeat(16)]) {
      await apply(create(name))
      await conflict('NAME_TAKEN', create(name.toLowerCase()))
    }
    await apply(create('\u00a0Autumn\ufeff'))
    const insert = (name) =>
      query(
        'insert into library_folders(owner,folder_id,name,rank) select id,gen_random_uuid(),$1,999 from users',
        [name],
      )
    for (const name of [' Saved', '\u2000Photo', '\ufeffX', '🌙'.repeat(17), 'dOwnloads', ''])
      await assert.rejects(insert(name), { code: '23514' })
    for (const name of ['фото', 'i\u0307', 'ος', 'AUTUMN'])
      await assert.rejects(insert(name), { code: '23505' })
  }))
test('foreign keys reject a cross-owner member, direct ACL drift is rejected', () =>
  setup(async (ctx) => {
    const { query, apply, pool, runtime, media } = ctx
    const bob = await account(ctx, 'bob')
    const { folderId } = await apply(create('mine'))
    await bob.apply(save(0))
    for (const user of ['alice', 'bob'])
      await assert.rejects(
        query(
          'insert into folder_members(owner,folder_id,work_id,rank) select user_id,$1,0,1 from login_identities where subject=$2',
          [folderId, user],
        ),
        { code: '23503' },
      )
    const { migrate } = await import('../../src/db/migrate.ts')
    await query('grant update(result) on library_receipts to public')
    const admin = await pool.connect()
    try {
      await assert.rejects(migrate(admin, media, runtime.database.password), /privileges: library/)
    } finally {
      admin.release()
    }
  }))
test('references survive publication loss, metadata reimport and changes during a write', () =>
  setup(async ({ apply, read, conflict, load, sync, query }) => {
    const { live } = await import('../../../app/src/content/live.ts')
    await sync({ apply: true })
    await apply(save(0, 10001))
    await apply(bookmark('winter-watch'))
    await conflict('UNKNOWN_WORK', save(123456))
    await conflict('UNKNOWN_RELEASE', bookmark('missing'))
    const updated = structuredClone(live)
    updated.works[0].title = 'Updated Moonveil'
    updated.works[0].variants.preview.version++
    updated.releases.find((r) => r.id === 'winter-watch').members.push(3)
    await Promise.all([load(updated), apply(bookmark('Myth'))])
    assert.equal((await query('select * from catalog_publication')).rowCount, 0)
    const snapshot = await read()
    assert.deepEqual(snapshot.saved, [0, 10001])
    assert.deepEqual(snapshot.bookmarks, ['winter-watch', 'Myth'])
    assert.equal((await query('select * from release_members where work_id=3')).rowCount, 2)
    await assert.rejects(query("update works set slug='changed' where id=0"), { code: '23514' })
    assert.ok((await sync({ apply: true })).ready)
    await load(updated)
    assert.deepEqual(await read(), snapshot)
  }))
