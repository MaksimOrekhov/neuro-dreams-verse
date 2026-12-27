import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readFile, writeFile, readdir, rename, mkdir } from 'node:fs/promises'
import { fixture, review } from '../migration/fixture.mjs'
import { migrate } from '../migration/engine.mjs'
import { lab, source } from '../backup/lab.mjs'
import { capture, tables } from '../backup/snapshot.mjs'
import { recover } from '../backup/restore.mjs'
import { verify, exclusive, exists, write } from '../backup/vault.mjs'
import { transport, scratch, retrieve, history, validateRemote, sync } from './store.mjs'
import { collect } from './probe.mjs'
import { evaluate } from './incidents.mjs'
import { cycle, status, rotate } from './cycle.mjs'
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
if (env.NDV_LAB === 'offline-fixtures')
  test('v2 transfer faults, bare recovery, rotation, retention and CLI', () =>
    lab(({ root, config, target }) =>
      fixture(async (ctx) => {
        await migrate(ctx, 'apply', await review(ctx))
        const storage = await ctx.store.identity()
        const sourceConfig = source(ctx)
        const remote = await transport(env.NDV_REMOTE_CONFIG, 'mock:faults')
        const old = age(root),
          next = age(root)
        const opts = { root, remote, storage, config: sourceConfig, recipient: old.recipient }
        const commands = async (action, ...args) => {
          const result = execFileSync(
            process.execPath,
            ['--import', 'tsx', 'scripts/continuity/cli.mjs', action, '--json', ...args],
            {
              env: {
                ...env,
                NDV_STORAGE_UUID: storage,
                NDV_BACKUP_ROOT: root,
                NDV_IDENTITY_FILE: old.identity,
                NDV_DRILL_ROOT: join(env.NDV_LOSS, 'drill'),
                NDV_REMOTE: 'mock:faults',
                NDV_DRILL_CLUSTER: 'dedicated',
              },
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
        const interrupted = {
          ...remote,
          commit: async () => {
            throw Error('cut')
          },
        }
        await assert.rejects(cycle({ ...opts, remote: interrupted, cleanup: true }), /cut/)
        const failed = await status(root, storage)
        assert.equal(failed.failed, true)
        assert.equal(failed.receipt.id, first.id)
        assert.deepEqual(await remote.markers(), [first.id + '.json'])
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
