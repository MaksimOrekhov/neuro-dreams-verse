import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readSnapshot } from '../catalog/snapshot.mts'
import { publicRoot } from '../catalog/source.mts'
import { roles } from '../../../app/src/content/schema.ts'

// Derive expected rows and content addresses from input bytes, never from
// the database, a backup manifest or a publication response.
export async function expected(data, dir = publicRoot, drafts = [], withdrawn = []) {
  const internal = structuredClone(data)
  const files = new Map()
  for (const draft of drafts) {
    internal.works.push(...draft.entry.works)
    internal.releases.push(draft.entry.release)
    for (const [url, bytes] of draft.objects) files.set(url, bytes)
  }
  const hidden = new Set(withdrawn.flatMap((d) => d.entry.release.members))
  const visible = structuredClone(internal)
  visible.works = visible.works.filter((w) => !hidden.has(w.id))
  visible.releases = visible.releases.filter(
    (r) => !withdrawn.some((d) => d.entry.release.id === r.id),
  )
  const projected = new Map(visible.works.map((w) => [w.id, w]))
  const objects = new Map()
  for (const work of internal.works) {
    for (const role of roles) {
      const v = work.variants[role]
      const bytes = files.get(v.url) ?? (await readFile(join(dir, v.url)))
      assert.equal(bytes.length, v.bytes)
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      objects.set(sha256, { sha256, bytes: bytes.length })
      const w = projected.get(work.id)
      if (w)
        w.variants[role] = { ...v, url: `/media/v1/${work.id}-${role}-${v.version}-${sha256}.webp` }
    }
  }
  return { internal, visible, objects: [...objects.keys()].sort().map((k) => objects.get(k)) }
}

export const nextId = (data) => data.works.reduce((n, w) => Math.max(n, w.id + 1), 0)
export function assertArchive(m, { internal, visible, objects }) {
  assert.equal(m.tables.works.rows, internal.works.length)
  assert.equal(m.tables.releases.rows, internal.releases.length)
  assert.equal(m.tables.media_files.rows, objects.length)
  assert.deepEqual(m.objects, objects)
  assert.equal(m.tables.published_media.rows, visible.works.length * roles.length)
}
export async function assertRestored(ctx, { internal, visible, objects }) {
  const c = await ctx.pool.connect()
  try {
    const restored = await readSnapshot(c)
    assert.deepEqual(restored, internal)
    assert.deepEqual(
      (await c.query('select manifest from catalog_publication')).rows[0].manifest,
      visible,
    )
    assert.equal(
      (await c.query('select next_id from work_allocator')).rows[0].next_id,
      String(nextId(internal)),
    )
    const ledger = (
      await c.query('select kind,public_id,slug,release_number from catalog_identities')
    ).rows
    const identities = new Map(
      ledger.map((r) => [r.kind + ':' + r.public_id, [r.slug, r.release_number]]),
    )
    assert.equal(identities.size, internal.works.length + internal.releases.length)
    for (const kind of ['works', 'releases'])
      for (const item of internal[kind]) {
        assert.deepEqual(identities.get(kind + ':' + item.id), [item.slug, item.number ?? null])
      }
    for (const file of objects) await ctx.store.verify(file)
    return restored
  } finally {
    c.release()
  }
}
