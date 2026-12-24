import { open } from 'node:fs/promises'
import { contract, info } from './storage-contract.mjs'
import { LocalStorage } from '../src/media/local.ts'
import { mkdtemp, rm, mkdir, symlink, readdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import assert from 'node:assert/strict'

async function local(fn) {
  const path = await mkdtemp(resolve('node_modules/local-'))
  try {
    return await fn(new LocalStorage(path), path)
  } finally {
    await rm(path, { recursive: true, force: true, maxRetries: 4 })
  }
}
contract('local', local)
const bytes = Buffer.alloc(500000, 3)
const file = info(bytes)
const stream = () => Readable.from([bytes])
test('junction or symlink cannot redirect a shard or staging', () =>
  local(async (store, path) => {
    const outside = join(path, 'private')
    await mkdir(outside)
    for (const dir of ['objects', 'staging'])
      await symlink(outside, join(path, dir), process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(store.read(file))
    await assert.rejects(store.stage(file, stream()))
    assert.deepEqual(await readdir(outside), [])
  }))
test('staged mutation fails finalization and a post-verification edit stops the stream', () =>
  local(async (store, path) => {
    const staged = await store.stage(file, stream())
    const [name] = await readdir(join(path, 'staging'))
    await writeFile(join(path, 'staging', name), Buffer.alloc(bytes.length))
    await assert.rejects(staged.commit())
    assert.equal(await store.stat(file.sha256), undefined)
    await (await store.stage(file, stream())).commit()
    const input = await store.read(file)
    const key = file.sha256
    const target = join(path, 'objects', key.slice(0, 2), key.slice(2, 4), key + '.webp')
    const corrupt = Buffer.alloc(bytes.length)
    await writeFile(target, corrupt)
    await assert.rejects(buffer(input))
    await assert.rejects((await store.stage(file, stream())).commit())
    assert.deepEqual(await readFile(target), corrupt)
  }))
for (const code of ['ENOSPC', 'EACCES'])
  test(code + ' aborts partial write and permits retry', (t) =>
    local(async (store, path) => {
      const probe = await open(join(path, 'probe'), 'wx')
      const proto = Object.getPrototypeOf(probe)
      await probe.close()
      const original = proto.writeFile
      const mock = t.mock.method(proto, 'writeFile', async function (data) {
        await original.call(this, data.subarray(0, 100))
        throw Object.assign(Error(), { code })
      })
      try {
        await assert.rejects(store.stage(file, stream()), { code })
      } finally {
        mock.mock.restore()
      }
      assert.deepEqual(await Array.fromAsync(store.inventory()), [])
      await (await store.stage(file, stream())).commit()
      await store.verify(file)
    }),
  )
