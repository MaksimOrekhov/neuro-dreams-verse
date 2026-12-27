import { execFileSync } from 'node:child_process'
import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const catalog = 'app/src/content/published.json'
const releases = 'app/public/releases/'
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s) && !/^0+$/.test(s)
const full = (reason) => ({ mode: 'full', reason })
class Uncertain extends Error {}
function requireProof(ok, reason) {
  if (!ok) throw new Uncertain(reason)
}

// Keep NUL delimiters and whitespace in paths. Do not rely on GitHub's limited
// changed-files list, on a branch naming convention or on path filters.
function git(root, ...args) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 ** 2,
  })
}
function delta(root, base, tip) {
  const raw = git(
    root,
    'diff',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--no-relative',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=none',
    '-z',
    base,
    tip,
    '--',
    ':/',
  ).split('\0')
  requireProof(raw.pop() === '' && raw.length % 2 === 0, 'diff-format')
  const paths = []
  for (let i = 0; i < raw.length; i += 2) {
    const path = raw[i + 1]
    const record = /^:([0-7]{6}) ([0-7]{6}) [a-f0-9]{40} [a-f0-9]{40} ([A-Z])$/.exec(raw[i])
    requireProof(record && path && !path.includes('\uFFFD'), 'diff-format')
    const [, from, to, op] = record
    const allowed =
      to === '100644' &&
      (path === catalog
        ? from === '100644' && op === 'M'
        : from === '000000' && op === 'A' && path.startsWith(releases) && path.endsWith('.webp'))
    paths.push({ path, allowed })
  }
  return paths
}

function baseOf({ name, event }) {
  const base =
    name === 'pull_request'
      ? event?.pull_request?.base?.sha
      : name === 'push'
        ? event?.before
        : null
  return sha(base) ? base : ''
}

function range(root, { name, event, sha: tip }, base) {
  requireProof(sha(tip) && git(root, 'rev-parse', 'HEAD').trim() === tip, 'checkout-mismatch')
  requireProof(base && base !== tip, 'unknown-base')
  const parents = git(root, 'show', '-s', '--format=%P', tip).trim().split(' ')
  if (name === 'pull_request') {
    const pr = event.pull_request
    requireProof(
      pr.base.ref === 'main' &&
        sha(pr.head?.sha) &&
        pr.head.sha !== base &&
        parents.length === 2 &&
        parents[0] === base &&
        parents[1] === pr.head.sha &&
        (pr.merge_commit_sha == null || pr.merge_commit_sha === tip),
      'pr-mismatch',
    )
  } else {
    requireProof(
      name === 'push' &&
        event.ref === 'refs/heads/main' &&
        event.after === tip &&
        !event.deleted &&
        !event.created &&
        !event.forced,
      'push-mismatch',
    )
    git(root, 'merge-base', '--is-ancestor', base, tip)
  }
  return parents
}

function checkMain(root, context, expected) {
  const main =
    context.main?.() ?? git(root, 'rev-parse', '--verify', 'refs/remotes/origin/main').trim()
  requireProof(main === expected, 'stale-main')
}
function clean(root, tip) {
  requireProof(
    git(root, 'rev-parse', 'HEAD').trim() === tip &&
      !git(
        root,
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=normal',
        '--ignore-submodules=none',
        '--',
        ':/',
      ),
    'dirty-checkout',
  )
}

function derivatives({ works }) {
  for (const { variants } of works) {
    const { download: original } = variants
    const longest = Math.max(original.width, original.height)
    for (const [role, edge] of [
      ['thumb', 384],
      ['preview', 1600],
    ]) {
      const file = variants[role]
      const target = Math.min(edge, longest)
      // Independent resizes of the same master can round the short edge differently.
      requireProof(
        file.version === original.version &&
          Math.max(file.width, file.height) === target &&
          ['width', 'height'].every(
            (side) =>
              Math.abs(file[side] - Math.round((original[side] * target) / longest)) <=
              (target === longest ? 0 : 1),
          ),
        'invalid-derivative',
      )
    }
  }
}

