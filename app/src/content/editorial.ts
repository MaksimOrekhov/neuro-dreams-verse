import { roles, validateThemes } from './schema.ts'
import type { Edition } from './live.ts'
import holly from './holly-archer-v1.assets.ts'
function check(ok: unknown, reason: string) {
  if (!ok) throw Error(reason)
}
export function fields(item: unknown, names: string) {
  const keys = names.split(' ')
  check(
    item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      Object.keys(item).length === keys.length &&
      keys.every((k) => Object.hasOwn(item, k)),
    'Use only the required fields: ' + names,
  )
}
export function safeText(value: unknown) {
  check(
    typeof value === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9 .,!?'-]{0,299}$/.test(value) &&
      !/prompt|seed|workflow|comfyui|private|reward|patreon|credential|secret|password|token|bearer|api[ -]?key|github[ -]?pat|https?|localhost|www\.|\.\.|\d+\.\d+\.\d+\.\d+|[a-z0-9]{28}/i.test(
        value,
      ),
    'Unsafe public text. Use short English editorial text only.',
  )
}
export function validateEditorial(entries: Edition[]) {
  const previous = new Set<number>()
  for (const entry of entries) {
    fields(entry, 'release works')
    const { release: r, works } = entry
    fields(
      r,
      'slug number title description theme publishedAt swatches cover id members' +
        (r?.themes === undefined ? '' : ' themes'),
    )
    validateThemes(r)
    for (const name of [r.title, r.slug, r.description]) safeText(name)
    check(
      r.id === r.slug && r.slug.length <= 60 && /^[a-z]/.test(r.slug),
      'Invalid release identity',
    )
    check(
      Array.isArray(r.members) &&
        JSON.stringify(r.members.filter((id) => !previous.has(id))) ===
          JSON.stringify(works.map((w) => w.id)),
      'Unexpected work order',
    )
    for (const w of works) {
      previous.add(w.id)
      fields(
        w,
        'id slug title alt theme publishedAt portrait landscape tags palette ' +
          (w?.content === 'scenery' ? 'content' : 'hair') +
          ' light tint variants',
      )
      for (const name of [w.slug, w.title, w.alt, ...w.tags]) safeText(name)
      check(
        w.slug.length <= 60 &&
          /^[a-z]/.test(w.slug) &&
          w.publishedAt === r.publishedAt &&
          w.theme === r.theme,
        'Invalid work metadata',
      )
      fields(w.variants, roles.join(' '))
      for (const role of roles) {
        const v = w.variants[role]
        fields(v, 'url version format width height bytes')
        const audit = w.slug === 'holly-archer' && v.url === holly['holly-archer'][role].url
        check(
          audit ||
            v.url ===
              './releases/' + r.slug + '/' + w.slug + '-v' + v.version + '-' + role + '.webp',
          'Unexpected asset path',
        )
      }
      if (
        /\b(?:full[ -]?)?hd\b|\b[48]k\b/i.test(
          [r.title, r.description, w.title, w.alt, ...w.tags].join(' '),
        )
      )
        throw Error('Use measured dimensions instead of quality labels')
    }
  }
}
