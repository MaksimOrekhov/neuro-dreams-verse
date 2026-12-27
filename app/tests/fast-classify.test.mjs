import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { classify, verifyRelease } from '../scripts/fast-classify.mjs'
import { history } from '../scripts/identity.mjs'
import editions from '../src/content/published.json' with { type: 'json' }

const prior = editions.slice(
  0,
  editions.findIndex((e) => e.release.slug === 'in-the-round'),
)
const round = editions[prior.length]
const thorn = editions[prior.length + 1]
const repo = { full_name: 'fixture/gallery' }
const env = { ...process.env }
for (const key of [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
])
  delete env[key]
const pull = (base, head, sha) => ({
  name: 'pull_request',
  sha,
  event: {
    pull_request: {
      base: { ref: 'main', sha: base, repo },
      head: { ref: 'release/test', sha: head, repo },
      merge_commit_sha: sha,
    },
  },
})
const push = (before, sha) => ({
  name: 'push',
  sha,
  event: { before, after: sha, ref: 'refs/heads/main' },
  main: () => sha,
})

// Build the real #85 and #87 deltas in a disposable repository. This exercises
// raw Git records and historical lookups even on a shallow CI checkout.
async function fixture(t, pendingRelease = true) {
  const dir = await mkdtemp(join(tmpdir(), 'ndv-fast-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const checkout = join(dir, 'checkout')
  const root = join(checkout, 'app')
  const pub = join(root, 'public')
  const index = join(root, 'src/content/published.json')
  const save = (...added) => writeFile(index, JSON.stringify([...prior, ...added]))
  const assets = ({ release }) => {
    const path = join('public/releases', release.slug)
    return cp(path, join(root, path), { recursive: true })
  }
  await mkdir(join(root, 'src/content'), { recursive: true })
  await cp('public', pub, { recursive: true, filter: (p) => basename(p) !== 'releases' })
  for (const e of prior) if (e.release.slug !== 'winter-watch') await assets(e)
  await save()
  const git = (...args) =>
    execFileSync('git', args, { cwd: checkout, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'core.hooksPath', join(dir, 'no-hooks'))
  git('config', 'user.email', 'fixture@example.invalid')
  git('config', 'user.name', 'Fixture')
  git('config', 'core.autocrlf', 'false')
  git('config', 'commit.gpgsign', 'false')
  const commit = (...parents) => {
    git('add', '-A')
    return record(git('write-tree'), ...parents)
  }
  function record(tree, ...parents) {
    const tip = git('commit-tree', tree, '-m', 'fixture', ...parents.flatMap((p) => ['-p', p]))
    git('update-ref', 'HEAD', tip)
    return tip
  }
  const base = commit()
  git('update-ref', 'refs/remotes/origin/main', base)
  if (pendingRelease) {
    await save(round)
    await assets(round)
  }
  return { dir, checkout, root, pub, git, commit, record, save, assets, index, base }
}

test('PR #85 followed by PR #87, push merge and single-parent squash', async (t) => {
  const { dir, root, git, commit, save, assets, base } = await fixture(t)
  const head = commit(base)
  const merge = commit(base, head)
  assert.equal(git('diff', '--name-only', base, merge).split('\n').length, 13)
  const pr = pull(base, head, merge)
  const eventPath = join(dir, 'event.json')
  const output = join(dir, 'output')
  await writeFile(eventPath, JSON.stringify(pr.event))
  const run = (script, ...args) =>
    execFileSync(process.execPath, ['--experimental-strip-types', resolve(script), ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        ...env,
        GITHUB_EVENT_NAME: pr.name,
        GITHUB_SHA: merge,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: output,
      },
    })
  const cli = (...args) => run('scripts/fast-classify.mjs', ...args)
  assert.equal(JSON.parse(cli()).mode, 'fast')
  assert.equal(
    await readFile(output, 'utf8'),
    'mode=fast\nreason=verified-release\nbase=' + base + '\n',
  )
  assert.equal(JSON.parse(cli('--gate', '--require-fast')).mode, 'fast')
  assert.throws(() => cli('--gate', '--require-full'), /full-verification-mismatch/)
  const route = () => run('../scripts/ci-route.mjs')
  assert.equal(JSON.parse(route()).mode, 'fast')
  assert.match(
    await readFile(output, 'utf8'),
    /mode=fast\nroute_error=false\nreason=verified-release\n$/,
  )
  pr.event.pull_request.head.repo = { full_name: 'fork/gallery' }
  await writeFile(eventPath, JSON.stringify(pr.event))
  assert.equal(JSON.parse(cli('--gate')).mode, 'full')
  assert.throws(() => cli('--gate', '--require-fast'), /fast-verification-mismatch/)
  await writeFile(eventPath, '{')
  assert.equal(JSON.parse(route()).mode, 'full')
  assert.match(
    await readFile(output, 'utf8'),
    /mode=full\nroute_error=true\nreason=invalid-decision\n$/,
  )
  assert.equal(JSON.parse(cli()).mode, 'full')
  assert.throws(() => cli('--gate'))
  assert.equal((await classify(root, push(base, merge))).mode, 'fast')

  git('update-ref', 'refs/remotes/origin/main', merge)
  await assets(thorn)
  await save(round, thorn)
  const tip = commit(merge)
  assert.equal(git('diff', '--name-only', merge, tip).split('\n').length, 13)
  assert.equal((await classify(root, push(merge, tip))).mode, 'fast')
  const merged = commit(merge, tip)
  assert.equal((await classify(root, pull(merge, tip, merged))).mode, 'fast')
  assert.equal((await verifyRelease(root, { name: 'workflow_dispatch', sha: merged })).mode, 'full')
  assert.equal((await classify(root, push(base, merged))).mode, 'full')
  const all = history(root, merged)
  const unique = history(root, merged, { identitiesOnly: true })
  assert.ok(all.length > unique.length)
  assert.deepEqual(new Set(unique.map((e) => e.release.id)), new Set(all.map((e) => e.release.id)))
  assert.ok(all[0].works[0].variants)
  assert.equal(unique[0].works[0].variants, undefined)
  await writeFile(join(root, 'scripts-change.mjs'), 'changed')
  const code = commit(merged)
  assert.equal((await classify(root, push(merged, code))).reason, 'non-content')
})

test('a stale synchronize merge hint needs an exact non-content tree and never opts into fast', async (t) => {
  const { root, git, commit, record, base } = await fixture(t)
  const release = commit(base)
  const priorMerge = commit(base, release)
  function sync(head, tip) {
    const event = pull(base, head, tip)
    event.event.action = 'synchronize'
    event.event.after = head
    event.event.pull_request.head.ref = 'feature/ui'
    event.event.pull_request.merge_commit_sha = priorMerge
    return event
  }
  const content = sync(release, priorMerge)
  content.event.pull_request.merge_commit_sha = base
  await assert.rejects(verifyRelease(root, content), /pr-mismatch/)
  git('read-tree', base)
  const file = join(root, 'navigation.ts')
  await writeFile(file, 'navigation')
  git('add', 'app/navigation.ts')
  const head = record(git('write-tree'), base)
  const tip = record(git('write-tree'), base, head)
  const context = sync(head, tip)
  assert.deepEqual(await verifyRelease(root, context), { mode: 'full', reason: 'non-content' })
  const bad = structuredClone(context)
  bad.event.pull_request.head.ref = 'release/test'
  await assert.rejects(verifyRelease(root, bad), /pr-mismatch/)
  await assert.rejects(verifyRelease(root, { ...context, main: () => head }), /stale-main/)
  const mismatched = structuredClone(context)
  mismatched.event.after = priorMerge
  await assert.rejects(verifyRelease(root, mismatched), /pr-mismatch/)
  const divergent = record(git('rev-parse', base + '^{tree}'), base, head)
  await assert.rejects(verifyRelease(root, sync(head, divergent)), /merge-tree/)
})

test('stale main, parallel PR, divergent merge, bad event or shallow history never opt in', async (t) => {
  const { root, checkout, git, commit, record, base } = await fixture(t)
  const head = commit(base)
  const merge = commit(base, head)
  const current = pull(base, head, merge)
  let probes = 0
  const changed = { ...current, main: () => (++probes === 1 ? base : merge) }
  assert.equal((await classify(root, changed)).reason, 'stale-main')
  assert.equal(probes, 2)
  git('update-ref', 'refs/remotes/origin/main', head)
  assert.equal((await classify(root, current)).reason, 'stale-main')
  git('update-ref', 'refs/remotes/origin/main', base)
  const invalid = [
    pull(base, head, head),
    pull(base, merge, merge),
    pull(head, base, merge),
    push('0'.repeat(40), merge),
    push('HEAD~1', merge),
    { ...push(base, merge), event: { ...push(base, merge).event, after: head } },
    { ...push(base, merge), event: { ...push(base, merge).event, forced: true } },
    { name: 'release', sha: merge },
    { name: 'pull_request', event: {} },
  ]
  for (const context of invalid) {
    assert.equal((await classify(root, context)).mode, 'full')
    await assert.rejects(verifyRelease(root, context))
  }
  const fork = structuredClone(current)
  fork.event.pull_request.head.repo = { full_name: 'another/gallery' }
  assert.equal((await classify(root, fork)).mode, 'full')
  const tree = git('rev-parse', merge + '^{tree}')
  const other = record(git('rev-parse', base + '^{tree}'), base)
  const rewritten = record(tree, other)
  await assert.rejects(verifyRelease(root, push(base, rewritten)), /ambiguous-release-history/)
  const mergeOfRewrite = record(tree, base, rewritten)
  const multi = pull(base, rewritten, mergeOfRewrite)
  assert.equal((await classify(root, multi)).mode, 'full')
  await assert.rejects(verifyRelease(root, multi), /ambiguous-release-history/)
  const unexpected = record(tree, base, other)
  assert.equal((await classify(root, pull(base, other, unexpected))).reason, 'merge-tree')
  const parallel = record(tree, other, head)
  git('update-ref', 'refs/remotes/origin/main', other)
  assert.equal((await classify(root, pull(other, head, parallel))).mode, 'full')
  await writeFile(join(checkout, '.git/shallow'), other + '\n')
  assert.equal((await classify(root, push(other, parallel))).mode, 'full')
})

test('ordinary PRs stay Full even when CI uses the fast release classifier', async (t) => {
  const { checkout, root, base, commit } = await fixture(t, false)
  // Start without a pending collection. Use sibling branches off the same main.
  const frontend = 'app/src/main.ts'
  const backend = 'server/src/http.ts'
  for (const files of [
    [frontend],
    [backend],
    [frontend, backend],
    ['docs/guide.md'],
    ['production/deploy-host.sh'],
    ['.github/actions/gallery-project/action.yml'],
    ['server/scripts/continuity/cycle.mjs'],
  ]) {
    for (const path of files) {
      await mkdir(join(checkout, path, '..'), { recursive: true })
      await writeFile(join(checkout, path), 'changed')
    }
    const head = commit(base)
    const merged = commit(base, head)
    const pr = pull(base, head, merged)
    pr.event.pull_request.head.ref = 'feature/test'
    for (const context of [pr, push(base, merged)]) {
      assert.deepEqual(await classify(root, context), { mode: 'full', reason: 'non-content', base })
    }
    for (const path of files) await rm(join(checkout, path))
  }
})

test('Git modes, mixed workflow and source edits, replacement, deletion and rename force full', async (t) => {
  const { checkout, root, pub, git, commit, record, base } = await fixture(t)
  const file = 'app/public/' + round.works[0].variants.thumb.url.slice(2)
  const old = join(pub, prior.at(-1).works[0].variants.thumb.url)
  const saved = await readFile(old)
  const reject = async (tip = commit(base)) => {
    const context = push(base, tip)
    assert.equal((await classify(root, context)).reason, 'release-delta')
    await assert.rejects(verifyRelease(root, context), /release-delta/)
  }
  const head = commit(base)
  const tree = git('rev-parse', head + '^{tree}')
  for (const mode of ['100755', '120000']) {
    git('update-index', '--cacheinfo', mode, git('rev-parse', head + ':' + file), file)
    await reject(record(git('write-tree'), base))
    git('read-tree', tree)
  }
  await mkdir(join(checkout, '.github/workflows'), { recursive: true })
  for (const name of [
    'app/src/main.ts',
    '.github/workflows/quality.yml',
    'server.mjs',
    '.github/workflows/continuity.yml',
    'production/deploy-host.sh',
    'server/scripts/continuity/cycle.mjs',
  ]) {
    const extra = join(checkout, name)
    await mkdir(join(extra, '..'), { recursive: true })
    await writeFile(extra, 'changed')
    await reject()
    await rm(extra)
  }
  await writeFile(old, 'changed')
  await reject()
  await rename(old, old + '.webp')
  await reject()
  await rm(old + '.webp')
  await reject()
  await writeFile(old, saved)
  await writeFile(join(root, 'other'), 'uncommitted')
  git('update-ref', 'HEAD', head)
  assert.equal((await classify(root, push(base, head))).reason, 'dirty-checkout')
})

test('release gate rejects bad metadata, reused identities and damaged, extra or missing WebP', async (t) => {
  const { pub, root, git, commit, save, base } = await fixture(t)
  const reject = async (reason) => {
    const context = push(base, commit(base))
    assert.equal((await classify(root, context)).mode, 'full')
    await assert.rejects(verifyRelease(root, context), reason)
  }
  for (const mutate of [
    (e) => {
      e.works[1].id = e.works[0].id
      e.release.members[1] = e.works[0].id
    },
    (e) => {
      e.works[0].slug = e.works[1].slug
      e.works[0].variants = e.works[1].variants
    },
    (e) => {
      e.works[0].portrait = '-1% 0%'
    },
    (e) => {
      e.release.number = prior.at(-1).release.number
    },
  ]) {
    const entry = structuredClone(round)
    mutate(entry)
    await save(entry)
    await reject()
  }
  await save(round)
  const variants = round.works[0].variants
  const preview = join(pub, variants.preview.url)
  const image = await readFile(preview)
  const extra = join(pub, 'releases/unlisted.webp')
  await writeFile(extra, image)
  await reject(/Unlisted/)
  await rm(extra)
  await writeFile(preview, Buffer.alloc(image.length))
  await reject(/Invalid WebP/)
  await rm(preview)
  await reject(/ENOENT/)
  const entry = structuredClone(round)
  entry.works[0].variants.preview = { ...variants.thumb, url: variants.preview.url }
  await cp(join(pub, variants.thumb.url), preview)
  await save(entry)
  await reject(/invalid-derivative/)
  await writeFile(preview, image)
  const swapped = structuredClone(round)
  const other = await readFile(join(pub, swapped.works[1].variants.preview.url))
  swapped.works[0].variants.preview.bytes = other.length
  await writeFile(preview, other)
  await save(swapped)
  await reject(/unrelated-derivative/)
  await writeFile(preview, image)
  await save(round)
  const released = commit(base)
  const withdrawn = git(
    'commit-tree',
    git('rev-parse', base + '^{tree}'),
    '-p',
    released,
    '-m',
    'withdraw',
  )
  const replay = push(withdrawn, commit(withdrawn))
  assert.equal((await classify(root, replay)).mode, 'full')
  await assert.rejects(verifyRelease(root, replay), /Retired identity/)
})
