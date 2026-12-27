import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { settings } from '../../src/bootstrap.ts'
import { identity } from '../../test/identity-http.mjs'
import { account, op, path, post } from '../../test/library-http.mjs'
import { serveStack } from '../account-stack.mjs'
import { fixture, review } from '../migration/fixture.mjs'
import { migrate } from '../migration/engine.mjs'
import { client, enable, produce, stage } from '../publication/producer.mjs'
import { lab, source } from '../backup/lab.mjs'
import { recover } from '../backup/restore.mjs'
import { tables } from '../backup/snapshot.mjs'
import { digest, exclusive, exists, Failure, list, verify, write } from '../backup/vault.mjs'
import { cycle, drain, rotate, status } from './cycle.mjs'
import { summary } from './watch.mjs'
import { evaluate } from './incidents.mjs'
import { history, retrieve, scratch, sync, transport } from './store.mjs'

const env = process.env
const day = 86400000
const offline = async () => {
  throw new Failure('transfer')
}
const runDrain = ({ root, storage, remote, recipient, pins, now }) =>
  exclusive(root, async () =>
    drain(root, await status(root, storage), remote, recipient, pins, now),
  )

// Each crash runs in a fresh process against the disposable fixture, never
// against the test runner itself. SIGKILL also bypasses the normal unlock path.
async function worker() {
  const config = settings()
  assert.equal(config.production, false)
  assert.equal(config.database.host, '127.0.0.1')
  assert.match(config.database.database, /^fixture_[a-f0-9]{20}$/)
  const root = env.NDV_BACKUP_ROOT
  const storage = env.NDV_STORAGE_UUID
  const remote = await transport(join(root, 'loopback.conf'), 'mock:' + storage)
  const opts = {
    root,
    storage,
    remote,
    recipient: env.NDV_RECIPIENT,
    pins: env.NDV_PIN_ROOT,
    now: () => Number(process.argv[3]),
    dbVolume: env.NDV_DB_VOLUME,
  }
  const crash = () => process.kill(process.pid, 'SIGKILL')
  if (process.argv[2] === '--queue-crash') {
    remote.upload = crash
    await cycle({ ...opts, config, cleanup: true })
  } else {
    const commit = remote.commit
    remote.commit = async (...args) => {
      await commit(...args)
      crash()
    }
    await runDrain(opts)
  }
}

function child(opts, file, ...args) {
  const vars = {
    ...env,
    PGDATABASE: opts.config.database.database,
    NDV_MEDIA_ROOT: opts.config.media,
    NDV_BACKUP_ROOT: opts.root,
    NDV_STORAGE_UUID: opts.storage,
    NDV_PIN_ROOT: opts.pins,
  }
  delete vars.NODE_TEST_CONTEXT
  const result = spawnSync(process.execPath, ['--import', 'tsx', file, ...args], {
    env: vars,
    encoding: 'utf8',
    timeout: 90000,
  })
  assert.ifError(result.error)
  return result
}

async function publish(ctx) {
  return serveStack(
    ctx,
    async ({ key }) => {
      const send = client(key)
      const draft = await produce(ctx.query, 'one', 2)
      const { id } = await send('prepare', draft.input)
      await stage(send, draft)
      const { reviewId } = await send(id + '/inspect')
      const approval = { confirm: 'APPROVE-TEST-' + reviewId }
      await send(id + '/approve', approval)
      const result = await send(id + '/commit', approval)
      assert.equal(result.state, 'Published')
      return draft.input.entry
    },
    enable,
  )
}

// This oracle is held outside the vault. Compare the served catalog, IDs and
// bytes as well as a real login, receipt replay and Undo in the restored clone.
async function catalog(http) {
  const response = await http.call('catalog')
  assert.equal(response.status, 200)
  return JSON.parse(response.data)
}
async function restored(ctx, ref) {
  assert.equal((await ctx.query('select 1 from sessions')).rowCount, 0)
  assert.deepEqual((await ctx.query('select id from users')).rows, ref.users)
  assert.equal((await ctx.query('select next_id from work_allocator')).rows[0].next_id, ref.next)
  await identity({ ...ctx.runtime, media: ctx.media }, async (http) => {
    const projected = await catalog(http)
    assert.deepEqual(projected, ref.catalog)
    for (const work of projected.catalog.works) {
      for (const file of Object.values(work.variants)) {
        const sha256 = /-([0-9a-f]{64})\.webp$/.exec(file.url)[1]
        await ctx.store.verify({ sha256, bytes: file.bytes })
      }
    }
    await http.expect(401, 'me', undefined, ref.cookie)
    const { cookie } = await http.expect(200, 'auth/login', ref.credentials)
    const read = async () => JSON.parse((await http.expect(200, path, undefined, cookie)).data)
    assert.deepEqual(await read(), ref.library)
    const execute = async (command) =>
      JSON.parse((await http.expect(200, post, command, cookie)).data)
    assert.deepEqual(await execute(ref.mutation), ref.receipt)
    const undo = await execute(
      op(ref.library.revision, { type: 'undo', target: ref.bookmark.operationId }),
    )
    assert.equal(undo.changed, true)
    assert.deepEqual(
      (await read()).bookmarks,
      ref.library.bookmarks.filter((id) => id !== ref.release),
    )
  })
}

