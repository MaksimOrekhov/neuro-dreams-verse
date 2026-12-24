import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { createHash } from 'node:crypto'

export function info(bytes) {
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }
}
export function contract(name, setup) {
  const run = (label, fn) => test(name + ' ' + label, () => setup(fn))
  const bytes = Buffer.alloc(500000, 17)
  const file = info(bytes)
  run('persistent identity and concurrent initialization', async (store) => {
    await assert.rejects(store.identity(), /initialization_required/)
    const ids = await Promise.all(Array.from({ length: 6 }, () => store.initialize()))
    assert.equal(new Set(ids).size, 1)
    assert.equal(await store.identity(), ids[0])
    assert.equal(await store.initialize(), ids[0])
  })
  run('staging, cancellation, publication and duplicate writes', async (store) => {
    const stage = () => store.stage(file, Readable.from([bytes]))
    const cancelled = await stage()
    assert.equal(await store.stat(file.sha256), undefined)
    await cancelled.abort()
    await assert.rejects(cancelled.commit())
    const writers = await Promise.all([stage(), stage(), stage()])
    assert.equal((await Promise.all(writers.map((w) => w.commit()))).filter(Boolean).length, 1)
    assert.equal(await (await stage()).commit(), false)
    assert.equal((await store.stat(file.sha256)).bytes, bytes.length)
    await store.verify(file)
    assert.deepEqual(await buffer(await store.read(file)), bytes)
  })
  run('length, digest and interruption', async (store) => {
    for (const data of [
      bytes.subarray(1),
      Buffer.alloc(bytes.length),
      Buffer.alloc(bytes.length + 1),
    ]) {
      await assert.rejects(store.stage(file, Readable.from([data])))
    }
    async function* interrupted() {
      yield bytes.subarray(0, 500)
      throw Error('interrupted')
    }
    await assert.rejects(store.stage(file, Readable.from(interrupted())))
    await assert.rejects(store.read(file))
    assert.equal(await store.stat(file.sha256), undefined)
  })
  run('rejects invalid keys', async (store) => {
    for (const key of [
      '../foo',
      'C:\\file',
      '/abs',
      '\\\\host\\path',
      '%2e%2e',
      'staging',
      '.env',
      file.sha256 + '\n',
      file.sha256.toUpperCase(),
    ]) {
      await assert.rejects(store.stat(key))
    }
  })
}
