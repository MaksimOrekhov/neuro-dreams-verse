import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { live } from '../../../app/src/content/live.ts'
import { validateManifest } from '../../../app/src/content/schema.ts'
import { prepare } from '../../scripts/catalog/source.mts'
import { fixture } from '../media-fixture.mjs'
import { identity } from '../identity-http.mjs'
import { account, op, path, post, setup } from '../library-http.mjs'

const bookmark = (releaseId) => ({ type: 'bookmark', releaseId })
const unbookmark = (releaseId) => ({ type: 'unbookmark', releaseId })
const reverse = (target) => ({ type: 'undo', target: target.operationId })

function catalog(ids) {
  const data = structuredClone(live)
  const base = data.releases[0]
  for (const [i, id] of ids.entries()) {
    data.releases.push({ ...base, id, slug: 'boundary-' + i, number: 100 + i })
    data.home.collections.push(id)
  }
  data.home.featured[0].release = ids.at(-1)
  return data
}

test('release keys survive import, publication, receipts, version indexes, Undo and restart', async () => {
  const ids = [
    'all',
    'ALL',
    ...[1, 255, 256, 257, 2599, 2600].map(
      (n) =>
        'Z' +
        randomBytes(n)
          .toString('base64url')
          .slice(0, n - 1),
    ),
  ]
  const data = catalog(ids)
  await fixture(async ({ runtime, media, sync, query, load }) => {
    const config = { ...runtime, media }
    assert.ok((await sync({ apply: true })).ready)
    let cookie
    const replays = []
    await identity(config, async (http) => {
      const user = await account(http, 'alice')
      cookie = user.cookie
      const response = await http.call('catalog')
      assert.equal(response.status, 200)
      const dto = JSON.parse(response.data).catalog
      validateManifest(dto, 'api')
      assert.deepEqual(dto.home.collections.slice(-ids.length), ids)
      for (const [i, id] of ids.entries()) {
        const detail = await http.call('releases/boundary-' + i)
        assert.equal(detail.status, 200)
        assert.equal(JSON.parse(detail.data).release.id, id)
        const body = op((await user.read()).revision, bookmark(id))
        const saved = await user.execute(body)
        assert.equal(saved.changed, true)
        assert.deepEqual((await user.read()).bookmarks, ids.slice(0, i + 1))
        assert.deepEqual(await user.execute(body), saved)
        const removed = await user.apply(unbookmark(id))
        assert.equal(removed.changed, true)
        const undo = op(removed.revision, reverse(removed))
        const restored = await user.execute(undo)
        assert.deepEqual(restored.undo, {
          restored: [{ kind: 'bookmark', releaseId: id }],
          skipped: [],
        })
        assert.deepEqual(await user.execute(undo), restored)
        await user.conflict('ALREADY_UNDONE', reverse(removed))
        replays.push([body, saved], [undo, restored])
      }
      const { rows } = await query(
        `select octet_length(entity) as bytes,pg_column_size(entity) as stored from library_versions where entity=$1`,
        ['b:' + ids.at(-1)],
      )
      assert.equal(rows[0].bytes, 2602)
      assert.ok(rows[0].stored >= 2602)
      assert.equal(
        (
          await query(
            "select inverse->0->'item'->>'releaseId' as id from library_receipts where operation_id=$1",
            [replays.at(-1)[0].command.target],
          )
        ).rows[0].id,
        ids.at(-1),
      )
      const changed = structuredClone(data)
      changed.works[0].title = 'Pending publication'
      await load(changed)
      assert.equal((await query('select * from catalog_publication')).rowCount, 0)
      const removed = await user.apply(unbookmark(ids.at(-1)))
      assert.equal((await user.undo(removed)).changed, true)
    })
    await identity(config, async ({ expect }) => {
      for (const [body, result] of replays)
        assert.deepEqual(JSON.parse((await expect(200, post, body, cookie)).data), result)
      assert.deepEqual(JSON.parse((await expect(200, path, undefined, cookie)).data).bookmarks, ids)
    })
  }, data)
})

test('invalid release IDs fail before storage and unknown IDs conflict', () =>
  setup(async ({ execute, conflict, read }) => {
    for (const id of ['', ' ', 'All', 'a.b', 'я', 'Z'.repeat(2601), 'Z'.repeat(32000)]) {
      const data = catalog([id])
      assert.throws(() => validateManifest(data))
      assert.throws(() => prepare(data))
      for (const command of [bookmark, unbookmark]) await execute(op('0', command(id)), 400)
    }
    for (const command of [bookmark, unbookmark])
      await conflict('UNKNOWN_RELEASE', command('Z'.repeat(2600)))
    assert.equal((await read()).revision, '0')
  }))

test('max safe work IDs, 1000-item JSON, UUIDs, UTF-16 names and final bigint revision', () =>
  setup(async ({ query, execute, read, apply, conflict }) => {
    const max = Number.MAX_SAFE_INTEGER
    const ids = Array.from({ length: 1000 }, (_, i) => max - i)
    await query(
      `insert into works(id,slug,title,theme,published_at,alt,tint,hair,light,portrait_x,portrait_y,landscape_x,landscape_y)
 select i,'work-'||i,'Test','Myth',current_date,'Alt','#112233','Black','Soft',0,100,33,66 from generate_series($1::bigint,$2::bigint) i`,
      [ids.at(-1), max],
    )
    const body = op('0', { type: 'save', ids })
    await execute({ ...body, operationId: 'bad' }, 400)
    await execute(op('0', { type: 'save', ids: [...ids, 0] }), 400)
    await execute(op('0', { type: 'save', ids: [max + 1] }), 400)
    await execute(op('0', { type: 'deleteFolder', folderId: 'bad' }), 400)
    const saved = await execute(body)
    assert.deepEqual(await execute(body), saved)
    const name = '🌙'.repeat(16)
    const folder = await apply({ type: 'createFolder', ids, name })
    const before = await read()
    assert.deepEqual(before.folders, [{ id: folder.folderId, name, ids }])
    await query('update libraries set revision=9223372036854775805')
    const removed = await apply({ type: 'unsave', ids })
    const undo = op(removed.revision, reverse(removed))
    const restored = await execute(undo)
    assert.equal(restored.undo.restored.length, 2000)
    assert.deepEqual(await execute(undo), restored)
    assert.deepEqual(await read(), { ...before, revision: '9223372036854775807' })
    await conflict('REVISION_LIMIT', { type: 'save', ids: [0, 10001] })
  }))
