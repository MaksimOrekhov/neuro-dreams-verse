import { baseline, baselineRoot } from '../catalog-v1.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, copyFile, mkdir, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { hash, inspect, publicRoot } from '../../scripts/catalog/source.mts'
import { live } from '../../../app/src/content/live.ts'
import { buildCatalog } from '../../../app/src/catalog.ts'
import { results, defaults } from '../../../app/src/filters.ts'

test('pinned V1 baseline and deterministic key order, significant array order', async () => {
  assert.equal(baseline.works.length, 9)
  assert.equal(baseline.releases.length, 5)
  assert.equal(baseline.releases.at(-1).number, 5)
  assert.equal(baseline.works.at(-1).id, 10001)
  assert.equal((await inspect(baseline, baselineRoot)).media.size, 27)
  assert.equal(hash({ a: 0, b: 1 }), hash({ b: 1, a: 0 }))
  assert.notEqual(hash(baseline), hash({ ...baseline, works: [...baseline.works].reverse() }))
})

test('public whitelist, valid membership and cover are mandatory before image I/O', async () => {
  for (const corrupt of [
    (d) => (d.works[0].prompt = 'not public'),
    (d) => (d.works[0].alt = 'C:/private/secret'),
    (d) => (d.works[0].variants.thumb.url = '../private.webp'),
    (d) => (d.releases[0].cover = 99999),
    (d) => (d.works[0].theme = 'Nature'),
    (d) => (d.releases[1].number = d.releases[0].number),
    (d) => (d.works[0].variants.download.width = 999999),
    (d) => (d.works[1].id = 0),
    (d) => (d.works[1].slug = d.works[0].slug),
  ]) {
    const data = structuredClone(live)
    corrupt(data)
    await assert.rejects(inspect(data), /Invalid public manifest/)
  }
})

test('missing, corrupt and wrong-size WebP stop verification', async (t) => {
  const root = await mkdtemp('node_modules/media-check-')
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(inspect(live, root), /Media verification/)
  for (const w of live.works)
    for (const f of Object.values(w.variants)) {
      await mkdir(dirname(join(root, f.url)), { recursive: true })
      await copyFile(join(publicRoot, f.url), join(root, f.url))
    }
  const wrong = structuredClone(live)
  wrong.works[0].variants.thumb.width++
  await assert.rejects(inspect(wrong, root), /Media verification/)
  const path = join(root, live.works[0].variants.thumb.url)
  const bytes = await readFile(path)
  bytes[8] = 0
  await writeFile(path, bytes)
  await assert.rejects(inspect(live, root), /Media verification/)
})

test('Home ties differ from the Newest filter and stable edition order', () => {
  const data = structuredClone(live)
  for (const item of [...data.works, ...data.releases]) item.publishedAt = '2026-01-01'
  const { latest, artworks, releases } = buildCatalog(data)
  assert.deepEqual(
    latest.slice(0, 4).map((w) => w.id),
    [0, 1, 2, 3],
  )
  assert.equal(results(artworks, 'All', defaults())[0].id, Math.max(...data.works.map((w) => w.id)))
  assert.deepEqual(
    releases.map((r) => r.number),
    data.releases.map((r) => r.number).sort((a, b) => a - b),
  )
})
