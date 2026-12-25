import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import assert from 'node:assert/strict'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
  rename,
} from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { disposable } from '../disposable.mjs'
import { importCatalog } from '../../scripts/catalog/import.mts'
import { publicRoot, inspect, verify, prepare } from '../../scripts/catalog/source.mts'
import { readSnapshot, fingerprint } from '../../scripts/catalog/snapshot.mts'

async function waitFor(check, { timeout, interval }) {
  const until = Date.now() + timeout
  while (!(await check())) {
    assert.ok(Date.now() < until, 'import did not wait for advisory lock')
    await delay(interval)
  }
}
import { baseline as data, baselineRoot } from '../catalog-v1.mjs'

function fixture(name, fn) {
  test(name, async (t) =>
    disposable(async ({ pool, upgrade }) => {
      await upgrade()
      const client = await pool.connect()
      const run = (input = data, options = {}) =>
        importCatalog(client, input, { root: baselineRoot, ...options })
      try {
        await fn({ run, client, pool, t })
      } finally {
        client.release()
      }
    }),
  )
}

async function copyTree(t) {
  const root = await mkdtemp('node_modules/check-media-')
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const w of data.works)
    for (const { url } of Object.values(w.variants)) {
      await mkdir(dirname(join(root, url)), { recursive: true })
      await copyFile(join(publicRoot, url), join(root, url))
    }
  return root
}

for (const mode of ['replace', 'same size', 'disappear', 'directory link']) {
  fixture(
    'unchanged apply rejects file change while waiting for lock: ' + mode,
    async ({ pool, client, t, run }) => {
      const root = await copyTree(t)
      const apply = { apply: true, root }
      await run(data, apply)
      const target = join(root, data.works[0].variants.thumb.url)
      const original = await readFile(target)
      const before = await fingerprint(client.query.bind(client))
      const log = await client.query('select * from catalog_imports')
      const lock = await pool.connect()
      let waiting
      const issued = new Promise((resolve) => {
        waiting = resolve
      })
      const observed = {
        query(sql, params) {
          const q = client.query(sql, params)
          if (sql.includes('pg_advisory_xact_lock(25001)')) waiting()
          return q
        },
      }
      let pending
      try {
        await lock.query('begin')
        await lock.query('select pg_advisory_xact_lock(25001)')
        pending = importCatalog(observed, data, apply)
        await Promise.race([issued, pending])
        await waitFor(
          () =>
            lock
              .query('select pg_blocking_pids($1) as blockers', [client.processID])
              .then((r) => r.rows[0].blockers.includes(lock.processID)),
          { timeout: 5000, interval: 10 },
        )
        if (mode === 'replace') await copyFile(join(root, data.works[1].variants.thumb.url), target)
        if (mode === 'same size') {
          const modified = Buffer.from(original)
          modified[modified.length - 1] ^= 1
          await writeFile(target, modified)
        }
        if (mode === 'disappear') await unlink(target)
        if (mode === 'directory link') {
          await rename(join(root, 'media'), join(root, 'actual'))
          await symlink(
            resolve(root, 'actual'),
            join(root, 'media'),
            process.platform === 'win32' ? 'junction' : 'dir',
          )
        }
      } finally {
        await lock.query('rollback')
        lock.release()
      }
      await assert.rejects(pending, /Media changed during import/)
      assert.deepEqual(await fingerprint(client.query.bind(client)), before)
      assert.deepEqual((await client.query('select * from catalog_imports')).rows, log.rows)
      if (mode === 'directory link') {
        await unlink(join(root, 'media'))
        await rename(join(root, 'actual'), join(root, 'media'))
      } else await writeFile(target, original)
      const recovered = await run(data, apply)
      assert.equal(recovered.result, 'unchanged')
      assert.equal(recovered.media, 'source_verified')
      assert.deepEqual(await fingerprint(client.query.bind(client)), before)
    },
  )
}

