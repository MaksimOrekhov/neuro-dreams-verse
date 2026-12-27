import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import fs, { readFile, writeFile, readdir, rename, mkdir } from 'node:fs/promises'
import { fixture, review } from '../migration/fixture.mjs'
import { migrate } from '../migration/engine.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture, tables } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { verify, exclusive, exists, write, digest } from '../backup/vault.mjs'
import { transport, scratch, retrieve, history, validateRemote, sync } from './store.mjs'
import { collect } from './probe.mjs'
import { evaluate } from './incidents.mjs'
import { cycle, status, rotate, synchronize } from './cycle.mjs'
import { prune } from '../backup/operations.mjs'
import { retire } from './retention.mjs'
const env = process.env
function age(dir) {
  const identity = join(dir, randomUUID())
  execFileSync('age-keygen', ['-o', identity], { stdio: 'ignore' })
  return {
    identity,
    recipient: execFileSync('age-keygen', ['-y', identity], { encoding: 'utf8' }).trim(),
  }
}
// Restrict crash injection to the disposable test subprocess. Stop immediately
// after the filesystem operation, before the CLI can run its cleanup handlers.
async function crashWorker() {
  const [, , , id, stop] = process.argv
  for (const method of ['rename', 'link']) {
    const operation = fs[method]
    fs[method] = async (from, to) => {
      await operation(from, to)
      if (to === stop) process.kill(process.pid, 'SIGKILL')
    }
  }
  syncBuiltinESMExports()
  process.argv.splice(2, 3, 'sync', '--id', id, '--json')
  await import('./cli.mjs')
}

function crashSync(cliEnv, id, stop) {
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/continuity/store.test.mjs', '--stop-after', id, stop],
    { env: cliEnv, timeout: 90000 },
  )
  assert.ifError(child.error)
  assert.equal(child.signal, 'SIGKILL', 'CLI did not reach ' + stop.split('/').at(-1))
}

