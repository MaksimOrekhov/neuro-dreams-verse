import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import sample from '../fixtures/desktop/edition.json' with { type: 'json' }
import { handle } from '../scripts/studio.mjs'
import { git } from '../scripts/identity.mjs'
import {
  assets,
  cleanPng,
  digest,
  files,
  repository,
  serialize,
  sizes,
} from '../scripts/desktop-public.mjs'
import { gateDesktop, ledger } from '../scripts/studio-desktop.mjs'
import { verifyLive } from '../scripts/readback.mjs'

const q = { version: 1, orientation: 'desktop', desktopVersion: 1 }
const error = (code) => (e) => e.detail?.code === code

test('Desktop discovery is explicit and versioned, Mobile retains NS-007', async () => {
  const operation = 'capabilities'
  const mobile = await handle({ version: 1, operation })
  assert.equal(mobile.data.format, 'NS-007')
  assert.deepEqual(mobile.data.roles, ['thumb', 'preview', 'download'])
  assert.equal((await handle({ ...q, operation })).data.provenance, 'cleaned-qhd-v1')
  assert.equal(
    (await handle({ ...q, operation, desktopVersion: 2 })).error.code,
    'UNSUPPORTED_VERSION',
  )
  assert.equal(
    (await handle({ ...q, operation, orientation: 'mixed' })).error.code,
    'UNSUPPORTED_ORIENTATION',
  )
  assert.equal((await handle({ ...q, operation, draft: {} })).error.code, 'INVALID_REQUEST')
})

test('Public PNG rejects ancillary metadata, trailing payloads and corrupt checksums', async () => {
  const file = sample.works[0].downloads.qhd
  const input = await readFile(join('fixtures/desktop', file.path))
  const png = await sharp(input).png().toBuffer()
  const chunks = [png.subarray(0, 8)]
  for (let i = 8; i < png.length; i += 12 + png.readUInt32BE(i)) {
    if (['IHDR', 'IDAT', 'IEND'].includes(png.toString('latin1', i + 4, i + 8)))
      chunks.push(png.subarray(i, i + 12 + png.readUInt32BE(i)))
  }
  const clean = Buffer.concat(chunks)
  cleanPng(clean, file)
  const metadata = await sharp(input).withMetadata().png().toBuffer()
  const damaged = Buffer.from(clean)
  damaged[damaged.length - 1] ^= 1
  for (const bad of [
    metadata,
    damaged,
    clean.subarray(0, -1),
    Buffer.concat([clean, Buffer.from('seed')]),
  ])
    assert.throws(() => cleanPng(bad, file), error('UNSAFE_PNG'))
})

