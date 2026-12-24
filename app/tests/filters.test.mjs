import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalog } from '../src/catalog.ts'
import { manifest } from '../src/content/manifest.ts'
const { artworks } = buildCatalog(manifest)
import { results, defaults, encodeCriteria, readCriteria } from '../src/filters.ts'
test('combine palette alternatives and intersect with other attributes', () => {
  const filters = { ...defaults(), palette: ['Violet', 'Red'], hair: 'Black' }
  assert.deepEqual(
    results(artworks, 'Gothic', filters).map((a) => a.id),
    [6, 1],
  )
  assert.equal(results(artworks, 'Nature', filters).length, 0)
  assert.deepEqual(
    results(artworks, 'All', { ...filters, light: 'Soft', hair: '' }).map((a) => a.id),
    [7, 0],
  )
})
test('round trip and ignore unknown filters', () => {
  const args = new URLSearchParams()
  const filters = { palette: ['Blue', 'Silver'], sort: 'Name Z–A', light: 'Bright', hair: 'Silver' }
  encodeCriteria(args, filters)
  assert.deepEqual(readCriteria(new URLSearchParams(args.toString())), filters)
  assert.deepEqual(readCriteria(new URLSearchParams('palette=bad&sort=x&hair=y')), defaults())
})
test('sort without mutating editorial order', () => {
  assert.equal(results(artworks, 'All', { ...defaults(), sort: 'Name A–Z' })[0].name, 'Astral Veil')
  assert.equal(
    results(artworks, 'All', { ...defaults(), sort: 'Name Z–A' })[0].name,
    'Verdant Crown',
  )
  assert.equal(results(artworks, 'All', defaults())[0].id, 7)
  assert.equal(artworks[0].id, 0)
})