async function interruptedSync(opts, first, next, cliEnv, commands, config, target) {
  const { root, remote, recipient, storage, pins } = opts
  const cut = (phase, after) => ({
    ...remote,
    [phase]: async (...args) => {
      if (after) await remote[phase](...args)
      throw Error('transfer_cut')
    },
  })
  await assert.rejects(cycle({ ...opts, remote: cut('upload'), cleanup: true }), /transfer_cut/)
  const failed = await status(root, storage)
  const { id } = failed
  assert.equal(failed.failed, true)
  assert.equal(failed.receipt.id, first.id)
  const pending = join(root, '.pending-' + id)
  const intentFile = join(pending, 'intent.json')
  const intent = async () => {
    const { data } = JSON.parse(await readFile(intentFile, 'utf8'))
    return { digest: digest(JSON.stringify(data.draft)), committing: data.committing }
  }
  const original = await intent()
  assert.equal(original.committing, false)
  const receipt = join(root, id + '.receipt')
  const pinFile = join(pins, id + '.pin')
  const restart = (connection) => sync(root, connection, id, recipient, storage)
  await assert.rejects(sync(root, remote, id, next.recipient, storage), /recipient_mismatch/)
  await assert.rejects(restart({ ...remote, scope: digest('other') }), /remote_mismatch/)
  const savedIntent = await readFile(intentFile)
  await writeFile(intentFile, '{"data":{}}')
  await assert.rejects(restart(remote), /intent_checksum/)
  await writeFile(intentFile, savedIntent)
  await assert.rejects(rotate(root, storage, true), /pending_transfer/)
  await assert.rejects(retire(root, remote, storage), /pending_transfer/)
  for (const [phase, after] of [
    ['upload', true],
    ['download', false],
    ['download', true],
    ['commit', false],
    ['commit', true],
  ]) {
    assert.deepEqual(await remote.markers(), [first.id + '.json'])
    await assert.rejects(restart(cut(phase, after)), /transfer_cut/)
    assert.deepEqual(await intent(), { ...original, committing: phase === 'commit' })
    assert.ok(!(await exists(receipt)))
  }
  const destination = join(env.NDV_LOSS, 'objects', 'faults')
  const marker = join(destination, id + '.json')
  const published = await readFile(marker)
  const expected = digest(published)
  const files = (await readdir(destination)).sort()
  const readOnly = {
    ...remote,
    upload: () => assert.fail('Unexpected second upload'),
    commit: () => assert.fail('Unexpected second commit'),
  }
  // A marker on its own cannot authenticate this generation.
  const offline = join(root, 'offline-intent')
  await rename(pending, offline)
  await assert.rejects(restart(readOnly), /untrusted_marker/)
  await rename(offline, pending)
  await assert.rejects(
    restart({ ...readOnly, read: (dir) => write(join(dir, id + '.json'), '{}') }),
    /receipt_mismatch/,
  )
  for (const after of [false, true])
    await assert.rejects(restart({ ...readOnly, read: cut('read', after).read }), /transfer_cut/)
  await assert.rejects(
    restart({ ...readOnly, download: cut('download', true).download }),
    /transfer_cut/,
  )
  assert.deepEqual(await intent(), { ...original, committing: true })
  assert.ok(!(await exists(receipt)))
  assert.ok(!(await exists(pinFile)))
  assert.equal((await status(root, storage)).receipt.id, first.id)

  crashSync(cliEnv, id, receipt)
  const saved = await readFile(receipt)
  await assert.rejects(prune(root, 1), /pending_transfer/)
  assert.ok(!(await exists(pinFile)))
  assert.equal((await status(root, storage)).receipt.id, first.id)
  crashSync(cliEnv, id, pinFile)
  const pin = await readFile(pinFile, 'utf8')
  assert.deepEqual(JSON.parse(pin), { id, pin: expected, created: failed.local, storage })
  assert.equal((await status(root, storage)).receipt.id, first.id)
  crashSync(cliEnv, id, join(root, 'continuity.json'))
  const updated = await status(root, storage)
  assert.equal(updated.receipt.id, id)
  assert.equal(updated.receipt.pin, expected)
  assert.equal(updated.failed, false)
  assert.equal(updated.stage, 'complete')
  assert.equal((await commands('sync', '--id', id)).pin, expected)
  assert.ok(!(await exists(join(pins, '.' + id + '.pin.tmp'))))
  assert.deepEqual(await readFile(receipt), saved)
  assert.equal(await readFile(pinFile, 'utf8'), pin)
  assert.deepEqual(await readFile(marker), published)
  assert.deepEqual((await readdir(destination)).sort(), files)
  assert.ok(!(await exists(pending)))
  assert.equal((await history(root, storage)).length, 2)
  assert.equal((await retire(root, remote, storage)).protected, first.id)
  await scratch(root, async (blank) => {
    const copy = await retrieve(blank, remote, id, expected, cliEnv.NDV_IDENTITY_FILE, storage)
    const recovered = await recover(
      config,
      blank,
      id,
      target(async () => {}),
    )
    assert.equal(recovered.revision, copy.revision)
    assert.equal(recovered.objects, copy.objects)
  })
}

