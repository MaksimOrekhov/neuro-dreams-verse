import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, cp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkDesktopEdition } from '../scripts/desktop-check.mjs'
import { live } from '../src/content/live.ts'
import {
  assertDesktopEdition,
  desktopComposition,
  studioComposition,
  validateDesktopCatalog,
} from '../src/desktopContract.ts'
import fixture from '../fixtures/desktop/edition.json' with { type: 'json' }

test('Bridge sample has real QHD originals and only the exported downloads', async () => {
  const edition = await checkDesktopEdition()
  const [character, scenery] = edition.works
  assert.equal(character.content, 'character')
  assert.equal(scenery.content, 'scenery')
  assert.equal(character.downloads.uhd.method, 'lanczos3')
  assert.equal(character.downloads.uhd.sourceSha256, character.downloads.qhd.sha256)
  assert.equal('uhd' in scenery.downloads, false)
  assert.equal(desktopComposition(character).layout, 'overlay')
  assert.equal(desktopComposition(scenery).layout, 'outside')
  for (const field of ['focus', 'palette', 'protectedAreas']) {
    const partial = structuredClone(edition)
    delete partial.works[0][field]
    assertDesktopEdition(partial)
    assert.equal(desktopComposition(partial.works[0]).layout, 'outside')
  }
})

test('Bridge accepts declared AI processing, never as the original or Full HD', () => {
  const edition = structuredClone(fixture)
  const { qhd, fullHd, uhd } = edition.works[0].downloads
  uhd.method = 'RealESRGAN_x4plus_anime_6B-x4-lanczos3'
  assertDesktopEdition(edition)
  for (const file of [qhd, fullHd]) {
    const method = file.method
    file.method = uhd.method
    assert.throws(() => assertDesktopEdition(edition))
    file.method = method
  }
})

test('reject incompatible editions, mixed orientation, invalid export and composition', () => {
  for (const [field, mutate] of Object.entries({
    version: (e) => (e.version = 2),
    orientation: (e) => (e.orientation = 'mobile'),
    mixed: (e) => (e.works[1].orientation = 'mobile'),
    content: (e) => (e.works[1].content = 'other'),
    duplicate: (e) => (e.works[1].slug = e.works[0].slug),
    cover: (e) => (e.release.cover = -1),
    order: (e) => e.release.members.reverse(),
    qhd: (e) => (e.works[0].downloads.qhd.width = 1920),
    fullHd: (e) => delete e.works[0].downloads.fullHd,
    uhd: (e) => (e.works[0].downloads.uhd.height = 1440),
    method: (e) => (e.works[0].downloads.uhd.method = 'original'),
    provenance: (e) => (e.works[0].downloads.fullHd.sourceSha256 = e.works[1].downloads.qhd.sha256),
    preview: (e) => (e.works[0].preview.width = 320),
    bytes: (e) => (e.works[1].thumb.bytes = 0),
    path: (e) => (e.works[1].thumb.path = '../other.webp'),
    hash: (e) => (e.works[1].preview.sha256 = 'not-a-hash'),
    focus: (e) => (e.works[0].focus.x = 1.1),
    palette: (e) => (e.works[0].palette = ['red']),
    bounds: (e) => (e.works[0].protectedAreas[0].width = 0.9),
  })) {
    const edition = structuredClone(fixture)
    mutate(edition)
    assert.throws(() => assertDesktopEdition(edition), field)
  }
})

test('reject IDs and slugs shared with any Mobile work or release, even retired ones', () => {
  validateDesktopCatalog(live, [])
  validateDesktopCatalog(live, [fixture])
  assert.throws(() => validateDesktopCatalog(live, [fixture, fixture]))
  for (const collection of ['works', 'releases']) {
    const candidate = collection === 'works' ? fixture.works[0] : fixture.release
    for (const field of ['id', 'slug']) {
      const mobile = structuredClone(live)
      mobile[collection][0][field] = candidate[field]
      assert.throws(() => validateDesktopCatalog(mobile, [fixture]), collection + ' ' + field)
    }
  }
})

test('Bridge CLI checks file contents, not just manifest shape', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ndv-desktop-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await cp(fileURLToPath(new URL('../fixtures/desktop/', import.meta.url)), root, {
    recursive: true,
  })
  const path = join(root, 'edition.json')
  const entry = structuredClone(fixture)
  const thumb = entry.works[0].thumb
  async function verify(error) {
    await writeFile(path, JSON.stringify(entry))
    await assert.rejects(checkDesktopEdition(path), error)
  }
  thumb.bytes++
  await verify(/byte count/)
  thumb.bytes--
  thumb.width = 160
  thumb.height = 90
  await verify(/pixel limit|metadata/)
  thumb.width = 320
  thumb.height = 180
  await writeFile(join(root, thumb.path), Buffer.alloc(thumb.bytes))
  await verify(/SHA-256/)
})

test('Studio focus, swatches and regions transfer without requiring hand annotation', () => {
  const meta = {
    subject: [0.75, 0.25],
    dominant: ['#172745'],
    accents: ['#172745', '#EBBC66'],
    regions: [{ left: 0.5, top: 0, right: 1, bottom: 0.5 }],
  }
  const mapped = studioComposition(meta)
  assert.deepEqual(mapped, {
    focus: { x: 0.75, y: 0.25 },
    palette: ['#172745', '#EBBC66'],
    protectedAreas: [{ x: 0.5, y: 0, width: 0.5, height: 0.5 }],
  })
  assert.equal(desktopComposition(mapped).layout, 'overlay')
  for (const uncertainty of [
    { uncertain: true },
    { cropRisk: true },
    { regions: undefined },
    { regions: [] },
    { subject: undefined },
    { dominant: [], accents: [] },
  ]) {
    assert.equal(
      desktopComposition(studioComposition({ ...meta, ...uncertainty })).layout,
      'outside',
    )
  }
  assert.throws(() => studioComposition({ ...meta, subject: [1.5, 0] }))
  assert.throws(() =>
    studioComposition({ ...meta, regions: [{ left: 0.5, top: 0, right: 0.3, bottom: 1 }] }),
  )
})

test('the optional 4K file can be absent from an entire edition', () => {
  const edition = structuredClone(fixture)
  delete edition.works[0].downloads.uhd
  assertDesktopEdition(edition)
  assert.ok(edition.works.every((w) => !('uhd' in w.downloads)))
})

test('Desktop metadata is optional, bounded and uses canonical topics only', () => {
  const entry = structuredClone(fixture)
  for (const patch of [
    { themes: [] },
    { themes: ['Nature', 'Nature'] },
    { themes: ['Myth'] },
    { themes: ['Unknown'] },
    { description: '' },
    { description: 'a'.repeat(301) },
    { description: '<b>Lake</b>' },
    { visionNote: 'private' },
  ]) {
    assert.throws(() => assertDesktopEdition({ ...entry, release: { ...entry.release, ...patch } }))
  }
  Object.assign(entry.release, {
    themes: ['Nature', 'Fantasy'],
    description: 'A lake in the mountains.',
  })
  assertDesktopEdition(entry)
})
