import { validatePublicDesktop } from '../scripts/desktop-import.mjs'
import { makeFixture, premiumFixture } from './desktop-fixture.mjs'
import vectors from '../fixtures/desktop/premium-vectors.json' with { type: 'json' }
import { decision, takeEvidence } from '../scripts/premium-qhd.mjs'
import { parseDesktop } from '../src/desktopCatalog.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import sample from '../fixtures/desktop/edition.json' with { type: 'json' }
import { handle } from '../scripts/studio.mjs'
import { git } from '../scripts/identity.mjs'
import { cleanPng, digest, files, repository, serialize } from '../scripts/desktop-public.mjs'
import { gateDesktop, ledger } from '../scripts/studio-desktop.mjs'
import { classify, verifyRelease } from '../scripts/fast-classify.mjs'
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
    (await handle({ ...q, operation, desktopVersion: 3 })).error.code,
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

const pushEvent = (before, sha) => ({
  name: 'push',
  sha,
  main: () => sha,
  event: { before, after: sha, ref: 'refs/heads/main' },
})

async function checkFastDesktop(root, base, head) {
  const tree = git(root, 'rev-parse', head + '^{tree}')
  const merge = git(
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit-tree',
    tree,
    '-p',
    base,
    '-p',
    head,
    '-m',
    'test merge',
  )
  const repo = { full_name: 'owner/site' }
  const pr = {
    base: { ref: 'main', sha: base, repo },
    head: { ref: 'release/test', sha: head, repo },
    merge_commit_sha: merge,
  }
  const context = {
    name: 'pull_request',
    sha: merge,
    main: () => base,
    event: { pull_request: pr, action: 'synchronize', after: head },
  }
  git(root, 'update-ref', 'HEAD', merge, head)
  try {
    for (const event of [context, pushEvent(base, merge)])
      assert.deepEqual(await verifyRelease(root, event), {
        mode: 'fast',
        reason: 'verified-release',
      })
    assert.equal((await classify(root, { ...context, main: () => head })).reason, 'stale-main')
    pr.head.repo = { full_name: 'fork/site' }
    assert.equal((await classify(root, context)).mode, 'full')
    pr.head.repo = repo
    pr.merge_commit_sha = base
    assert.equal((await classify(root, context)).mode, 'full')
  } finally {
    git(root, 'update-ref', 'HEAD', head, merge)
  }
}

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
  const input = await makeFixture(folder)
  const save = (value = input) => writeFile(join(folder, 'edition.json'), JSON.stringify(value))
  await save()
  const run = (operation, extra = {}) => handle({ ...q, operation, ...extra }, folder, { root })
  return { run, input, save, root, folder, commit }
}