if (env.NDV_LAB === 'offline-fixtures' && process.argv[2] === '--stop-after') await crashWorker()
else if (env.NDV_LAB === 'offline-fixtures')
  test('v2 transfer faults, bare recovery, rotation, retention and CLI', (t) =>
    lab(({ root, config, target }) =>
      fixture(async (ctx) => {
        await migrate(ctx, 'apply', await review(ctx))
        const storage = await ctx.store.identity()
        const sourceConfig = source(ctx)
        const remote = await transport(env.NDV_REMOTE_CONFIG, 'mock:faults')
        const old = age(root),
          next = age(root)
        const pins = join(env.NDV_LOSS, 'fault-pins')
        await mkdir(pins, { mode: 0o700 })
        const opts = { root, remote, storage, config: sourceConfig, recipient: old.recipient, pins }
        const cliEnv = {
          ...env,
          NDV_STORAGE_UUID: storage,
          NDV_BACKUP_ROOT: root,
          NDV_RECIPIENT: old.recipient,
          NDV_PIN_ROOT: pins,
          NDV_IDENTITY_FILE: old.identity,
          NDV_DRILL_ROOT: join(env.NDV_LOSS, 'drill'),
          NDV_REMOTE: 'mock:faults',
          NDV_DRILL_CLUSTER: 'dedicated',
        }
        delete cliEnv.NODE_TEST_CONTEXT
        const commands = async (action, ...args) => {
          const result = execFileSync(
            process.execPath,
            ['--import', 'tsx', 'scripts/continuity/cli.mjs', action, '--json', ...args],
            {
              env: cliEnv,
              encoding: 'utf8',
            },
          )
          return JSON.parse(result).result
        }
        await mkdir(join(env.NDV_LOSS, 'drill'), { mode: 0o700 })
        await exclusive(root, () => assert.rejects(cycle(opts), /vault_busy/))
        await assert.rejects(
          capture(sourceConfig, root, {
            snapshot: async () => {
              throw Error('interrupted')
            },
          }),
          /interrupted/,
        )
        assert.equal((await readdir(root)).filter((k) => k.startsWith('v2-')).length, 0)
        const queued = await cycle({ ...opts, localOnly: true })
        assert.equal(queued.receipt, undefined)
        assert.equal((await commands('weekly')).id, queued.id)
        const first = await cycle(opts)
        assert.equal((await commands('remote-verify')).pin, first.receipt.pin)
        await commands('weekly')
        await commands('remote-drill', '--id', first.id, '--pin', first.receipt.pin)
        assert.ok((await commands('status')).drill)
        const restore = async (entry, key = old.identity) =>
          scratch(root, async (blank) => {
            await retrieve(blank, remote, entry.id, entry.receipt.pin, key, storage)
            return verify(blank, entry.id, tables)
          })
        await assert.rejects(restore(first, next.identity), /decryption/)
        await assert.rejects(
          recover(config, root, first.id, { ...target(async () => {}), free: async () => 0 }),
          /space/,
        )
        const record = (await history(root, storage))[0]
        const data = join(env.NDV_LOSS, 'objects', 'faults', record.index.blobs[0].sha256 + '.age')
        const original = await readFile(data)
        await writeFile(data, Buffer.alloc(original.length))
        await assert.rejects(restore(first), /remote_checksum/)
        await assert.rejects(commands('sync', '--id', first.id))
        assert.equal((await status(root, storage)).verificationFailed, true)
        await assert.rejects(commands('remote-verify'))
        assert.equal((await status(root, storage)).verificationFailed, true)
        await rename(data, data + '.lost')
        await assert.rejects(restore(first))
        await writeFile(data, original)
        assert.equal((await commands('remote-verify')).id, first.id)
        assert.equal((await status(root, storage)).verificationFailed, false)
        await scratch(root, (dir) =>
          assert.rejects(
            retrieve(dir, remote, first.id, '0'.repeat(64), old.identity, storage),
            /receipt_mismatch/,
          ),
        )
        await assert.rejects(history(root, randomUUID()), /mixed_storage/)
        await t.test(
          'resume lost WebDAV commit and survive SIGKILL after receipt, pin and state',
          () => interruptedSync(opts, first, next, cliEnv, commands, config, target),
        )
        await t.test(
          'sync without an id completes a manual transfer interrupted at pin',
          async () => {
            const previous = await status(root, storage)
            const { m } = await capture(sourceConfig, root)
            // A newer snapshot makes m eligible for --keep 1. Simulate a
            // lost connection even before seal() can create .pending-*.
            await capture(sourceConfig, root)
            const plan = await prune(root, 1)
            assert.ok(plan.candidates.includes(m.id))
            const offline = {
              ...remote,
              markers: async () => {
                throw Error('offline')
              },
            }
            await assert.rejects(
              synchronize(root, await status(root, storage), offline, m.id, old.recipient, pins),
              /offline/,
            )
            assert.equal((await status(root, storage)).manual, m.id)
            assert.ok(!(await exists(join(root, '.pending-' + m.id))))
            await assert.rejects(prune(root, 1, plan.token), /pending_transfer/)
            await assert.rejects(retire(root, remote, storage), /pending_transfer/)
            await verify(root, m.id, tables)
            const pinFile = join(pins, m.id + '.pin')
            crashSync(cliEnv, m.id, pinFile)
            const interrupted = await status(root, storage)
            assert.equal(interrupted.manual, m.id)
            await assert.rejects(prune(root, 1, plan.token), /pending_transfer/)
            assert.equal(interrupted.receipt.id, previous.receipt.id)
            const expected = JSON.parse(await readFile(pinFile, 'utf8'))
            assert.equal(expected.id, m.id)
            const result = await commands('sync')
            assert.equal(result.id, m.id)
            assert.equal(result.pin, expected.pin)
            const state = await status(root, storage)
            assert.equal(state.id, m.id)
            assert.equal(state.manual, undefined)
            assert.equal(state.receipt.id, m.id)
            assert.equal(state.receipt.pin, expected.pin)
            assert.equal(state.external, m.created)
            assert.ok((await prune(root, 1)).candidates.includes(m.id))
            assert.equal(state.stage, 'complete')
            assert.equal(state.failed, false)
            assert.ok(!(await exists(join(pins, '.' + m.id + '.pin.tmp'))))
          },
        )
        const interrupted = {
          ...remote,
          commit: async () => {
            throw Error('cut')
          },
        }
        await assert.rejects(cycle({ ...opts, remote: interrupted, cleanup: true }), /cut/)
        const failed = await status(root, storage)
        assert.equal(failed.failed, true)
        assert.notEqual(failed.receipt.id, failed.id)
        assert.equal((await remote.markers()).length, 3)
        const retry = await sync(root, remote, failed.id, old.recipient, storage)
        assert.ok(retry.sent < retry.total)
        const second = await cycle({ ...opts, recipient: next.recipient })
        assert.equal(second.receipt.sent, second.receipt.total)
        assert.equal((await restore(first)).id, first.id)
        assert.equal((await restore(second, next.identity)).id, second.id)
        const last = await cycle({ ...opts, recipient: next.recipient, cleanup: true })
        assert.ok(last.receipt.sent < last.receipt.total)
        assert.ok(await exists(join(root, first.id)))
        assert.equal((await rotate(root, storage, false)).confirmedCopy, first.id)
        await assert.rejects(rotate(root, randomUUID(), true), /mixed_storage/)
        const dry = await retire(root, remote, storage)
        assert.equal(dry.protected, first.id)
        assert.ok(dry.ids.length > 0)
        assert.ok(!dry.ids.includes(last.id))
        await assert.rejects(retire(root, remote, storage, 'incorrect'), /confirmation/)
        await assert.rejects(
          retire(
            root,
            {
              ...remote,
              remove: async () => {
                throw Error('retention_error')
              },
            },
            storage,
            dry.token,
          ),
          /retention_error/,
        )
        assert.equal((await restore(first)).id, first.id)
        assert.equal((await retire(root, remote, storage, dry.token)).removed, dry.ids.length)
        assert.equal((await restore(first)).id, first.id)
        assert.equal((await restore(last, next.identity)).id, last.id)
        const remaining = await history(root, storage)
        await scratch(root, (dir) => validateRemote(remote, dir, remaining[0]))
        const m = await verify(root, last.id, tables)
        const sha = m.objects[0].sha256
        const media = join(ctx.media, 'objects', sha.slice(0, 2), sha.slice(2, 4), sha + '.webp')
        await rename(media, media + '.unavailable')
        await assert.rejects(cycle({ ...opts, recipient: next.recipient }))
        assert.equal((await status(root, storage)).receipt.id, last.id)
        const down = await collect({
          url: 'http://127.0.0.1:4499',
          ready: 'http://127.0.0.1:1',
          config: { ...sourceConfig, database: { ...sourceConfig.database, port: 1 } },
          storage,
          paths: { diskVault: root },
        })
        assert.equal(down.postgres, null)
        assert.equal(evaluate(down).PostgreSQL.level, 'Critical')
        await write(join(root, 'unexpected.receipt'), '{}')
        await assert.rejects(retire(root, remote, storage))
      }),
    ))
