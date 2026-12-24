import { roles, type Manifest } from '../../../app/src/content/schema.ts'

const intMax = 2_147_483_647
// PostgreSQL 17 with 8 KiB pages allows a 2704-byte B-tree item. Leave
// room for the tuple header, alignment and the other composite key column.
const indexedBytes = 2600

export class FieldError extends Error {
  constructor(
    readonly field: string,
    readonly code: string,
    message: string,
  ) {
    super('Invalid public manifest. ' + message)
  }
  report() {
    return {
      result: 'blocked',
      canApply: false,
      error: { code: this.code, field: this.field, message: this.message },
    }
  }
}

function integer(field: string, value: number, min: number, max = intMax) {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || value < min || value > max)
    throw new FieldError(
      field,
      'INTEGER_OUT_OF_RANGE',
      `Expected a safe integer from ${min} to ${max}, excluding negative zero.`,
    )
}
function workId(field: string, value: number) {
  integer(field, value, 0, Number.MAX_SAFE_INTEGER)
}
function date(field: string, value: string) {
  // Gregorian validity and ISO spelling are checked by validateManifest.
  if (typeof value === 'string' && value.startsWith('0000-'))
    throw new FieldError(field, 'DATE_OUT_OF_RANGE', 'PostgreSQL dates have no year zero.')
}
function indexed(field: string, value: string) {
  if (typeof value === 'string' && Buffer.byteLength(value) > indexedBytes)
    throw new FieldError(
      field,
      'INDEX_KEY_TOO_LONG',
      'Indexed key exceeds the 2600-byte local storage budget.',
    )
}
function list(field: string, values: unknown[]) {
  const keys = Array.isArray(values) ? Object.keys(values) : []
  if (
    !Array.isArray(values) ||
    values.length > intMax + 1 ||
    keys.length !== values.length ||
    keys.some((key, i) => key !== String(i))
  )
    throw new FieldError(
      field,
      'INVALID_LIST',
      'Expected a dense ordered list with integer positions and no named properties.',
    )
}

// Storage representation only. The shared validator still owns catalog semantics.
export function checkStorage(data: Manifest) {
  integer('home.latestCount', data.home.latestCount, 1)
  list('works', data.works)
  list('releases', data.releases)
  list('home.featured', data.home.featured)
  list('home.collections', data.home.collections)
  data.home.featured.forEach((f, i) => workId(`home.featured[${i}].work`, f.work))
  data.works.forEach((w, i) => {
    const path = `works[${i}]`
    workId(path + '.id', w.id)
    date(path + '.publishedAt', w.publishedAt)
    list(path + '.tags', w.tags)
    list(path + '.palette', w.palette)
    for (const role of roles) {
      const v = w.variants[role]
      const key = path + '.variants.' + role
      for (const name of ['version', 'width', 'height'] as const)
        integer(key + '.' + name, v[name], 1)
      integer(key + '.bytes', v.bytes, 1, Number.MAX_SAFE_INTEGER)
      if (typeof v.url === 'string') indexed(key + '.url', v.url.slice(2))
    }
  })
  data.releases.forEach((r, i) => {
    const path = `releases[${i}]`
    indexed(path + '.id', r.id)
    integer(path + '.number', r.number, 1)
    date(path + '.publishedAt', r.publishedAt)
    workId(path + '.cover', r.cover)
    list(path + '.swatches', r.swatches)
    list(path + '.members', r.members)
    r.members.forEach((id, j) => workId(`${path}.members[${j}]`, id))
  })
}