async function manual(root, tip) {
  clean(root, tip)
  const { history } = await import('./identity.mjs')
  const { validateFiles } = await import('./release.mjs')
  const { validateAssets } = await import('./validateAssets.ts')
  const { manifest } = await import('../src/content/manifest.ts')
  const { combine } = await import('../src/content/live.ts')
  const entries = JSON.parse(await readFile(join(root, 'src/content/published.json'), 'utf8'))
  const dir = join(root, 'public')
  validateAssets(combine(manifest, entries), dir)
  const reserved = new Map()
  function bind(key, value) {
    requireProof(!reserved.has(key) || reserved.get(key) === value, 'historical-identity')
    reserved.set(key, value)
  }
  for (const { release, works } of [...history(root, tip, { identitiesOnly: true }), ...entries]) {
    bind('edition:' + release.id, release.number)
    bind('number:' + release.number, release.id)
    for (const work of works) {
      bind('id:' + work.id, work.slug)
      bind('slug:' + work.slug, work.id)
    }
  }
  for (const entry of entries) {
    derivatives(entry)
    await validateFiles(entry, dir)
  }
  return full('manual')
}

// The classifier may only opt in. The required verification job calls this
// same gate again in its own checkout and propagates errors instead of falling back.
export async function verifyRelease(root, context) {
  const { name, event, sha: tip } = context
  if (name === 'workflow_dispatch') {
    requireProof(sha(tip), 'checkout-mismatch')
    return manual(root, tip)
  }
  const base = baseOf(context)
  const parents = range(root, context, base)
  const changes = delta(root, base, tip)
  const paths = changes.map((item) => item.path)
  const pr = event.pull_request
  if (!paths.some((p) => p === catalog || p.startsWith(releases) || p === releases.slice(0, -1))) {
    requireProof(!pr?.head?.ref?.startsWith('release/'), 'missing-release')
    return full('non-content')
  }
  requireProof(
    paths.includes(catalog) && paths.length > 1 && changes.every((c) => c.allowed),
    'release-delta',
  )
  const main = name === 'push' ? tip : base
  checkMain(root, context, main)
  clean(root, tip)
  const { gate } = await import('./release-gate.mjs')
  const { history } = await import('./identity.mjs')
  const before = JSON.parse(git(root, 'show', base + ':' + catalog))
  const after = JSON.parse(await readFile(join(root, 'src/content/published.json'), 'utf8'))
  await gate(
    before,
    after,
    paths,
    join(root, 'public'),
    history(root, base, { identitiesOnly: true }),
  )
  derivatives(after.at(-1))
  clean(root, tip)
  checkMain(root, context, main)

  if (pr && (!pr.base.repo?.full_name || pr.base.repo.full_name !== pr.head.repo?.full_name))
    return full('external-pr')
  if (parents[0] !== base || parents.length > 2) return full('multi-commit-push')
  if (parents.length === 2) {
    // Both the PR head and the actual merge must describe the same release.
    git(root, 'merge-base', '--is-ancestor', base, parents[1])
    const trees = git(root, 'rev-parse', tip + '^{tree}', parents[1] + '^{tree}')
      .trim()
      .split(/\s+/)
    requireProof(trees.length === 2 && trees[0] === trees[1], 'merge-tree')
  }
  return { mode: 'fast', reason: 'verified-release' }
}

export async function classify(root, context) {
  const base = baseOf(context)
  try {
    const result = ['pull_request', 'push'].includes(context.name)
      ? await verifyRelease(root, context)
      : full('manual-or-unknown')
    return { ...result, base }
  } catch (error) {
    return { ...full(error instanceof Uncertain ? error.message : 'unverified-release'), base }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env
  const context = { name: env.GITHUB_EVENT_NAME, sha: env.GITHUB_SHA }
  try {
    context.event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'))
  } catch {
    context.name = 'unknown'
  }
  const root = process.cwd()
  const fast = process.argv.includes('--require-fast')
  if (fast || process.argv.includes('--gate')) {
    const result = await verifyRelease(root, context)
    requireProof(!fast || result.mode === 'fast', 'fast-verification-mismatch')
    console.log(JSON.stringify(result))
  } else {
    const result = await classify(root, context)
    console.log(JSON.stringify(result))
    if (env.GITHUB_OUTPUT)
      await appendFile(
        env.GITHUB_OUTPUT,
        'mode=' + result.mode + '\nreason=' + result.reason + '\nbase=' + result.base + '\n',
      )
  }
}