async function exercise(t, ctx, { root, config, target }, http) {
  const storage = await ctx.store.identity()
  const pins = join(env.NDV_LOSS, 'pins-' + storage)
  await mkdir(pins, { mode: 0o700 })
  const connect = async (name, port) => {
    const file = join(root, name)
    await write(
      file,
      '[mock]\ntype = webdav\nurl = http://127.0.0.1:' + port + '\nvendor = other\n',
    )
    return transport(file, 'mock:' + storage)
  }
  const remote = await connect('loopback.conf', 8390)
  const unavailable = await connect('offline.conf', 1)
  const recipient = env.NDV_RECIPIENT
  let clock = Date.now()
  const opts = {
    root,
    storage,
    remote,
    pins,
    recipient,
    config: source(ctx),
    now: () => clock,
    dbVolume: env.NDV_DB_VOLUME,
  }
  const crash = (mode) => {
    const result = child(opts, fileURLToPath(import.meta.url), mode, String(clock))
    assert.equal(result.signal, 'SIGKILL', mode)
  }
  const current = () => status(root, storage)
  const credentials = { username: 'winter', password: randomUUID() }
  const viewer = await account(http, credentials.username, undefined, credentials.password)
  const initial = (await catalog(http)).catalog
  const ids = initial.works.slice(0, 2).map((w) => w.id)
  const mutation = op('0', { type: 'save', ids })
  const receipt = await viewer.execute(mutation)
  const { folderId } = await viewer.apply({ type: 'createFolder', name: 'Start', ids })
  let release = initial.releases[0].id
  let bookmark = await viewer.apply({ type: 'bookmark', releaseId: release })
  const oracle = async () => ({
    credentials,
    mutation,
    receipt,
    bookmark,
    release,
    cookie: viewer.cookie,
    catalog: await catalog(http),
    library: await viewer.read(),
    users: (await ctx.query('select id from users')).rows,
    next: (await ctx.query('select next_id from work_allocator')).rows[0].next_id,
  })
  const localRestore = (dir, id, ref) =>
    recover(
      config,
      dir,
      id,
      target((clone) => restored(clone, ref)),
    )
  const externalRestore = (id, ref) =>
    scratch(root, async (blank) => {
      const escrow = JSON.parse(await readFile(join(pins, id + '.pin'), 'utf8'))
      assert.equal(escrow.id, id)
      assert.equal(escrow.storage, storage)
      const copy = await retrieve(blank, remote, id, escrow.pin, env.NDV_IDENTITY_FILE, storage)
      assert.equal(copy.revision, ref.catalog.revision)
      await localRestore(blank, id, ref)
    })
  const captured = new Set()
  let name
  async function change() {
    clock += day
    name = 'Snapshot ' + (captured.size + 1)
    assert.ok((await viewer.apply({ type: 'renameFolder', folderId, name })).changed)
  }
  async function fresh() {
    const state = await current()
    const m = await verify(root, state.id, tables)
    assert.equal(m.created, state.local)
    assert.ok(!captured.has(m.id))
    captured.add(m.id)
    const folder = await readFile(join(root, m.id, 'library_folders.copy'), 'utf8')
    assert.ok(folder.includes('\t' + name + '\t'), 'Stale library in snapshot ' + captured.size)
    assert.equal(m.tables.library_receipts.rows, Number((await viewer.read()).revision))
    assert.equal(m.revision, (await catalog(http)).revision)
    return state
  }
  const degraded = (state) => {
    assert.ok(state.transferError)
    assert.ok(!state.localError)
    assert.equal(Date.parse(state.retryAt) - clock, 900000 * 2 ** (state.attempts - 1))
    assert.equal(evaluate({ at: Date.now() }, [], state)['External transfer'].level, 'Critical')
  }

  // The original regression: even before the first receipt there must be
  // exactly four different points after three failed runs and one healthy run.
  let first
  for (let i = 1; i <= 3; i++) {
    await change()
    await assert.rejects(cycle({ ...opts, remote: unavailable }), /transfer/)
    const state = await fresh()
    if (i === 1) first = state.id
    degraded(state)
    assert.equal(state.receipt, undefined)
    assert.deepEqual(state.pending, i === 1 ? [first] : [first, state.id])
    assert.equal((await list(root)).length, i)
  }
  await change()
  await cycle(opts)
  const healthy = await fresh()
  assert.equal((await list(root)).length, 4)
  assert.equal(healthy.receipt.id, healthy.id)
  assert.deepEqual(healthy.pending, [])
  assert.deepEqual(await remote.markers(), [first + '.json', healthy.id + '.json'].sort())
  const before = await oracle()
  // Protect two distinct generations: the last drill and the newest receipt.
  await recover(
    config,
    root,
    first,
    target(async () => {}),
  )
  t.diagnostic('1, 2: four cycles, four verified snapshots, two external generations')

  let active, intent
  const start = clock
  for (let i = 1; i <= 30; i++) {
    if (i === 2) {
      const { release: addition, works } = await publish(ctx)
      release = addition.id
      await viewer.apply({ type: 'save', ids: works.map((w) => w.id) })
      bookmark = await viewer.apply({ type: 'bookmark', releaseId: release })
      assert.equal(bookmark.changed, true)
    }
    await change()
    if (i === 3) crash('--queue-crash')
    else {
      const upload = async () => {
        if (i === 7) {
          const manual = child(opts, 'scripts/backup/cli.mjs', 'create', '--json')
          assert.equal(manual.status, 1)
          assert.equal(JSON.parse(manual.stdout).code, 'vault_busy')
        }
        await offline()
      }
      await assert.rejects(
        cycle({ ...opts, cleanup: true, remote: { ...remote, upload } }),
        /transfer/,
      )
    }
    const state = await fresh()
    if (i !== 3) degraded(state)
    const simulated = evaluate({ at: clock }, [], {
      ...state,
      local: new Date(clock).toISOString(),
      external: new Date(start).toISOString(),
    })
    assert.equal(simulated['local overdue'], undefined)
    if (i >= 2) assert.equal(simulated['external overdue'].level, 'Critical')
    active ??= state.id
    assert.deepEqual(state.pending, i === 1 ? [active] : [active, state.id])
    assert.equal(Date.parse(state.pendingSince), start + day)
    assert.equal(Date.parse(state.queuedAt), clock)
    assert.equal(state.receipt.id, healthy.id)
    assert.equal(state.external, healthy.local)
    const file = join(root, '.pending-' + active, 'intent.json')
    intent ??= digest(await readFile(file))
    assert.equal(digest(await readFile(file)), intent)
    const kept = (await list(root)).map((copy) => copy.id)
    for (const id of [first, healthy.id, active, state.id]) assert.ok(kept.includes(id))
    assert.ok(kept.length <= 6 + Number(i === 3), 'Unbounded local retention')
    if ([1, 3, 7, 30].includes(i))
      t.diagnostic(
        'offline day ' + i + ': kept ' + kept.length + ', pending ' + state.pending.length,
      )
  }
  assert.equal(clock - start, 30 * day)
  await assert.rejects(rotate(root, storage, false), /pending_transfer/)
  assert.equal((await rotate(root, storage, false, true)).confirmedCopy, first)
  const newest = await current()
  const after = await oracle()
  assert.notEqual(after.catalog.revision, before.catalog.revision)
  assert.ok(after.catalog.catalog.releases.some((r) => r.id === release))
  assert.ok(Number(after.library.revision) > Number(before.library.revision))
  await externalRestore(healthy.id, before)
  await localRestore(root, newest.id, after)
  t.diagnostic(
    '3, 4, 8, 15, 17–21: 30 daily points, bounded queue, independent restores before reconnect',
  )

  crash('--recover-crash')
  assert.ok((await remote.markers()).includes(active + '.json'))
  assert.ok(!(await exists(join(root, active + '.receipt'))))
  assert.deepEqual((await current()).pending, [active, newest.id])
  await runDrain(opts)
  const done = await current()
  assert.deepEqual(done.pending, [])
  assert.deepEqual(
    (await readdir(root)).filter((name) => name.startsWith('.transfer-')),
    [],
  )
  assert.equal(done.receipt.id, newest.id)
  assert.equal(done.external, newest.local)
  assert.ok(!done.transferError)
  assert.equal(evaluate({ at: Date.now() }, [], done)['External transfer'], undefined)
  const records = await history(root, storage)
  assert.deepEqual(
    records.map((r) => r.index.id),
    [newest.id, active, healthy.id, first],
  )
  assert.ok(Object.keys(records[1].media).length)
  for (const [sha, blob] of Object.entries(records[1].media))
    assert.deepEqual(records[0].media[sha], blob)
  const immutable = {
    ...remote,
    upload: () => assert.fail('repeat upload'),
    commit: () => assert.fail('repeat marker'),
  }
  for (const id of [active, newest.id]) {
    const retry = await sync(root, immutable, id, recipient, storage)
    assert.equal(retry.sent, 0)
    assert.ok(!(await exists(join(root, '.pending-' + id))))
  }
  await externalRestore(newest.id, after)
  t.diagnostic(
    '9, 13, 14: commit interrupted, replay verified, WebP ciphertext reused, newest remote restored',
  )

  await rename(pins, pins + '-offline')
  await change()
  await assert.rejects(cycle(opts))
  const unpinned = await fresh()
  degraded(unpinned)
  assert.equal(unpinned.receipt.id, newest.id)
  assert.deepEqual(unpinned.pending, [unpinned.id])
  await change()
  await cycle({ ...opts, remote: undefined, localOnly: true })
  const local = await fresh()
  assert.equal(local.receipt.id, newest.id)
  assert.deepEqual(local.pending, [unpinned.id, local.id])
  await rename(pins + '-offline', pins)
  await runDrain(opts)
  assert.equal((await current()).receipt.id, local.id)
  assert.ok(await exists(join(pins, unpinned.id + '.pin')))
  t.diagnostic('7: unavailable pin directory, local capture, escrow reconciliation')

  await change()
  await assert.rejects(cycle({ ...opts, remote: { ...remote, upload: offline } }), /transfer/)
  const broken = await fresh()
  const copy = join(root, broken.id, 'library_folders.copy')
  const saved = await readFile(copy)
  await writeFile(copy, 'broken')
  await change()
  await assert.rejects(cycle(opts), /dump_checksum/)
  const latest = await fresh()
  degraded(latest)
  assert.deepEqual(latest.pending, [broken.id, latest.id])
  assert.equal(latest.receipt.id, local.id)
  assert.ok(!(await remote.markers()).includes(broken.id + '.json'))
  await writeFile(copy, saved)
  await runDrain(opts)
  assert.equal((await current()).receipt.id, latest.id)
  assert.deepEqual(
    (await readdir(root)).filter((k) => k.startsWith('.pending-')),
    [],
  )
  t.diagnostic('12: corrupt queued dump blocked, new capture intact, repaired queue drained')
  // Neither a provider nor escrow is consulted when starting the local job.
  const unmounted = {
    ...opts,
    pins: join(root, 'not-mounted'),
    remote: () => assert.fail('provider'),
    localOnly: true,
    cleanup: true,
  }
  await change()
  const queued = await cycle(unmounted)
  await fresh()
  await change()
  const next = await cycle(unmounted)
  assert.deepEqual(next.pending, [next.id])
  assert.equal(next.pendingSince, queued.pendingSince)
  assert.equal(next.receipt.id, latest.id)
  const pendingFile = join(root, next.id, 'library_folders.copy')
  const good = await readFile(pendingFile)
  await writeFile(pendingFile, 'broken')
  await assert.rejects(runDrain(opts), /dump_checksum/)
  const health = await summary(root, storage)
  assert.equal(health.externalHealth, 'Degraded')
  assert.equal(health.localHealth, 'Degraded')
  assert.equal(health.transferError, 'dump_checksum')
  assert.ok(health.retryAt && health.pendingBytes > 0)
  await writeFile(pendingFile, good)
  await runDrain(opts)
  assert.equal((await summary(root, storage)).pendingCount, 0)
}

if (env.NDV_LAB === 'offline-fixtures') {
  if (['--queue-crash', '--recover-crash'].includes(process.argv[2])) await worker()
  else
    test('fresh local backups through WebDAV and pin outages, rotation and recovery', (t) =>
      lab((options) =>
        fixture(async (ctx) => {
          await migrate(ctx, 'apply', await review(ctx))
          await identity({ ...ctx.runtime, media: ctx.media }, (http) =>
            exercise(t, ctx, options, http),
          )
        }),
      ))
}