async function setup(t) {
  const temp = await mkdtemp(join(tmpdir(), 'ndv-057-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'checkout', 'app'),
    folder = join(temp, 'studio')
  await mkdir(join(root, 'src/content'), { recursive: true })
  await mkdir(folder)
  await writeFile(join(root, 'src/content/published.json'), '[]')
  git(root, 'init', '-q', '..')
  const commit = (message) => {
    git(root, 'add', '--', '.')
    git(
      root,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      message,
      '--allow-empty',
    )
    return git(root, 'rev-parse', 'HEAD')
  }
  commit('base')
  const input = structuredClone(sample)
  input.release.cover = input.works.at(-1).id
  for (const [i, w] of input.works.entries()) {
    const source = await readFile(join('fixtures/desktop', w.downloads.qhd.path))
    for (const [role, file] of Object.entries(assets(w))) {
      const width = sizes[role],
        height = (width * 9) / 16
      const bytes = await sharp(source).removeAlpha().resize(width, height).png().toBuffer()
      const chunks = [bytes.subarray(0, 8)]
      for (let j = 8; j < bytes.length; j += 12 + bytes.readUInt32BE(j))
        if (['IHDR', 'IDAT', 'IEND'].includes(bytes.toString('latin1', j + 4, j + 8)))
          chunks.push(bytes.subarray(j, j + 12 + bytes.readUInt32BE(j)))
      const png = Buffer.concat(chunks)
      Object.assign(file, {
        width,
        height,
        format: 'png',
        bytes: png.length,
        sha256: digest(png),
        path: i + '-' + role + '.png',
      })
      await writeFile(join(folder, file.path), png)
    }
    for (const [role, f] of Object.entries(assets(w)))
      if (role !== 'qhd') f.sourceSha256 = w.downloads.qhd.sha256
  }
  const save = (value = input) => writeFile(join(folder, 'edition.json'), JSON.stringify(value))
  await save()
  const run = (operation, extra = {}) => handle({ ...q, operation, ...extra }, folder, { root })
  return { run, input, save, root, folder, commit }
}

test('Studio checks the exact package at activation, resumes safely and preserves retired identities', async (t) => {
  const { run, input, save, root, folder, commit } = await setup(t)
  const prepared = await run('prepare')
  assert.equal(prepared.ok, true, JSON.stringify(prepared.error))
  const { entry, reviewId, base } = prepared.data
  assert.equal(entry.release.cover, entry.works.at(-1).id)
  assert.deepEqual(
    entry.works.map((w) => w.title),
    input.works.map((w) => w.title),
  )
  assert.notEqual(entry.release.id, input.release.id)
  assert.equal((await run('review', { preview: false })).data.reviewId, reviewId)
  const approve = { approval: 'APPROVE-' + reviewId, base }
  for (const [code, modify] of [
    ['INVALID_EDITION', (w) => (w.orientation = 'mobile')],
    ['INVALID_EDITION', (w) => (w.comment = 'hidden')],
    ['UNSAFE_METADATA', (w) => (w.title = 'A ComfyUI workflow')],
    ['INVALID_EDITION', (w) => (w.preview.sourceSha256 = '0'.repeat(64))],
    ['HASH_MISMATCH', (w) => (w.preview.sha256 = '0'.repeat(64))],
    ['MISSING_FILE', (w) => (w.preview.path = 'missing.png')],
    ['STALE_REVIEW', (w) => (w.title = 'New public title')],
  ]) {
    const copy = structuredClone(input)
    modify(copy.works[0])
    await save(copy)
    assert.equal((await run('activate', approve)).error.code, code)
  }
  await save()
  commit('main advanced')
  assert.equal((await run('activate', approve)).error.code, 'STALE_BASE')
  const valid = (await run('validate')).data
  assert.notEqual(valid.reviewId, reviewId)
  const fresh = { approval: 'APPROVE-' + valid.reviewId, base: valid.base }
  const dir = join(root, 'desktop')
  await mkdir(join(dir, 'media'), { recursive: true })
  const orphan = entry.works[0].thumb
  await writeFile(join(dir, orphan.path), await readFile(join(folder, input.works[0].thumb.path)))
  const result = await run('activate', fresh)
  assert.equal(result.data?.state, 'activated', JSON.stringify(result.error))
  assert.deepEqual(await run('activate', fresh), result)
  const { snapshot } = await repository(dir)
  assert.deepEqual(snapshot.editions, [entry])
  const tip = commit('activate')
  const paths = valid.paths.map((p) => 'app/' + p)
  await gateDesktop(root, valid.base, tip, paths)
  await assert.rejects(
    gateDesktop(root, valid.base, tip, [...paths, 'app/private']),
    error('INVALID_CATALOG'),
  )
  assert.equal((await run('status')).data.revision, '1')
  assert.equal((await run('prepare')).data.revision, '1')
  await writeFile(
    join(dir, 'catalog.json'),
    serialize({ schemaVersion: 1, revision: '2', editions: [] }),
  )
  for (const f of files(entry)) await rm(join(dir, f.path), { force: true })
  const withdrawn = commit('withdraw')
  await gateDesktop(root, tip, withdrawn, paths)
  assert.equal((await run('prepare')).error.code, 'IDENTITY_CONFLICT')
  const altered = structuredClone(entry)
  altered.release.title = 'Someone else'
  assert.throws(() => ledger(root, withdrawn).append(altered), error('IDENTITY_CONFLICT'))
})

test('readback requires the pinned Desktop snapshot and every actual object', async () => {
  const marker = { revision: 'abc', releases: [] }
  const f = { path: 'media/test.png', bytes: 3, sha256: digest('png') }
  const snapshot = {
    schemaVersion: 1,
    revision: '1',
    editions: [{ works: [{ thumb: f, preview: f, downloads: { qhd: f } }] }],
  }
  const verify = (media, body = snapshot) =>
    verifyLive(
      marker,
      'https://example.invalid/',
      async (url) => {
        if (url.pathname === '/') return new Response('<div id="app" content="abc">')
        if (url.pathname === '/revision.json') return Response.json(marker)
        return url.pathname === '/desktop/catalog.json' ? Response.json(body) : new Response(media)
      },
      1,
      0,
      snapshot,
    )
  assert.equal(await verify('png'), 'verified')
  assert.notEqual(await verify('bad'), 'verified')
  assert.equal(await verify('png', {}), 'mismatch')
})
