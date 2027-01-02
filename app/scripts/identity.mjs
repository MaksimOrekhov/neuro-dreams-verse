import { execFileSync } from 'node:child_process'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { manifest } from '../src/content/manifest.ts'
import { fields, safeText } from '../src/content/editorial.ts'
import { validateSelection } from './selection.mjs'

export function reject(
  code,
  field = 'request',
  scene = null,
  retryable = false,
  remediation = 'Revise the indicated field and prepare again.',
) {
  throw Object.assign(Error(code), { detail: { code, field, scene, retryable, remediation } })
}
export function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 ** 2,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}
// Read removed editions from the checked-out history, including manual withdrawals.
export function history(root, ref = 'HEAD', { identitiesOnly = false } = {}) {
  if (git(root, 'rev-parse', '--is-shallow-repository') !== 'false')
    reject('FULL_HISTORY_REQUIRED', 'checkout', null, false, 'Use a full clone.')
  const path = 'app/src/content/published.json'
  if (!identitiesOnly) {
    const commits = git(root, 'log', '--format=%H', '--diff-filter=AM', ref, '--', ':/' + path)
    if (!commits) return []
    return commits.split(/\s+/).flatMap((sha) => JSON.parse(git(root, 'show', sha + ':' + path)))
  }
  // Compare merges with each parent, including identities that existed
  // only in the merge resolution. Read identical catalog blobs just once.
  const raw = git(
    root,
    'log',
    '--raw',
    '--full-history',
    '-m',
    '--no-abbrev',
    '--no-renames',
    '--format=',
    '--diff-filter=AM',
    ref,
    '--',
    ':/' + path,
  )
  const blobs = new Set()
  for (const line of raw.split('\n').filter(Boolean)) {
    const match =
      /^:\d{6} 100644 [a-f0-9]{40} ([a-f0-9]{40}) [AM]\tapp\/src\/content\/published\.json$/.exec(
        line,
      )
    if (!match) reject('INVALID_HISTORY')
    blobs.add(match[1])
  }
  if (!blobs.size) reject('FULL_HISTORY_REQUIRED')
  const past = []
  const seen = new Set()
  for (const blob of blobs) {
    for (const entry of JSON.parse(git(root, 'cat-file', 'blob', blob))) {
      // The gate needs every historical assignment, but not another copy of
      // all the WebP metadata each time an unchanged edition appears in Git.
      const { id, number, slug } = entry.release
      const identity = {
        release: { id, number, slug },
        works: entry.works.map(({ id, slug }) => ({ id, slug })),
      }
      const key = JSON.stringify(identity)
      if (!seen.has(key)) past.push(identity)
      seen.add(key)
    }
  }
  return past
}
function slug(title) {
  safeText(title)
  const value = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/-$/, '')
  if (!/^[a-z]/.test(value) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(value))
    reject('INVALID_SLUG', 'title')
  return value
}
function point(pair, key, scene) {
  if (
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    !pair.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  )
    reject('INVALID_FOCUS', key, scene)
  return pair.map((v) => Math.round(v * 100) + '%').join(' ')
}
export async function assign(folder, draft, entries, past) {
  fields(
    draft,
    'key title description theme publishedAt swatches cover works' +
      (draft?.themes === undefined ? '' : ' themes'),
  )
  const keyOK = (k) => typeof k === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(k)
  if (!keyOK(draft.key) || !Array.isArray(draft.works) || !draft.works.length)
    reject('INVALID_DRAFT', 'works')
  const path = join(folder, 'assignment.json')
  let state = await readFile(path, 'utf8')
    .then(JSON.parse)
    .catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  const all = [...past, ...entries]
  const releases = [...manifest.releases, ...all.map((e) => e.release)]
  const existing = [...manifest.works, ...all.flatMap((e) => e.works)]
  const current = entries.find((e) => e.release.slug === state?.slug)
  if (!state)
    state = {
      key: draft.key,
      slug: slug(draft.title),
      number: 1 + Math.max(...releases.map((r) => r.number)),
      items: [],
    }
  if (state.key !== draft.key) reject('DRAFT_CONFLICT', 'key')
  const collision = (field, scene) =>
    reject(
      'IDENTITY_CONFLICT',
      field,
      scene,
      false,
      'Skip an existing release or prepare a new draft in a fresh workspace.',
    )
  if (!current && releases.some((r) => r.slug === state.slug || r.number === state.number))
    collision('release')
  let id = Math.max(10000, ...existing.map((w) => w.id), ...state.items.map((w) => w.id))
  const keys = new Set(),
    scenes = new Set(),
    slugs = new Set()
  const works = draft.works.map((w) => {
    fields(
      w,
      'key scene title alt portrait landscape tags palette ' +
        (w?.content === 'scenery' ? 'content' : 'hair') +
        ' light',
    )
    const { key, scene, title, alt, tags, palette, hair, light } = w
    if (!Number.isSafeInteger(scene) || scene < 1 || !keyOK(key)) reject('INVALID_SCENE', 'scene')
    if (keys.has(key) || scenes.has(scene)) reject('DUPLICATE_SCENE', 'scene', scene)
    keys.add(key)
    scenes.add(scene)
    let item = state.items.find((i) => i.key === key)
    if (!item) {
      item = { key, id: ++id, slug: slug(title) }
      state.items.push(item)
    }
    if (
      slugs.has(item.slug) ||
      state.items.some((i) => i.key !== key && (i.slug === item.slug || i.id === item.id)) ||
      existing.some(
        (i) =>
          (i.slug === item.slug || i.id === item.id) &&
          !current?.works.some((c) => c.id === i.id && c.slug === i.slug),
      )
    )
      collision('title', scene)
    slugs.add(item.slug)
    return {
      scene,
      id: item.id,
      slug: item.slug,
      title,
      alt,
      portrait: point(w.portrait, 'portrait', scene),
      landscape: point(w.landscape, 'landscape', scene),
      tags,
      palette,
      ...(w.content === 'scenery' ? { content: w.content } : { hair }),
      light,
    }
  })
  const { title, description, theme, publishedAt, swatches } = draft
  const cover = works[draft.works.findIndex((w) => w.key === draft.cover)]?.id
  if (!cover) reject('INVALID_COVER', 'cover')
  const plan = {
    slug: state.slug,
    number: state.number,
    title,
    description,
    theme,
    ...(draft.themes === undefined ? {} : { themes: draft.themes }),
    publishedAt,
    swatches,
    cover,
    works,
  }
  validateSelection(plan)
  return {
    plan,
    save: async () => {
      await writeFile(path + '.tmp', JSON.stringify(state), { mode: 0o600 })
      await rename(path + '.tmp', path)
    },
  }
}
