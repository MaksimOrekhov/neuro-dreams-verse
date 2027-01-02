import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { cases, request, zip } from './studio/fixtures.mjs'
import { handle } from '../scripts/studio.mjs'
import { review } from '../scripts/release.mjs'
import { assign } from '../scripts/identity.mjs'
import { gate } from '../scripts/release-gate.mjs'
import { validateEditorial } from '../src/content/editorial.ts'
import { serve } from '../scripts/studio-preview.mjs'
import winter from '../src/content/published.json' with { type: 'json' }
const before = winter.slice(0, 1)
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'Галерея тест '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'checkout', 'app'),
    folder = join(dir, 'Studio № 1')
  await mkdir(folder)
  await mkdir(join(root, 'src/content'), { recursive: true })
  const index = join(root, 'src/content/published.json')
  await writeFile(index, JSON.stringify(before))
  await cp('public', join(root, 'public'), {
    recursive: true,
    filter: (path) => !path.endsWith('releases'),
  })
  const options = { root, head: () => 'a'.repeat(40), previous: () => [] }
  const run = (q) => handle(q, folder, options)
  const source = join(folder, 'selected.zip')
  await writeFile(source, await zip())
  return { dir, root, folder, index, options, run, source }
}
test('paired v1 cases on an isolated Unicode workspace', async (t) => {
  const { dir, index, options } = await setup(t)
  for (const c of cases) {
    const folder = join(dir, c.reuse ?? c.name)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'selected.zip'), await zip(c.file ? 1 : 10, c.file))
    const out = await handle(request(c), folder, options)
    if (c.error) assert.equal(out.error?.code, c.error, c.name)
    else {
      assert.equal(out.ok, true, JSON.stringify(out.error))
      for (const [key, value] of Object.entries(c.expected))
        assert.deepEqual(out.data.entry.release[key], value)
      assert.equal(out.data.frames[0].crops.length, 4)
      assert.ok(out.data.frames[0].crops[0].undersized)
      assert.equal(JSON.stringify(out).includes(dir), false)
    }
    assert.equal(
      (await readdir(folder)).some((f) => f.startsWith('private-')),
      false,
    )
  }
  assert.deepEqual(JSON.parse(await readFile(index)), before)
})
test('manual parity, approval, contention, exact retry, delta and duplicate image', async (t) => {
  const { root, folder, source, run, index, options } = await setup(t)
  const q = request(cases[0])
  const { data } = await run({ ...q, operation: 'review', preview: false })
  const { plan } = await assign(folder, q.draft, before, [])
  await writeFile(join(folder, 'selection.json'), JSON.stringify(plan))
  const manual = await review(folder, source, root)
  assert.deepEqual(manual.entry, data.entry)
  assert.deepEqual(
    manual.hashes,
    data.assets.map((a) => a.sha256),
  )
  const commit = {
    ...q,
    operation: 'activate',
    base: data.base,
    approval: 'APPROVE-' + data.reviewId,
  }
  assert.equal((await run({ ...commit, base: 'outdated' })).error.code, 'STALE_BASE')
  assert.equal(
    (await run({ ...commit, draft: { ...q.draft, title: 'Blue Sky' } })).error.code,
    'STALE_REVIEW',
  )
  const results = await Promise.all([run(commit), run(commit)])
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results.map((r) => r.error)))
  assert.equal(results.find((r) => !r.ok).error.code, 'BUSY')
  assert.equal((await run(commit)).data.state, 'Already active')
  const after = JSON.parse(await readFile(index))
  const paths = [
    'app/src/content/published.json',
    ...data.assets.map((a) => 'app/public/' + a.url.slice(2)),
  ]
  const check = (files, expected = data) =>
    gate(before, after, files, join(root, 'public'), [], expected)
  assert.equal((await check(paths)).release, 'garden-birds')
  await assert.rejects(check(paths.slice(1)), /delta/)
  await assert.rejects(check([...paths, 'app/scripts/prepare.mjs']), /delta/)
  await assert.rejects(check(paths, { ...data, assets: [] }), /mismatch/)
  const other = join(folder, 'other')
  await mkdir(other)
  await writeFile(join(other, 'selected.zip'), await zip())
  q.draft.title = 'Birds Again'
  q.draft.works[0].title = 'Another Finch'
  assert.equal((await handle(q, other, options)).error.code, 'DUPLICATE_IMAGE')
})
test('reject nested private fields at build boundary, stale and retired assignments', async (t) => {
  for (const target of [
    (e) => e,
    (e) => e.release,
    (e) => e.works[0],
    (e) => e.works[0].variants.thumb,
  ]) {
    const copy = structuredClone(before)
    target(copy[0]).workflow = 'hidden'
    assert.throws(() => validateEditorial(copy))
  }
  const { run, options } = await setup(t)
  const q = request(cases[0])
  const { data } = await run(q)
  options.previous = () => [data.entry]
  assert.equal((await run(q)).error.code, 'IDENTITY_CONFLICT')
})
test('preview serves only capability-scoped files and releases memory', async () => {
  const files = new Map([['index.html', 'review']])
  const { info, close } = await serve(files, 'garden')
  try {
    assert.equal((await fetch(new URL('/', info.url))).status, 404)
    assert.equal((await fetch(info.url + 'selected.zip')).status, 404)
    assert.equal(await (await fetch(info.url)).text(), 'review')
  } finally {
    close()
  }
  assert.equal(files.size, 0)
})

