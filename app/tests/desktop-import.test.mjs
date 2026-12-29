import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  importDesktopEdition,
  readDesktopStage,
  withdrawDesktopWork,
} from '../scripts/desktop-import.mjs'
import edition from '../fixtures/desktop/edition.json' with { type: 'json' }

async function setup(t) {
  const temp = await mkdtemp(join(tmpdir(), 'ndv-desktop-import-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const stage = join(temp, 'stage')
  const source = join(temp, 'incoming')
  await cp(fileURLToPath(new URL('../fixtures/desktop/', import.meta.url)), source, {
    recursive: true,
  })
  const path = join(source, 'edition.json')
  return {
    stage,
    source,
    async send(candidate = edition) {
      await writeFile(path, JSON.stringify(candidate))
      return importDesktopEdition(stage, path)
    },
  }
}

test('replay repairs verified content without bumping the revision', async (t) => {
  const { stage, send, source } = await setup(t)
  const first = await send()
  assert.equal(first.revision, '1')
  const { snapshot, readFile: read } = await readDesktopStage(stage)
  assert.deepEqual(snapshot, first)
  const [char, scenery] = snapshot.editions[0].works
  assert.ok(char.downloads.uhd)
  assert.equal(scenery.downloads.uhd, undefined)
  const file = char.downloads.qhd
  assert.equal(file.path, 'media/' + file.sha256 + '.png')
  assert.deepEqual(
    await read(file),
    await readFile(join(source, edition.works[0].downloads.qhd.path)),
  )
  await assert.rejects(read({ ...file, path: '../.desktop.json' }), /Not active/)
  await unlink(join(stage, file.path))
  await assert.rejects(readDesktopStage(stage), /ENOENT/)
  assert.deepEqual(await send(), first)
  const corrupted = Buffer.alloc(file.bytes)
  await writeFile(join(stage, file.path), corrupted)
  await assert.rejects(read(file), /SHA-256/)
  assert.deepEqual(await send(), first)
  assert.deepEqual((await readDesktopStage(stage)).snapshot, first)
})

test('bad optional media and invalid input leave last good snapshot available', async (t) => {
  const { source, stage, send } = await setup(t)
  const subset = structuredClone(edition)
  delete subset.works[0].downloads.uhd
  const first = await send(subset)
  const original = edition.works[0].downloads.uhd
  const uhd = join(source, original.path)
  await writeFile(uhd, Buffer.alloc(original.bytes))
  await assert.rejects(send(), /SHA-256/)
  await unlink(uhd)
  await assert.rejects(send(), /ENOENT/)
  await assert.rejects(send({ ...subset, version: 2 }), /version/)
  const unsafe = structuredClone(subset)
  unsafe.works[0].title = 'Private workflow'
  await assert.rejects(send(unsafe), /Unsafe public text/)
  assert.deepEqual((await readDesktopStage(stage)).snapshot, first)
  subset.works[0].title = 'A new title'
  assert.equal((await send(subset)).revision, '2')
  await writeFile(join(stage, '.desktop.lock'), 'another process')
  await assert.rejects(send(subset), /EEXIST/)
  assert.equal((await readDesktopStage(stage)).snapshot.revision, '2')
})

test('withdrawal elects a new cover, retains identities and supports empty Desktop', async (t) => {
  const { stage, send } = await setup(t)
  const first = await send()
  const [a, b] = edition.works
  const second = await withdrawDesktopWork(stage, a.id)
  assert.deepEqual(await withdrawDesktopWork(stage, a.id), second)
  assert.equal(second.revision, '2')
  assert.equal(second.editions[0].release.cover, b.id)
  assert.deepEqual(second.editions[0].release.members, [b.id])
  const active = await readDesktopStage(stage)
  await assert.rejects(active.readFile(first.editions[0].works[0].thumb), /Not active/)
  assert.deepEqual(await withdrawDesktopWork(stage, b.id), {
    schemaVersion: 1,
    revision: '3',
    editions: [],
  })
  const reuse = structuredClone(edition)
  reuse.works[0].slug = 'stolen'
  await assert.rejects(send(reuse), /Reserved/)
  assert.equal((await send()).revision, '4')
  assert.equal((await readDesktopStage(stage)).snapshot.editions.length, 1)
  await writeFile(join(stage, '.desktop.json'), '{}')
  await assert.rejects(readDesktopStage(stage), /checksum/)
  await assert.rejects(send(), /checksum/)
})

test('two releases can share assets but not identities, including after withdrawal', async (t) => {
  const { send } = await setup(t)
  await send()
  const next = structuredClone(edition)
  next.release.id = next.release.slug = 'second-release'
  await assert.rejects(send(next), /work id/)
  for (const w of next.works) {
    w.id += 100
    w.slug += '-second'
  }
  next.release.members = next.works.map((w) => w.id)
  next.release.cover = next.works[0].id
  const second = await send(next)
  assert.equal(second.editions.length, 2)
  assert.deepEqual(second.editions[0].works[0].thumb, second.editions[1].works[0].thumb)
  assert.deepEqual(await send(next), second)
})

test('first import cannot expose partial state; retry works but loss of ledger fails closed', async (t) => {
  const { stage, send, source } = await setup(t)
  const file = join(source, edition.works[1].downloads.fullHd.path)
  const bytes = await readFile(file)
  await unlink(file)
  await assert.rejects(send(), /ENOENT/)
  await assert.rejects(readDesktopStage(stage), /revision/)
  await writeFile(file, bytes)
  assert.equal((await send()).revision, '1')
  await unlink(join(stage, '.desktop.json'))
  await assert.rejects(send(), /existing ledger/)
})
