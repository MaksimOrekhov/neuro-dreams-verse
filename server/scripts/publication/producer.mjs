import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { cases, request, zip } from '../../../app/tests/studio/fixtures.mjs'
import { assign } from '../../../app/scripts/identity.mjs'
import { project, readScenes } from '../../../app/scripts/selection.mjs'
import { roles } from '../../../app/src/content/schema.ts'
import { receipt } from '../catalog/snapshot.mts'
import { sandbox } from './service.mjs'
import { origin } from '../account-stack.mjs'

export const enable = (context) => sandbox(context, 'synthetic-only')
export async function produce(query, name, serial = 0) {
  const base = await receipt(query)
  const releases = (
    await query(
      "select slug,release_number as number from catalog_identities where kind='releases'",
    )
  ).rows
  const works = (
    await query("select slug,public_id as id from catalog_identities where kind='works'")
  ).rows.map((w) => ({
    ...w,
    id: Number(w.id),
  }))
  const past = releases.map((release, i) => ({ release, works: i ? [] : works }))
  const workspace = await mkdtemp(join(tmpdir(), 'ndv-producer-'))
  try {
    const archive = join(workspace, 'selected.zip')
    await writeFile(archive, await zip(10, undefined, false, serial * 9), { mode: 0o600 })
    const choose = async (selection) => {
      const { draft } = request(cases.find((c) => c.name === selection))
      if (serial) {
        draft.title += ' ' + serial
        for (const w of draft.works) w.title += ' ' + serial
      }
      const { plan, save } = await assign(workspace, draft, [], past)
      await save()
      return plan
    }
    if (name === 'subset') await choose('four')
    const plan = await choose(name)
    const variants = new Map(),
      objects = new Map()
    await readScenes(archive, plan, async (w, generated) => {
      const group = {}
      for (const role of roles) {
        const { variant, bytes } = generated[role]
        const url = './releases/' + plan.slug + '/' + w.slug + '-v1-' + role + '.webp'
        group[role] = { ...variant, url }
        objects.set(url, bytes)
      }
      variants.set(w.scene, group)
    })
    const entry = project(plan, variants)
    const assets = entry.works.flatMap((w) =>
      roles.map((role) => {
        const { url, bytes } = w.variants[role]
        return { url, bytes, sha256: createHash('sha256').update(objects.get(url)).digest('hex') }
      }),
    )
    return {
      input: {
        version: 1,
        operationId: randomUUID(),
        base: base.revision,
        sourceDigest: base.digest,
        entry,
        assets,
      },
      objects,
    }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
export function client(key) {
  return async (path, body, expected = 200) => {
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.NDV_DEV_API)) throw Error('Loopback only')
    const response = await fetch(process.env.NDV_DEV_API + '/api/v1/author/publications/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        origin,
        authorization: 'Bearer ' + key,
        ...(body !== undefined && {
          'content-type': Buffer.isBuffer(body) ? 'image/webp' : 'application/json',
        }),
      },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
    if (response.status !== expected)
      throw Error(
        'Author request ' +
          path.split('/').at(-1).slice(0, 12) +
          ' returned ' +
          response.status +
          ', expected ' +
          expected,
      )
    return response.json()
  }
}
export async function stage(send, { input, objects }) {
  const { staged } = await send(input.operationId)
  for (const file of input.assets) {
    if (staged.includes(file.sha256)) continue
    await send(input.operationId + '/stage/' + file.sha256, objects.get(file.url))
    staged.push(file.sha256)
  }
}
