// A local replay of two historical releases. Only the PR merge commit is
// synthetic, with the original tree and both original parents. No GitHub writes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'
import { classify, verifyRelease } from './fast-classify.mjs'
import { serve } from './studio-preview.mjs'

const { values } = parseArgs({
  options: {
    trial: { type: 'string', default: '1' },
    out: { type: 'string', default: resolve('../.local/ndv46a') },
    chrome: { type: 'boolean' },
  },
})
assert.match(values.trial, /^[1-9][0-9]*$/)
assert.ok(isAbsolute(values.out))
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
for (const key of [
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
])
  delete env[key]
function command(cwd, binary, args, vars = env) {
  return execFileSync(binary, args, {
    cwd,
    env: vars,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 ** 2,
  }).trim()
}
const git = (cwd, ...args) => command(cwd, 'git', ['--no-replace-objects', ...args])
const objects = git('.', 'rev-parse', '--path-format=absolute', '--git-path', 'objects')
const parent = await realpath(tmpdir())
const now = () => performance.now()
const round = (ms) => Number(ms.toFixed(2))

// #85 and #87 predate the new HTML and navigation. Run the exact NDV-046A
// checks for those two trees only. Current releases use the R2 checks in this
// checkout. Both historical Vite builds also need the Embla devDependencies.
function replayVerifier(name) {
  const verifier = 'af8a28d610f45e4bc478c00fa617c4f2e83d31d7'
  return git('.', 'show', verifier + ':app/scripts/' + name) + '\n'
}

async function readback(app, dir, expected, stale) {
  const reader = join(app, 'scripts/current-readback.mjs')
  await writeFile(reader, replayVerifier('readback.mjs'))
  const { verifyLive, verifyRoutes } = await import(pathToFileURL(reader).href)
  const files = new Map()
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    assert.ok(entry.isFile())
    const file = join(entry.parentPath, entry.name)
    files.set(relative(dir, file).split(sep).join('/'), await readFile(file))
  }
  for (const revision of [expected.revision, stale])
    files.set('revision.json?rev=' + revision, files.get('revision.json'))
  const session = await serve(files, expected.releases.at(-1).release)
  const url = session.info.url
  try {
    assert.equal(await verifyLive({ ...expected, revision: stale }, url, fetch, 1, 0), 'timeout')
    const visited = new Set()
    const request = (target, options) => {
      assert.ok(target.href.startsWith(url))
      visited.add(target.href.slice(url.length))
      return fetch(target, options)
    }
    assert.equal(await verifyLive(expected, url, request, 1, 0), 'verified')
    const pages = [...files.keys()].filter((file) =>
      /^(collections|wallpapers)\/.+\/index\.html$/.test(file),
    )
    assert.ok(pages.length && pages.every((file) => visited.has(file)), 'Incomplete HTML readback')
    for (const asset of expected.releases.at(-1).assets)
      assert.ok(visited.has(asset.url.slice(2)), 'Missing release artwork')
    const browser = await chromium.launch(values.chrome ? { channel: 'chrome' } : {})
    const errors = []
    try {
      await verifyRoutes(
        {
          async newPage(options) {
            const page = await browser.newPage({ ...options, serviceWorkers: 'block' })
            await page.route('**/*', async (route) => {
              if (route.request().url().startsWith(url)) return route.continue()
              errors.push('non-local request')
              await route.abort()
            })
            await page.routeWebSocket('**/*', async (socket) => {
              errors.push('WebSocket')
              await socket.close()
            })
            page.on('pageerror', () => errors.push('pageerror'))
            return page
          },
        },
        url,
      )
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  } finally {
    session.close()
  }
}

