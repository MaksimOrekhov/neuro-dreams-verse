// Isolated release-gate trials. No checkout, dist, network, Studio queue or Pages access.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { manifest } from '../src/content/manifest.ts'
import { publicCatalog } from '../src/content/publicCatalog.ts'
import { roles, validateManifest } from '../src/content/schema.ts'
import { request } from '../tests/studio/fixtures.mjs'
import { assign } from './identity.mjs'
import { prepare } from './prepare.mjs'
import { gate } from './release-gate.mjs'
import { project } from './selection.mjs'

const app = fileURLToPath(new URL('../', import.meta.url))
const parent = await realpath(tmpdir())
const output = join(app, '..', '.local', 'ndv46a')
const index = 'app/src/content/published.json'
const retired = {
  release: { id: 'retired', slug: 'retired', number: 5 },
  works: [{ id: 10001, slug: 'retired-finch' }],
}
const trials = [1, 2, 3]
const rows = []
const cases = []

async function isolated(run) {
  const root = await mkdtemp(join(parent, 'ndv-046a-'))
  try {
    // The real gate includes the eight fixed regression samples in its checks.
    for (const work of manifest.works) {
      for (const { url } of Object.values(work.variants)) {
        const path = join(root, url)
        assert.ok(!relative(root, path).startsWith('..'))
        await mkdir(dirname(path), { recursive: true })
        await copyFile(join(app, 'public', url), path)
      }
    }
    await run(root)
  } finally {
    assert.equal(dirname(root), parent)
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}

// Use the same ID assignment, image preparation and projection as a reviewed release.
// The 100x100 dimension grid gives 10,000 distinct tiny downloadable WebPs.
async function append(root, before, n) {
  const serial = before.length + 1
  const { draft } = request({ scenes: Array.from({ length: n }, (_, i) => i + 1) })
  draft.title = 'Garden ' + serial
  for (const w of draft.works) w.title = 'Finch ' + serial + ' ' + w.scene
  const { plan } = await assign(root, draft, before, [retired])
  const variants = new Map()
  await mkdir(join(root, 'releases', plan.slug), { recursive: true })
  for (let i = 0; i < n; i += 4) {
    await Promise.all(
      plan.works.slice(i, i + 4).map(async (w) => {
        const k = w.id - 10002
        assert.ok(k >= 0 && k < 10000)
        const png = await sharp({
          create: {
            width: 24 + (k % 100),
            height: 48 + Math.floor(k / 100),
            channels: 3,
            background: { r: k % 211, g: 100, b: k % 191 },
          },
        })
          .png()
          .toBuffer()
        const generated = await prepare(png, w.slug, 1)
        const group = {}
        for (const role of roles) {
          const { variant, bytes } = generated[role]
          const url = './releases/' + plan.slug + '/' + w.slug + '-v1-' + role + '.webp'
          await writeFile(join(root, url), bytes, { flag: 'wx' })
          group[role] = { ...variant, url }
        }
        variants.set(w.scene, group)
      }),
    )
  }
  return project(plan, variants)
}

const paths = (entry) => [
  index,
  ...entry.works.flatMap((w) => roles.map((role) => 'app/public/' + w.variants[role].url.slice(2))),
]

async function measure(root, before, entry) {
  // Distinct snapshots exercise deep comparison of the entire old catalogue.
  const after = structuredClone([...before, entry])
  const delta = paths(entry)
  const history = [retired, ...before]
  const start = performance.now()
  const result = await gate(before, after, delta, root, history)
  const elapsed = performance.now() - start
  assert.equal(result.release, entry.release.id)
  assert.equal(result.assets.length, entry.works.length * roles.length)
  assert.deepEqual(result.paths, delta.sort())
  const catalog = publicCatalog(after)
  validateManifest(catalog)
  assert.equal(catalog.releases.length, after.length)
  assert.equal(catalog.works.at(-1).id, 10001 + catalog.works.length)
  assert.equal(catalog.home.collections[0], entry.release.id)
  return { elapsed, count: catalog.works.length }
}

async function sequence(steps, size, trial) {
  await isolated(async (root) => {
    const entries = []
    let ms = 0
    let worst = 0
    for (let i = 0; i < steps; i++) {
      const entry = await append(root, entries, size)
      const { elapsed, count } = await measure(root, entries, entry)
      assert.equal(count, (i + 1) * size)
      entries.push(entry)
      ms += elapsed
      worst = Math.max(worst, elapsed)
    }
    rows.push([steps === 1 ? 'release' : 'sequence', trial, steps, size, steps * size, ms, worst])
  })
}

async function scale(root) {
  const entries = []
  let count = 0
  for (const target of [100, 1000, 10000]) {
    while (count < target - 4) {
      const n = Math.min(32, target - 4 - count)
      entries.push(await append(root, entries, n))
      count += n
    }
    const entry = await append(root, entries, 4)
    for (const trial of trials) {
      const result = await measure(root, entries, entry)
      assert.equal(result.count, target)
      rows.push(['scale', trial, 1, 4, target, result.elapsed, result.elapsed])
    }
    entries.push(entry)
    count += 4
    console.log('Validated', count, 'works and', count * 3, 'WebP files')
  }
}

async function negatives(root) {
  const before = [await append(root, [], 1)]
  const entry = await append(root, before, 4)
  await measure(root, before, entry)
  const reject = async (name, reason, patch) => {
    const after = structuredClone([...before, entry])
    const history = [structuredClone(retired)]
    const delta = paths(entry)
    await patch?.(after[1], history[0], delta, after[0])
    await assert.rejects(gate(before, after, delta, root, history), reason, name)
    cases.push([name, 'rejected'])
  }
  await reject('duplicate-id', /work IDs/, ({ works, release }) => {
    works[1].id = release.members[1] = works[0].id
  })
  await reject('duplicate-slug', /work slugs/, ({ works }) => {
    works[1].slug = works[0].slug
    works[1].variants = works[0].variants
  })
  await reject('retired-work-id', /Retired identity/, ({ works }, prior) => {
    prior.works[0].id = works[0].id
  })
  await reject('retired-work-slug', /Retired identity/, ({ works }, prior) => {
    prior.works[0].slug = works[0].slug
  })
  for (const key of ['id', 'number']) {
    await reject('retired-release-' + key, /Retired identity/, ({ release }, prior) => {
      prior.release[key] = release[key]
    })
  }
  await reject('edited-prefix', /appended release/, (_entry, _prior, _delta, first) => {
    first.release.title += ' Updated'
  })
  await reject('unsafe-metadata', /Unsafe public text/, ({ works }) => {
    works[0].alt = 'https://example.invalid'
  })
  await reject('wrong-preview-width', /Invalid WebP metadata/, ({ works }) => {
    works[0].variants.preview.width++
  })
  await reject('missing-path', /Unexpected release delta/, (_entry, _prior, delta) => delta.pop())
  for (const [label, item] of [
    ['mixed-code', 'app/src/main.ts'],
    ['workflow', '.github/workflows/quality.yml'],
    ['old-image', paths(before[0])[1]],
  ]) {
    await reject(label, /Unexpected release delta/, (_entry, _prior, delta) => {
      delta.push(item)
    })
  }
  const thumb = join(root, entry.works[0].variants.thumb.url)
  const data = await readFile(thumb)
  const extra = join(dirname(thumb), 'orphan.webp')
  await writeFile(extra, data, { flag: 'wx' })
  await reject('unlisted-file', /Unlisted release file/)
  await rm(extra)
  await rm(thumb)
  await reject('missing-thumb', /ENOENT/)
  await writeFile(thumb, Buffer.alloc(data.length))
  await reject('corrupt-thumb', /Invalid WebP metadata/)
  // Keep the RIFF size, chunk type and dimensions valid, then corrupt the VP8 frame.
  await writeFile(thumb, Buffer.from(data).fill(255, 20, 23))
  await reject('corrupt-vp8', /webp|corrupt|image|header|format|decode|invalid/i)
  await writeFile(thumb, data)
  const [a, b] = entry.works.map((work) => work.variants.download)
  const original = await readFile(join(root, b.url))
  await copyFile(join(root, a.url), join(root, b.url))
  await reject('duplicate-master', /Duplicate image/, ({ works }) => {
    works[1].variants.download = { ...a, url: b.url }
  })
  await writeFile(join(root, b.url), original)
  await measure(root, before, entry)
}

await isolated(negatives)
if (!process.argv.includes('--smoke')) {
  for (const trial of trials) {
    for (const size of [1, 4, 10, 32]) await sequence(1, size, trial)
    for (const steps of [2, 10]) await sequence(steps, 4, trial)
  }
  await isolated(scale)
  assert.equal(rows.length, 27)
  await mkdir(output, { recursive: true })
  const csv = (name, head, body) =>
    writeFile(join(output, name), [head, ...body.map((row) => row.join(','))].join('\n') + '\n')
  await csv('lab-cases.csv', 'scenario,outcome', cases)
  await csv(
    'lab.csv',
    'scenario,trial,gates,works_per_append,final_works,total_gate_ms,max_gate_ms',
    rows.map((row) => [...row.slice(0, 5), ...row.slice(5).map((n) => n.toFixed(3))]),
  )
}
console.log('Release gate checks passed.', cases.length, 'negative cases,', rows.length, 'trials.')