test('Studio checks the exact package at activation, resumes safely and preserves retired identities', async (t) => {
  const { run, input, save, root, folder, commit } = await setup(t)
  const metadata = { description: 'A quiet lake.', themes: ['Nature', 'Fantasy'] }
  const initial = await run('prepare')
  Object.assign(input.release, metadata)
  await save()
  const prepared = await run('prepare')
  assert.notEqual(initial.data.reviewId, prepared.data.reviewId)
  assert.deepEqual(prepared.data.entry.release.themes, metadata.themes)
  assert.equal(prepared.data.entry.release.description, metadata.description)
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
  await checkFastDesktop(root, valid.base, tip)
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
  assert.equal((await verifyRelease(root, pushEvent(tip, withdrawn))).mode, 'full')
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

test('NS-102 decision vectors bind the approved source and profile', () => {
  for (const proof of vectors) {
    assert.equal(decision(proof), proof.ownerApproval)
    const work = {
      proof,
      downloads: { qhd: { method: 'diffusion-premium', sha256: proof.cleanedSha256 } },
    }
    assert.equal(takeEvidence({ works: [work] }).get(0), proof.pixelSha256)
    assert(!Object.hasOwn(work, 'proof'))
  }
})

test('NDV-061 negotiates an isolated mixed Premium dry run, never an activation', async (t) => {
  const { root, folder, input, save, run } = await setup(t)
  const v2 = { desktopVersion: 2 }
  const flag = 'NDV_DESKTOP_PREMIUM_DRY_RUN'
  const old = process.env[flag]
  t.after(() => {
    if (old === undefined) delete process.env[flag]
    else process.env[flag] = old
  })
  delete process.env[flag]
  assert.equal((await run('capabilities', v2)).error.code, 'UNSUPPORTED_VERSION')
  process.env[flag] = '1'
  const caps = (await run('capabilities', v2)).data
  assert.equal(caps.capability, 'desktop.premiumQhd.v1')
  assert.equal(caps.dryRun, true)
  assert(!caps.operations.includes('activate'))
  assert.equal((await run('prepare', v2)).error.code, 'UNSUPPORTED_VERSION')
  assert(caps.releaseMetadata.themes.includes('Nature'))
  input.release.description = 'Moonlight over the lake.'
  input.release.themes = ['Nature', 'Celestial']
  await premiumFixture(folder, input)
  await save()
  assert.equal((await run('prepare')).error.code, 'UNSUPPORTED_VERSION')
  const result = await run('prepare', v2)
  assert(result.ok, JSON.stringify(result.error))
  const { entry, reviewId, base, revision } = result.data
  assert.deepEqual(entry.release.themes, input.release.themes)
  assert.equal(entry.release.description, input.release.description)
  assert.equal(entry.version, 2)
  assert.equal(entry.works[0].downloads.qhd.method, 'diffusion-premium')
  assert.equal(entry.works[1].downloads.qhd.method, 'original')
  const publicJson = JSON.stringify({ schemaVersion: 1, revision, editions: [entry] })
  assert.deepEqual(parseDesktop(publicJson).editions, [entry])
  assert(!JSON.stringify(result).includes(input.works[0].proof.sourceSha256))
  assert(!publicJson.includes('proof'))
  assert.throws(() => validatePublicDesktop([entry]), /dry-run only/)
  await writeFile(join(folder, 'catalog.json'), serialize(JSON.parse(publicJson)))
  await assert.rejects(repository(folder), error('DRY_RUN_ONLY'))
  await rm(join(folder, 'catalog.json'))
  assert.equal((await run('review', { ...v2, preview: false })).data.reviewId, reviewId)
  assert.equal((await run('validate', v2)).data.reviewId, reviewId)
  assert.equal(
    (await run('activate', { ...v2, base, approval: 'APPROVE-' + reviewId })).error.code,
    'DRY_RUN_ONLY',
  )
  assert.equal(git(root, 'status', '--porcelain'), '')
  const proof = input.works[0].proof
  for (const patch of [
    { sourceKind: 'outpainted' },
    { sourceKind: 'retry' },
    { sourceWidth: 1792 },
    { scale: '3/1' },
    { cropped: true },
    { expanded: true },
    { pipeline: 'lanczos' },
    { profile: 'resize' },
    { sourceVerified: false },
    { refineVerified: false },
    { refineGraphSha256: proof.sourceGraphSha256 },
    { sourceSha256: 'broken' },
    { cleanedSha256: digest('wrong') },
    { prompt: 'hidden' },
  ]) {
    const copy = structuredClone(input)
    const p = Object.assign(copy.works[0].proof, patch)
    p.ownerApproval = decision(p)
    await save(copy)
    assert.equal(
      (await run('prepare', v2)).error.code,
      'INVALID_PREMIUM_PROOF',
      JSON.stringify(patch),
    )
  }
  for (const patch of [
    { ownerApproval: null },
    { profile: 'balanced' },
    { resultSha256: digest('replacement') },
  ]) {
    const copy = structuredClone(input)
    Object.assign(copy.works[0].proof, patch)
    await save(copy)
    assert.equal((await run('validate', v2)).error.code, 'INVALID_PREMIUM_PROOF')
  }
  const bad = structuredClone(input)
  bad.works[0].proof.pixelSha256 = digest('wrong pixels')
  bad.works[0].proof.ownerApproval = decision(bad.works[0].proof)
  await save(bad)
  assert.equal((await run('validate', v2)).error.code, 'PREMIUM_PIXEL_MISMATCH')
  for (const role of ['fullHd', 'preview', 'thumb']) {
    const copy = structuredClone(input)
    const w = copy.works[0]
    const derivative = w[role] ?? w.downloads[role]
    derivative.sourceSha256 = proof.sourceSha256
    await save(copy)
    assert.equal((await run('validate', v2)).error.code, 'INVALID_EDITION')
  }
  Object.assign(proof, {
    sourceKind: 'retry',
    retryOfSha256: digest('previous'),
    profile: 'balanced',
  })
  proof.ownerApproval = decision(proof)
  await save()
  const retry = await run('prepare', v2)
  assert(retry.ok)
  assert.notEqual(retry.data.reviewId, reviewId)
  delete process.env[flag]
  assert.equal((await run('validate', v2)).error.code, 'UNSUPPORTED_VERSION')
})

test('NDV-061B binds publication to a new approval, exact assets and HEAD', async (t) => {
  const { run, folder, input, save, root, commit } = await setup(t)
  const dry = 'NDV_DESKTOP_PREMIUM_DRY_RUN',
    live = 'NDV_DESKTOP_PREMIUM_PUBLISH'
  for (const key of [dry, live]) {
    const prior = process.env[key]
    t.after(() => {
      if (prior === undefined) delete process.env[key]
      else process.env[key] = prior
    })
    delete process.env[key]
  }
  await premiumFixture(folder, input)
  await save()
  const v2 = { desktopVersion: 2 },
    p = { ...v2, mode: 'publish' }
  const approve = ({ base, reviewId }) => ({ ...p, base, approval: 'APPROVE-' + reviewId })
  assert.equal((await run('capabilities', p)).error.code, 'UNSUPPORTED_VERSION')
  process.env[dry] = '1'
  const trial = await run('prepare', v2)
  process.env[live] = '1'
  assert.equal((await run('capabilities', p)).error.code, 'UNSUPPORTED_VERSION')
  delete process.env[dry]
  assert.equal((await run('capabilities', v2)).error.code, 'UNSUPPORTED_VERSION')
  const caps = (await run('capabilities', p)).data
  assert.equal(caps.dryRun, false)
  assert.equal(caps.publication, 'desktop.premiumQhd.publish.v1')
  assert(caps.operations.includes('activate'))
  assert.equal((await run('activate', approve(trial.data))).error.code, 'STALE_REVIEW')
  const result = await run('prepare', p)
  assert(result.ok, JSON.stringify(result.error))
  const { entry, reviewId } = result.data
  assert.equal(entry.publication, caps.publication)
  assert(!JSON.stringify(result).includes(input.works[0].proof.sourceSha256))
  let preview
  const review = await handle({ ...q, ...p, operation: 'review', preview: true }, folder, {
    root,
    openPreview: async ({ desktop }) => {
      preview = desktop.snapshot
      return {}
    },
  })
  assert.equal(review.data.reviewId, reviewId)
  assert.throws(() => validatePublicDesktop(preview.editions), /dry-run only/)
  const approval = approve(result.data)
  await writeFile(join(folder, 'private.json'), '{}')
  assert.equal((await run('activate', approval)).error.code, 'UNEXPECTED_FILE')
  await rm(join(folder, 'private.json'))
  await save({ ...input, publication: caps.publication })
  assert.equal((await run('activate', approval)).error.code, 'INVALID_EDITION')
  const changed = structuredClone(input)
  changed.works[0].proof.profile = 'balanced'
  changed.works[0].proof.ownerApproval = decision(changed.works[0].proof)
  await save(changed)
  assert.equal((await run('activate', approval)).error.code, 'STALE_REVIEW')
  await save()
  assert.equal(git(root, 'status', '--porcelain'), '')
  commit('advance')
  assert.equal((await run('activate', approval)).error.code, 'STALE_BASE')
  const valid = (await run('validate', p)).data
  const fresh = approve(valid)
  const published = await run('activate', fresh)
  assert.equal(published.data?.state, 'activated', JSON.stringify(published.error))
  assert.deepEqual(await run('activate', fresh), published)
  const tip = commit('premium')
  assert.equal((await run('prepare', p)).data.revision, '1')
  delete process.env[live]
  const paths = valid.paths.map((path) => 'app/' + path)
  await gateDesktop(root, valid.base, tip, paths)
  await checkFastDesktop(root, valid.base, tip)
  const dir = join(root, 'desktop')
  const { snapshot } = await repository(dir)
  assert.equal(digest(serialize(snapshot)), valid.catalogSha256)
  assert.deepEqual(snapshot.editions, [entry])
  assert(!JSON.stringify(snapshot).includes('proof'))
  assert.equal((await run('status')).data.revision, '1')
  await writeFile(
    join(dir, 'catalog.json'),
    serialize({ schemaVersion: 1, revision: '2', editions: [] }),
  )
  for (const f of files(entry)) await rm(join(dir, f.path), { force: true })
  const withdrawn = commit('withdraw')
  await gateDesktop(root, tip, withdrawn, paths)
  assert.equal((await verifyRelease(root, pushEvent(tip, withdrawn))).mode, 'full')
  process.env[live] = '1'
  assert.equal((await run('prepare', p)).error.code, 'IDENTITY_CONFLICT')
})
