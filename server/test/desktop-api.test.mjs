import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyDesktop } from '../src/catalog/desktop.ts'

function fixture() {
  const assets = {}
  function file(width, n) {
    const sha256 = String(n).repeat(64),
      path = 'media/' + sha256 + '.png'
    assets[path] = width
    return {
      path,
      width,
      height: (width / 16) * 9,
      bytes: width,
      sha256,
      format: 'png',
      ...(n === 1 ? { method: 'original' } : { sourceSha256: '1'.repeat(64), method: 'lanczos3' }),
    }
  }
  const work = {
    orientation: 'desktop',
    id: 9001,
    slug: 'a',
    title: 'A',
    alt: 'A',
    content: 'scenery',
    thumb: file(320, 2),
    preview: file(960, 3),
    downloads: { qhd: file(2560, 1), fullHd: file(1920, 4) },
  }
  const edition = {
    version: 1,
    orientation: 'desktop',
    release: { id: 'r', slug: 'r', title: 'R', cover: 9001, members: [9001] },
    works: [work],
  }
  return {
    snapshot: { schemaVersion: 1, revision: '2', editions: [edition] },
    revision: '2',
    assets,
  }
}

test('Desktop response verifies public-only fields, revision, references and all active assets', () => {
  const row = fixture()
  assert.deepEqual(verifyDesktop(row), row.snapshot)
  assert.deepEqual(
    verifyDesktop({ ...row, assets: {}, snapshot: { ...row.snapshot, editions: [] } }).editions,
    [],
  )
  for (const change of [
    (r) => {
      r.revision = '3'
    },
    (r) => {
      r.snapshot.editions[0].release.members[0] = 42
    },
    (r) => {
      r.snapshot.editions.push(r.snapshot.editions[0])
    },
    (r) => {
      r.assets = {}
    },
    (r) => {
      r.assets[Object.keys(r.assets)[0]] = -1
    },
    (r) => {
      r.assets.hidden = 123
    },
    (r, w) => {
      w.downloads.qhd.path = 'private/original.png'
    },
    (r, w) => {
      w.downloads.fullHd.sourceSha256 = '3'.repeat(64)
    },
    (r, w) => {
      w.thumb.width = 42
    },
    (r, w) => {
      w.focus = { x: 1.5, y: 1 }
    },
    (r, w) => {
      w.originalPath = 'staging'
    },
  ]) {
    const candidate = fixture()
    change(candidate, candidate.snapshot.editions[0].works[0])
    assert.throws(() => verifyDesktop(candidate))
  }
})

test('Premium QHD is explicit in v2, private evidence and downgrades are rejected', () => {
  const row = fixture()
  const edition = row.snapshot.editions[0]
  const work = edition.works[0]
  work.downloads.qhd.method = 'diffusion-premium'
  assert.throws(() => verifyDesktop(row))
  edition.publication = 'desktop.premiumQhd.publish.v1'
  assert.throws(() => verifyDesktop(row))
  edition.version = 2
  delete edition.publication
  assert.throws(() => verifyDesktop(row))
  edition.publication = 'desktop.premiumQhd.publish.v1'
  assert.deepEqual(verifyDesktop(row), row.snapshot)
  work.proof = {}
  assert.throws(() => verifyDesktop(row))
  delete work.proof
  work.downloads.qhd.method = 'original'
  assert.throws(() => verifyDesktop(row))
})

test('Desktop metadata keeps only known topics and plain descriptions', () => {
  const row = fixture()
  const release = row.snapshot.editions[0].release
  release.description = 'A lake in the mountains.'
  release.themes = ['Nature', 'Fantasy']
  assert.deepEqual(verifyDesktop(row), row.snapshot)
  for (const patch of [
    { themes: ['Nature', 'Nature'] },
    { themes: ['Other'] },
    { description: '<script>' },
    { visionNote: 'private' },
  ]) {
    const invalid = structuredClone(row)
    Object.assign(invalid.snapshot.editions[0].release, patch)
    assert.throws(() => verifyDesktop(invalid))
  }
})
