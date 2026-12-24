import { createHash } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { git, history } from './identity.mjs'
import { validateFiles } from './release.mjs'
import { receipt } from './receipt.ts'
import { manifest } from '../src/content/manifest.ts'
import { combine } from '../src/content/live.ts'
import { validateAssets } from './validateAssets.ts'
const index = 'app/src/content/published.json'
export async function gate(before, after, paths, dir, past = [], expected) {
  if (after.length !== before.length + 1 || !same(before, after.slice(0, -1)))
    throw Error('Expected exactly one appended release')
  const entry = after.at(-1)
  const catalog = combine(manifest, after)
  validateAssets(catalog, dir)
  for (const old of past) {
    if (
      old.release.id === entry.release.id ||
      old.release.number === entry.release.number ||
      old.works.some((w) => entry.works.some((n) => n.id === w.id || n.slug === w.slug))
    )
      throw Error('Retired identity')
  }
  const report = receipt(entry, dir)
  const allowed = [index, ...report.assets.map((a) => 'app/public/' + a.url.slice(2))]
  if (!same([...paths].sort(), allowed.sort())) throw Error('Unexpected release delta')
  const seen = new Set()
  for (const work of catalog.works) {
    const data = await readFile(dir + '/' + work.variants.download.url)
    const hash = createHash('sha256').update(data).digest('hex')
    if (seen.has(hash)) throw Error('Duplicate image')
    seen.add(hash)
  }
  await validateFiles(entry, dir)
  if (expected && (!same(expected.assets, report.assets) || !same(expected.entry, entry)))
    throw Error('Approval mismatch')
  return { ...report, paths: allowed }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd()
  const base = process.argv[2] || 'HEAD^1'
  const paths = git(root, 'diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--', ':/')
    .split('\0')
    .filter(Boolean)
  if (
    process.env.GITHUB_HEAD_REF?.startsWith('release/') ||
    paths.some((p) => p === index || p.startsWith('app/public/releases/')) ||
    process.argv[3]
  ) {
    if (git(root, 'status', '--porcelain', '--untracked-files=normal', '--', ':/'))
      throw Error('Use an unmodified release checkout')
    const before = JSON.parse(git(root, 'show', base + ':' + index))
    const after = JSON.parse(await readFile('src/content/published.json', 'utf8'))
    const expected = process.argv[3]
      ? JSON.parse(await readFile(process.argv[3], 'utf8'))
      : undefined
    if (expected && expected.base !== git(root, 'rev-parse', base))
      throw Error('Stale approved base')
    const report = await gate(before, after, paths, 'public', history(root, base), expected)
    console.log(JSON.stringify({ revision: git(root, 'rev-parse', 'HEAD'), ...report }))
  }
}
