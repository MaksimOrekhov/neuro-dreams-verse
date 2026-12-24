import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, cp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { review, activate, unpublish } from '../scripts/release.mjs'
import { validateSelection } from '../scripts/selection.mjs'

// Two tiny NS-007 style PNG scenes with private PNG text chunks.
const archive = Buffer.from(
  'UEsDBBQAAAAAAMxMmF0vt5CHyQAAAMkAAAAMAAAAc2NlbmUtMDEucG5niVBORw0KGgoAAAANSUhEUgAAABsAAAA2CAIAAAC5hHXqAAAAF3RFWHR3b3JrZmxvdwBQUklWQVRFX1NPVVJDRRHArC4AAAATdEVYdHNlZWQAUFJJVkFURV9TT1VSQ0XbpjNQAAAAFXRFWHRwcm9tcHQAUFJJVkFURV9TT1VSQ0XFxI38AAAALUlEQVR4nO3MMQEAAAgDILV/Zy2xwwMC0Fthkw6NRqPRaDQajUaj0Wg0Gt+MB/I1AWu2NKkqAAAAAElFTkSuQmCCUEsDBBQAAAAAAMxMmF2w4Gf1ygAAAMoAAAAMAAAAc2NlbmUtMDIucG5niVBORw0KGgoAAAANSUhEUgAAABsAAAA2CAIAAAC5hHXqAAAAF3RFWHR3b3JrZmxvdwBQUklWQVRFX1NPVVJDRRHArC4AAAATdEVYdHNlZWQAUFJJVkFURV9TT1VSQ0XbpjNQAAAAFXRFWHRwcm9tcHQAUFJJVkFURV9TT1VSQ0XFxI38AAAALklEQVR4nO3MMQEAAAgDoGn/zlrCwwMCUMnkVN92RqPRaDQajUaj0Wg0Go2PxgXwNwFrflD9QwAAAABJRU5ErkJgglBLAQIUAxQAAAAAAMxMmF0vt5CHyQAAAMkAAAAMAAAAAAAAAAAAAACAAQAAAABzY2VuZS0wMS5wbmdQSwECFAMUAAAAAADMTJhdsOBn9coAAADKAAAADAAAAAAAAAAAAAAAgAHzAAAAc2NlbmUtMDIucG5nUEsFBgAAAAACAAIAdAAAAOcBAAAAAA==',
  'base64',
)
const first = {
  scene: 2,
  id: 101,
  slug: 'gold-finch',
  title: 'Gold Finch',
  alt: 'Bird in a tree',
  portrait: '50% 30%',
  landscape: '50% 50%',
  tags: ['bird'],
  palette: ['Gold'],
  hair: 'Auburn',
  light: 'Bright',
}
function plan() {
  return {
    slug: 'test-birds',
    number: 25,
    title: 'Test Birds',
    description: 'In the garden.',
    theme: 'Nature',
    publishedAt: '2026-12-24',
    swatches: ['#ffaaff'],
    cover: 101,
    works: [{ ...first }, { ...first, id: 102, scene: 1, slug: 'jay', title: 'Jay' }],
  }
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ndv-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'app')
  const index = join(root, 'src/content/published.json')
  const media = join(root, 'public/releases/test-birds')
  const input = join(dir, 'selection.json'),
    zip = join(dir, 'selected.zip')
  await mkdir(join(root, 'src/content'), { recursive: true })
  await cp('public', join(root, 'public'), {
    recursive: true,
    filter: (path) => !path.endsWith('releases'),
  })
  await writeFile(index, '[]')
  await writeFile(input, JSON.stringify(plan()))
  await writeFile(zip, archive)
  return { dir, root, index, media, input, zip }
}
test('reject private keys, paths, credentials and Best without an explicit selection', () => {
  for (const patch of [
    { best: true },
    { prompt: 'x' },
    { seed: 0 },
    { rewards: [] },
    { title: 'api-key' },
    { description: 'C:/Users/me' },
    { title: 'workflow' },
    { title: 'Private reward' },
    { title: 'Bearer abc' },
    { title: 'ghp_foo' },
    { tags: ['token'] },
  ]) {
    const p = plan()
    Object.assign(p.works[0], patch)
    assert.throws(() => validateSelection(p))
  }
  assert.throws(() => validateSelection({ ...plan(), works: [] }))
})
test('ZIP selection preserves order and removes source metadata. Approval binds the selection and media', async (t) => {
  const { dir, root, index, media, zip, input } = await fixture(t)
  const r = await review(dir, zip, root)
  assert.deepEqual(r.entry.release.members, [101, 102])
  const proof = await readFile(r.report, 'utf8')
  for (const tall of [19.5, 20, 16, 18]) assert.ok(proof.includes('9:' + tall))
  assert.doesNotMatch(proof, /PRIVATE_SOURCE|scene-0|workflow|seed|prompt/i)
  await assert.rejects(activate(root, r, 'Best'), /confirm/)
  assert.equal(existsSync(media), false)
  const token = 'APPROVE-' + r.token
  const p = plan()
  p.works.pop()
  await writeFile(input, JSON.stringify(p))
  const other = await review(dir, zip, root)
  assert.equal(other.entry.works.length, 1)
  await assert.rejects(activate(root, other, token), /confirm/)
  await activate(root, r, token)
  const published = await readFile(index, 'utf8')
  assert.doesNotMatch(published, /scene|PRIVATE_SOURCE|workflow|prompt|seed/i)
  assert.equal((await readdir(media)).length, 6)
  for (const name of await readdir(media)) {
    const bytes = await readFile(join(media, name))
    const info = await sharp(bytes).metadata()
    assert.equal(info.format, 'webp')
    assert.ok(!info.exif && !info.xmp && !info.icc && !info.iptc)
    assert.ok(!bytes.includes('PRIVATE_SOURCE'))
  }
  assert.equal(await activate(root, r, token), 'Already active')
  assert.equal(await readFile(index, 'utf8'), published)
  await assert.rejects(unpublish(root, 'test-birds', 'no'))
  await unpublish(root, 'test-birds', 'REMOVE-test-birds')
  assert.equal(existsSync(media), false)
  assert.deepEqual(JSON.parse(await readFile(index, 'utf8')), [])
})
test('interruption, altered staging and failed index replacement leave the live catalog intact', async (t) => {
  const { dir, root, index, media, zip } = await fixture(t)
  const r = await review(dir, zip, root),
    token = 'APPROVE-' + r.token
  await writeFile(index + '.local', 'interruption')
  await assert.rejects(activate(root, r, token), /EEXIST/)
  assert.equal(existsSync(media), false)
  await rm(index + '.local')
  const item = r.entry.works[1]
  await writeFile(join(r.stage, item.variants.download.url), 'truncated')
  await assert.rejects(activate(root, r, token))
  assert.equal(existsSync(media), false)
  await writeFile(zip, archive.subarray(0, 100))
  await assert.rejects(review(dir, zip, root))
  assert.equal(await readFile(index, 'utf8'), '[]')
})
test('unlisted private files block publication and failed removal restores public assets', async (t) => {
  const { dir, root, index, media, zip } = await fixture(t)
  const r = await review(dir, zip, root),
    token = 'APPROVE-' + r.token
  const privateFile = join(root, 'public/releases/private.json')
  await mkdir(join(root, 'public/releases'))
  await writeFile(privateFile, '{}')
  await assert.rejects(activate(root, r, token), /Unlisted/)
  assert.equal(existsSync(media), false)
  await rm(privateFile)
  await activate(root, r, token)
  await writeFile(index + '.local', 'interruption')
  await assert.rejects(unpublish(root, 'test-birds', 'REMOVE-test-birds'), /EEXIST/)
  assert.equal((await readdir(media)).length, 6)
  assert.equal(JSON.parse(await readFile(index, 'utf8')).length, 1)
})