for (const [field, change] of [
  ['home.latestCount', (d) => (d.home.latestCount = 2147483648)],
  ['works[0].publishedAt', (d) => (d.works[0].publishedAt = '0000-01-01')],
  ['releases[0].number', (d) => (d.releases[0].number = 2147483648)],
  ['works[0].variants.thumb.version', (d) => (d.works[0].variants.thumb.version = 2147483648)],
  ['releases[0].publishedAt', (d) => (d.releases[0].publishedAt = '0000-01-01')],
  [
    'releases[4].id',
    (d) =>
      (d.releases[4].id = Array.from({ length: 80 }, (_, i) =>
        createHash('sha256').update(String(i)).digest('hex'),
      ).join('')),
  ],
  ['works[0].id', (d) => (d.works[0].id = -0)],
  ['works[0].tags', (d) => (d.works[0].tags.extra = undefined)],
]) {
  fixture('dry and apply reject unrepresentable ' + field, async ({ run, client }) => {
    const input = structuredClone(data)
    change(input)
    const before = await fingerprint(client.query.bind(client))
    const attempts = []
    for (const apply of [false, true]) {
      try {
        const r = await run(input, { apply })
        attempts.push({ result: r.result, canApply: r.canApply, error: r.error })
      } catch (e) {
        attempts.push({ threw: e.code ?? e.message })
      }
    }
    assert.ok(
      attempts.every(
        (r) => r.result === 'blocked' && r.canApply === false && r.error.field === field,
      ),
      JSON.stringify(attempts),
    )
    assert.deepEqual(attempts[0], attempts[1])
    assert.deepEqual(await fingerprint(client.query.bind(client)), before)
  })
}

fixture(
  'optional undefined is canonical before digest, plan, round-trip and replay',
  async ({ client, run }) => {
    const explicit = structuredClone(data)
    explicit.works[0].characterId = undefined
    const before = structuredClone(explicit)
    const implicit = await run()
    const dry = await run(explicit)
    assert.equal(implicit.digest, dry.digest)
    assert.equal(implicit.token, dry.token)
    assert.deepEqual(implicit.works, dry.works)
    assert.equal((await run(explicit, { apply: true, expect: implicit.token })).result, 'applied')
    verify(data, await readSnapshot(client))
    for (const input of [explicit, data]) {
      const report = await run(input, { apply: true })
      assert.equal(report.result, 'unchanged')
      assert.equal(report.revision, '1')
    }
    assert.deepEqual(before, explicit)
    assert.equal(Object.hasOwn(explicit.works[0], 'characterId'), true)
    assert.equal(
      Object.hasOwn((await inspect(explicit, baselineRoot)).data.works[0], 'characterId'),
      false,
    )
  },
)
fixture('snapshot caller input before the first database await', async ({ run }) => {
  const d = structuredClone(data)
  const initial = await run()
  const pending = run(d)
  d.works[0].title = 'Another edit'
  assert.equal((await pending).digest, initial.digest)
})
test('integer limits are field-specific and checked before touching images', async () => {
  const positive = [1, 2147483647]
  const unsafe = [-1, 0, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1]
  for (const [field, set, big] of [
    ['home.latestCount', (d, n) => (d.home.latestCount = n)],
    ['releases[4].number', (d, n) => (d.releases[4].number = n)],
    ...['version', 'width', 'height', 'bytes'].map((k) => [
      'works[0].variants.thumb.' + k,
      (d, n) => (d.works[0].variants.thumb[k] = n),
      k === 'bytes',
    ]),
  ]) {
    for (const n of [...unsafe, ...(big ? [] : [2147483648, Number.MAX_SAFE_INTEGER])]) {
      const d = structuredClone(data)
      set(d, n)
      await assert.rejects(
        inspect(d, 'absent'),
        (e) => e.field === field && e.code === 'INTEGER_OUT_OF_RANGE',
      )
    }
    for (const n of [...positive, ...(big ? [2147483648, Number.MAX_SAFE_INTEGER] : [])]) {
      const d = structuredClone(data)
      if (field === 'releases[4].number' && n === 1) d.releases[0].number = 6
      set(d, n)
      assert.doesNotThrow(() => prepare(d))
    }
  }
  for (const n of unsafe.filter((n) => n !== 0)) {
    const d = structuredClone(data)
    d.works[0].id = n
    assert.throws(
      () => prepare(d),
      (e) => e.field === 'works[0].id',
    )
  }
})

