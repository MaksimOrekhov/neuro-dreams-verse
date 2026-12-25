import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { live } from '../../app/src/content/live.ts'
import { roles } from '../../app/src/content/schema.ts'
import { candidate, reviewId } from '../scripts/publication/candidate.mjs'
import { state } from '../scripts/publication/service.mjs'
const release = structuredClone(live.releases.find((r) => r.id === 'winter-watch'))
const work = structuredClone(live.works.find((w) => w.id === 10001))
const assets = roles.map((role, i) => {
  const v = work.variants[role]
  v.url = './releases/' + release.slug + '/' + work.slug + '-v1-' + role + '.webp'
  return { url: v.url, bytes: v.bytes, sha256: String(i).repeat(64) }
})
const sample = {
  version: 1,
  operationId: randomUUID(),
  base: '9007199254740993',
  sourceDigest: 'f'.repeat(64),
  entry: { release, works: [work] },
  assets,
}
test('approval binds the complete canonical envelope and ordered asset hashes', () => {
  const c = candidate(sample)
  const id = reviewId(c)
  assert.equal(id, reviewId(Object.fromEntries(Object.entries(c).reverse())))
  for (const change of [
    (c) => (c.base = '9007199254740994'),
    (c) => (c.sourceDigest = 'd'.repeat(64)),
    (c) => (c.operationId = randomUUID()),
    (c) => c.entry.release.members.reverse() && c.entry.release.members.push(22),
    (c) => (c.entry.release.cover = 7),
    (c) => (c.entry.release.title = 'Birds'),
    (c) => (c.entry.release.description = 'Different'),
    (c) => (c.entry.works[0].portrait = '0% 40%'),
    (c) => (c.entry.works[0].landscape = '0% 20%'),
    (c) => (c.entry.works[0].id = 2),
    (c) => c.assets.reverse(),
    (c) => (c.assets[0].sha256 = 'a'.repeat(64)),
  ]) {
    const changed = structuredClone(c)
    change(changed)
    assert.notEqual(reviewId(changed), id)
  }
})
test('Studio public fields reject unsafe text, identities, paths, metadata and aliases', () => {
  for (const change of [
    (c) => (c.version = 2),
    (c) => (c.entry.works[0].seed = 42),
    (c) => (c.entry.works[0].portrait = '101% 0%'),
    (c) => (c.entry.release.id = 'All'),
    (c) => (c.entry.release.id = 'X'.repeat(2601)),
    (c) => (c.entry.works[0].id = Number.MAX_SAFE_INTEGER + 1),
    (c) => (c.entry.works[0].tags = ['LoRA']),
    (c) => (c.entry.release.description = 'Private prompt'),
    (c) => (c.entry.works[0].variants.thumb.url = '../x.webp'),
    (c) => c.assets.pop(),
    (c) => c.assets.reverse(),
    (c) => (c.assets[1].sha256 = c.assets[0].sha256),
    (c) => c.assets[0].bytes++,
    (c) => (c.entry.release.members = []),
  ]) {
    const changed = structuredClone(sample)
    change(changed)
    assert.throws(() => candidate(changed))
  }
  for (const id of ['all', 'ALL', 'Z'.repeat(2600)])
    assert.equal(
      candidate({ ...sample, entry: { ...sample.entry, release: { ...release, id } } }).entry
        .release.id,
      id,
    )
})
test('publication state prioritizes terminal receipts and refuses expired or stale reviews', () => {
  const row = { revision: sample.base, digest: sample.sourceDigest, candidate: sample, staged: [] }
  assert.equal(state(row), 'Prepared')
  row.staged.push(assets[0].sha256)
  assert.equal(state(row), 'Uploading')
  row.staged = assets.map((f) => f.sha256)
  assert.equal(state(row), 'Staged')
  for (const [field, value, expected] of [
    ['inspected', 'yes', 'Ready'],
    ['approval', 'yes', 'Approved'],
    ['revision', '1', 'Stale'],
    ['expired', true, 'Expired'],
    ['cancelled', true, 'Cancelled'],
    ['result', {}, 'Published'],
    ['withdrawal', {}, 'Withdrawn'],
  ]) {
    row[field] = value
    assert.equal(state(row), expected)
  }
})
