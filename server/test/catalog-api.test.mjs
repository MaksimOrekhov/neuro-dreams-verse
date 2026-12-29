import test from 'node:test'
import assert from 'node:assert/strict'
import { responses, slug } from '../src/catalog/contract.ts'
import { matches } from '../src/catalog/catalog.module.ts'
import { etag } from '../src/catalog/service.ts'
import { mediaUrl } from '../src/media/url.ts'

test('weak validators, opaque commas and wildcard are handled without substring matches', () => {
  const tag = etag('catalog', '{}')
  assert.equal(tag, etag('catalog', '{}'))
  assert.notEqual(tag, etag('work', '{}'))
  for (const header of [tag, 'W/' + tag, '*', '"a,b", W/' + tag + ', "other"'])
    assert.ok(matches(header, tag))
  for (const header of [undefined, 'xxx' + tag, 'W/' + tag + 'x', '"x"'])
    assert.ok(!matches(header, tag))
})
test('DTOs reject unsafe identifiers, impossible dates, unsupported versions and unknown fields', () => {
  const v = {
    url: mediaUrl(0, 'thumb', 1, 'a'.repeat(64)),
    version: 1,
    width: 1,
    height: 1,
    format: 'webp',
    bytes: 10,
  }
  const work = {
    id: 0,
    slug: 'a',
    title: 'A',
    theme: 'Nature',
    tags: ['a'],
    alt: 'A',
    publishedAt: '2024-02-29',
    light: 'Dark',
    hair: 'Black',
    palette: ['Gold'],
    tint: '#123456',
    portrait: '0% 50%',
    landscape: '0% 0%',
    variants: {
      thumb: v,
      preview: { ...v, url: v.url.replace('thumb', 'preview') },
      download: { ...v, url: v.url.replace('thumb', 'download') },
    },
  }
  const input = { schemaVersion: 1, revision: '9223372036854775807', work }
  assert.deepEqual(responses.work.parse(input), input)
  for (const change of [
    { id: 2 ** 53 },
    { id: -1 },
    { publishedAt: '2023-02-29' },
    { publishedAt: '0000-01-01' },
    { seed: 1 },
    { characterId: null },
    { variants: { ...work.variants, thumb: { ...v, url: './private.webp' } } },
  ])
    assert.equal(
      responses.work.safeParse({ ...input, work: { ...work, ...change } }).success,
      false,
    )
  for (const change of [
    { revision: 1 },
    { revision: 'abc' },
    { revision: '9223372036854775808' },
    { schemaVersion: 2 },
    { internal: true },
  ])
    assert.equal(responses.work.safeParse({ ...input, ...change }).success, false)
  for (const name of ['', 'A', 'a_b', 'a--b', '../x'])
    assert.equal(slug.safeParse(name).success, false)
})

test('release DTO agrees with the Mobile vocabulary and preserves order', async () => {
  const { themes } = await import('../../app/src/content/schema.ts')
  const release = {
    id: 'r',
    slug: 'r',
    title: 'Release',
    number: 1,
    description: 'Test',
    publishedAt: '2026-01-01',
    swatches: ['#aaaabb'],
    cover: 1,
    members: [1],
  }
  const parse = (theme, values) =>
    responses.release.safeParse({
      schemaVersion: 1,
      revision: '1',
      release: { ...release, theme, ...(values && { themes: values }) },
    })
  for (const theme of themes) {
    const values = [theme, ...themes.filter((x) => x !== theme)]
    assert.deepEqual(parse(theme, values).data.release.themes, values)
  }
  assert.ok(parse('Myth').success)
  for (const values of [
    [],
    ['Fashion', 'Fantasy'],
    ['Fantasy', 'Fantasy'],
    ['Fantasy', 'Unknown'],
    ['Fantasy', 'Myth'],
  ])
    assert.equal(parse('Fantasy', values).success, false)
})