fixture(
  'PostgreSQL round-trips valid dates, bigint IDs, focus extremes, character IDs and int4 limits',
  async ({ client, run }) => {
    const d = structuredClone(data)
    d.home.latestCount = 2147483647
    d.works[0].characterId = 'Guardian_01'
    d.works[0].portrait = '0% 100%'
    d.works[0].landscape = '100% 0%'
    d.works[0].publishedAt = '0001-01-01'
    d.works[1].publishedAt = '9999-12-31'
    d.works[2].publishedAt = '2024-02-29'
    d.works[3].variants.preview.version = 2147483647
    d.releases[0].publishedAt = '9999-12-31'
    d.releases[1].publishedAt = '0001-01-01'
    d.releases[4].number = 2147483647
    d.works[8].id = Number.MAX_SAFE_INTEGER
    d.releases[4].cover = Number.MAX_SAFE_INTEGER
    d.releases[4].members = [Number.MAX_SAFE_INTEGER]
    const dry = await run(d)
    assert.equal(dry.canApply, true)
    assert.equal((await run(d, { apply: true, expect: dry.token })).result, 'applied')
    verify(d, await readSnapshot(client))
    assert.equal((await run(d, { apply: true })).result, 'unchanged')
  },
)

test('normalization preserves whitelist and rejects null, malformed characters, required fields and invalid dates', () => {
  for (const mutate of [
    (d) => (d.works[0].characterId = null),
    (d) => (d.works[0].characterId = 'bad/id'),
    (d) => (d.works[0].extra = undefined),
    (d) => (d.works[0].title = undefined),
    (d) => (d.works[0].publishedAt = '2023-02-29'),
    (d) => (d.releases[0].publishedAt = '1900-02-29'),
    (d) => (d.works[0].portrait = '101% 10%'),
    (d) => (d.works[0].landscape = '2.5% 90%'),
    (d) => (d.home.featured[0].work = -0),
    (d) => (d.releases[0].members[0] = -0),
    (d) => (d.releases[0].cover = -0),
  ]) {
    const d = structuredClone(data)
    mutate(d)
    assert.throws(() => prepare(d), /Invalid public manifest/)
  }
})

fixture(
  'blocked reports are safe JSON and matching receipt 1 replays without allocating IDs',
  async ({ run, client }) => {
    const dry = await run()
    assert.equal(dry.digest, '0191d6e7c9828adc0bfd7243fe3063603f6ffc64ce17847019e23a4bf4b10b3b')
    await run(data, { apply: true })
    const stale = await run(data, { apply: true, expect: dry.token })
    assert.equal(stale.canApply, false)
    const d = structuredClone(data)
    d.home.latestCount = 2147483648
    const blocked = JSON.parse(JSON.stringify(await run(d, { apply: true })))
    assert.equal(blocked.error.code, 'INTEGER_OUT_OF_RANGE')
    assert.equal(blocked.error.field, 'home.latestCount')
    assert.equal(blocked.media, undefined)
    assert.doesNotMatch(JSON.stringify(blocked), /password|postgres:|SELECT|[A-Z]:[\\/]/i)
    const result = await run(data, { apply: true })
    assert.equal(result.result, 'unchanged')
    assert.equal(result.revision, '1')
    assert.equal(result.uniqueFiles, 27)
    assert.equal(result.workCount, 9)
    assert.equal(result.releaseCount, 5)
    assert.deepEqual(
      (await client.query('select id from works where id in (0,10001) order by id')).rows,
      [{ id: '0' }, { id: '10001' }],
    )
    assert.equal(
      (await client.query('select next_id from work_allocator')).rows[0].next_id,
      '10002',
    )
    assert.equal(
      (await client.query("select number from releases where id='winter-watch'")).rows[0].number,
      5,
    )
  },
)