async function replay(number, tip) {
  const dir = await mkdtemp(join(parent, 'ndv-replay-'))
  const repo = join(dir, 'repo')
  const app = join(repo, 'app')
  const modules = join(dir, 'node_modules')
  const row = { platform: process.platform, trial: Number(values.trial), pr: number, main_sha: tip }
  const tick = async (name, action) => {
    const start = now()
    const result = await action()
    row[name + '_ms'] = round(now() - start)
    return result
  }
  try {
    await mkdir(repo)
    git(repo, 'init', '--quiet')
    // Read objects by exact SHA from the local checkout. All refs, index files,
    // generated files and the test merge belong to this temporary repository.
    await writeFile(join(repo, '.git/objects/info/alternates'), objects + '\n')
    git(repo, 'config', 'core.autocrlf', 'false')
    git(repo, 'config', 'core.hooksPath', join(dir, 'no-hooks'))
    git(repo, 'sparse-checkout', 'set', '--no-cone', '/app/', '/scripts/acceptance-pages.mjs')
    const [base, head] = git(repo, 'show', '-s', '--format=%P', tip).split(' ')
    const merge = git(
      repo,
      '-c',
      'user.name=Replay',
      '-c',
      'user.email=replay@example.invalid',
      'commit-tree',
      tip + '^{tree}',
      '-p',
      base,
      '-p',
      head,
      '-m',
      'Isolated PR verification',
    )
    assert.notEqual(merge, tip)
    row.pr_sha = merge
    assert.equal(git(repo, 'diff', '--name-only', base, tip).split('\n').length, 13)
    await symlink(
      await realpath('node_modules'),
      modules,
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    const repository = { full_name: 'fixture/gallery' }
    const contexts = [
      [
        'pr',
        {
          name: 'pull_request',
          sha: merge,
          main: () => base,
          event: {
            pull_request: {
              base: { ref: 'main', sha: base, repo: repository },
              head: { ref: 'release/replay', sha: head, repo: repository },
              merge_commit_sha: merge,
            },
          },
        },
      ],
      [
        'main',
        {
          name: 'push',
          sha: tip,
          main: () => tip,
          event: { ref: 'refs/heads/main', before: base, after: tip },
        },
      ],
    ]
    for (const [name, context] of contexts) {
      git(repo, 'checkout', '--quiet', '--detach', context.sha)
      // Vite writes its per-build temporary cache locally, outside the shared dependencies.
      await mkdir(join(app, 'node_modules'), { recursive: true })
      const start = now()
      const mode = await tick(name + '_classify', () => classify(app, context))
      assert.equal(mode.mode, 'fast', mode.reason)
      const gate = await tick(name + '_gate', () => verifyRelease(app, context))
      assert.equal(gate.mode, 'fast', gate.reason)
      const node = (...args) =>
        command(app, process.execPath, args, { ...env, GITHUB_SHA: context.sha })
      await tick(name + '_build', () => node(resolve('node_modules/vite/bin/vite.js'), 'build'))
      await tick(name + '_acceptance', () =>
        node('--experimental-strip-types', '../scripts/acceptance-pages.mjs'),
      )
      const script = join(app, 'scripts/fast-verify.mjs')
      await writeFile(script, replayVerifier('fast-verify.mjs'))
      const evidence = JSON.parse(
        await tick(name + '_verify', () =>
          node(
            '--experimental-strip-types',
            'scripts/fast-verify.mjs',
            ...(values.chrome ? ['--chrome'] : []),
          ),
        ),
      )
      await unlink(script)
      assert.equal(evidence.revision, context.sha)
      assert.equal(evidence.checkedWorks, 4)
      row[name + '_static_ms'] = evidence.staticMs
      row[name + '_browser_ms'] = evidence.browserMs
      row[name + '_ms'] = round(now() - start)
      console.log(number, name, row[name + '_ms'])
    }
    const expected = JSON.parse(await readFile(join(app, 'dist/revision.json'), 'utf8'))
    assert.equal(expected.revision, tip)
    await mkdir(join(dir, 'pages'))
    await tick('archive', () =>
      command(dir, 'tar', ['-cf', 'pages.tar', '-C', 'repo/app/dist', '.']),
    )
    await tick('extract', () => command(dir, 'tar', ['-xf', 'pages.tar', '-C', 'pages']))
    row.archive_bytes = (await stat(join(dir, 'pages.tar'))).size
    row.deploy_ms = round(row.archive_ms + row.extract_ms)
    await tick('readback', () => readback(app, join(dir, 'pages'), expected, merge))
    row.cycle_ms = round(row.pr_ms + row.main_ms + row.deploy_ms + row.readback_ms)
    console.log(number, 'local cycle', row.cycle_ms)
    return row
  } finally {
    assert.equal(dirname(await realpath(dir)), parent)
    await unlink(modules).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
const rows = [
  await replay(85, 'c5a9ac9d0786ba0d8ad1a6063700e6fcc7258caf'),
  await replay(87, 'cd04b28bc777d444ef604961958c13779884482a'),
]
await mkdir(values.out, { recursive: true })
const csv =
  [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))].map((r) => r.join(',')).join('\n') +
  '\n'
await writeFile(join(values.out, 'fast-replay-' + values.trial + '.csv'), csv)