import { deployment, verifyLive } from '../scripts/readback.mjs'
import { receipt } from '../scripts/receipt.ts'
test('read-back retries stale markers and distinguishes corrupt bytes, timeout and supersession', async () => {
  const expected = { revision: 'abc', releases: [receipt(before[0], 'public')] }
  const site = 'https://invalid.example/'
  let calls = 0
  const read = async (url) => {
    if (url.pathname === '/revision.json')
      return Response.json(++calls > 1 ? expected : { revision: 'old' })
    if (url.pathname === '/' || url.pathname.endsWith('/index.html'))
      return new Response(
        '<meta content="abc"><div id="app" data-path="' + url.pathname.slice(1, -10) + '">',
      )
    return new Response(await readFile(join('public', url.pathname)))
  }
  assert.equal(await verifyLive(expected, site, read, 2, 1), 'verified')
  assert.equal(
    await verifyLive(expected, site, async () => Response.json({ revision: 'old' }), 1),
    'timeout',
  )
  assert.equal(
    await verifyLive(
      expected,
      site,
      async (url) => (url.pathname.endsWith('.webp') ? new Response('bad') : read(url)),
      1,
    ),
    'unreachable',
  )
  assert.equal(await deployment(expected, site, () => 'new'), 'superseded')
  let current = 'abc'
  assert.equal(
    await deployment(
      expected,
      site,
      () => current,
      async () => {
        current = 'new'
        return 'verified'
      },
    ),
    'superseded',
  )
  for (const suffix of ['/index.html', '-preview.webp', '-thumb.webp']) {
    const stale = (url) => (url.pathname.endsWith(suffix) ? new Response('stale') : read(url))
    assert.equal(await verifyLive(expected, site, stale, 1), 'unreachable')
  }
})

test('optional themes survive review and invalidate approval when changed', async (t) => {
  const { run, folder, index } = await setup(t)
  const { data: capabilities } = await run({ version: 1, operation: 'capabilities' })
  assert.equal(capabilities.themes.length, 12)
  assert.deepEqual(Object.keys(capabilities.themeDescriptions), capabilities.themes)
  assert.equal(capabilities.collectionThemes.primaryFirst, true)
  const q = request(cases[0])
  q.draft.theme = 'Fashion'
  q.draft.themes = ['Fashion', 'Urban']
  const { data } = await run({ ...q, operation: 'review', preview: false })
  assert.deepEqual(data.entry.release.themes, q.draft.themes)
  assert.match(await readFile(join(folder, data.report), 'utf8'), /Fashion · Urban/)
  assert.ok(data.entry.works.every((w) => w.theme === 'Fashion' && !('themes' in w)))
  const commit = {
    ...q,
    operation: 'activate',
    base: data.base,
    approval: 'APPROVE-' + data.reviewId,
  }
  const change = await run({ ...commit, draft: { ...q.draft, themes: ['Fashion', 'Royalty'] } })
  assert.equal(change.error.code, 'STALE_REVIEW')
  assert.deepEqual(JSON.parse(await readFile(index)), before)
  assert.equal((await run(commit)).ok, true)
  assert.deepEqual(JSON.parse(await readFile(index)).at(-1).release.themes, q.draft.themes)
})

test('Mobile scenery survives preparation and review without character attributes', async (t) => {
  const { run } = await setup(t)
  assert.equal(
    (await run({ version: 1, operation: 'capabilities' })).data.mobileScenery.capability,
    'mobile.scenery.v1',
  )
  for (const scenes of [[1], [1, 2, 3, 4]]) {
    const q = request({ scenes })
    for (const w of q.draft.works) {
      delete w.hair
      w.content = 'scenery'
    }
    const result = await run({ ...q, operation: 'review', preview: false })
    assert.equal(result.ok, true, JSON.stringify(result.error))
    const { works, release } = result.data.entry
    assert.equal(works.length, scenes.length)
    assert.equal(release.cover, works[0].id)
    assert.deepEqual(
      works.map((w) => [w.title, w.alt]),
      q.draft.works.map((w) => [w.title, w.alt]),
    )
    assert(works.every((w) => w.content === 'scenery' && !('hair' in w)))
    const first = q.draft.works[0]
    for (const invalid of [
      { content: 'unknown' },
      { content: 'scenery', hair: 'Black' },
      { content: 'scenery', characterId: 'alice' },
      {},
    ]) {
      delete first.content
      q.draft.works[0] = { ...first, ...invalid }
      assert.equal((await run(q)).ok, false)
    }
  }
})
