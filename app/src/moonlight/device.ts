import { track } from '../analytics/events'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { read, write } from './library'
import type { MoonOption } from './moonOptions'
import { formats, type Dimensions } from './crop'

interface Model extends Dimensions {
  id: string
  brand: string
  name: string
  type: 'phone' | 'foldable'
  display?: string
  ratio: number
  source: string
}
interface Preference {
  id: string
  recent: string[]
  custom?: Dimensions
}
interface Profile extends MoonOption {
  ratio: number
  target?: Dimensions
}

export function validSize(size?: Dimensions): size is Dimensions {
  return (
    !!size &&
    [size.width, size.height].every((n) => Number.isInteger(n) && n >= 1 && n <= 16384) &&
    size.width * 3 >= size.height &&
    size.height * 3 >= size.width
  )
}

// screen is in CSS pixels. Use the short edge first, even when the phone
// is rotated. A pinch scales the visual viewport, not the physical screen.
function estimate(): Dimensions | undefined {
  if (typeof matchMedia === 'undefined' || !matchMedia('(pointer: coarse)').matches) return
  const short = Math.min(screen.width, screen.height)
  const long = Math.max(screen.width, screen.height)
  if (short > 740 || short / long > 0.8) return
  const size = {
    width: Math.round(short * devicePixelRatio),
    height: Math.round(long * devicePixelRatio),
  }
  if (validSize(size)) return size
}
export const pixels = (s: Dimensions) => s.width + ' × ' + s.height
const aspect = (s: Dimensions) => s.width / s.height
function description(s: Dimensions) {
  const ratio = aspect(s)
  const decimal = (n: number) => Number(n.toFixed(2))
  const text = ratio <= 1 ? '9:' + decimal(9 / ratio) : decimal(9 * ratio) + ':9'
  return pixels(s) + ' · ' + text
}
function profile(model: Model): Profile {
  const { brand, name, display, width, height, id, type } = model
  const target = { width, height }
  return {
    value: id,
    label: brand + ' ' + name + (display ? ' · ' + display : ''),
    group: brand,
    detail: description(target),
    keywords: [type, id, width + 'x' + height, name.replaceAll(' ', '')].join(' '),
    ratio: aspect(target),
    target,
  }
}
const standards: Profile[] = formats.map((height) => ({
  value: 'ratio-' + height,
  label: '9:' + height,
  group: 'Standard aspect ratios',
  ratio: 9 / height,
}))

// This module belongs to the lazy Preview route. No phone list on Home.
let catalog: Profile[] | undefined
let loadingCatalog: Promise<Profile[]> | undefined
function loadModels() {
  // A second Preview mount must observe the same result while the request
  // is pending. Release rejected requests too, so Retry can fetch afresh.
  if (catalog) return Promise.resolve(catalog)
  return (loadingCatalog ??= fetchProfiles().finally(() => {
    loadingCatalog = undefined
  }))
}
async function fetchProfiles() {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch('./devices.json', { signal: controller.signal })
    if (!res.ok) throw Error('Device list unavailable')
    const entries: Model[] = await res.json()
    if (
      !Array.isArray(entries) ||
      !entries.length ||
      new Set(entries.map((m) => m.id)).size !== entries.length ||
      entries.some(
        (m) => !validSize(m) || m.ratio !== aspect(m) || !m.id || !m.name || !m.brand || !m.source,
      )
    )
      throw Error('Invalid device list')
    return (catalog = entries.map(profile))
  } finally {
    window.clearTimeout(timer)
  }
}

export function useDevice(work: () => Dimensions) {
  const saved = read<Preference>('device', { id: 'auto', recent: [] })
  const id = ref(saved?.id || 'auto')
  const recent = ref(Array.isArray(saved?.recent) ? saved.recent.slice(0, 3) : [])
  const custom = shallowRef(validSize(saved?.custom) ? saved.custom : undefined)
  const auto = shallowRef(estimate())
  const models = shallowRef<Profile[]>(catalog ?? [])
  const failed = ref(false)
  const loading = ref(!catalog)
  const options = computed<Profile[]>(() => {
    const size = auto.value
    const list: Profile[] = [
      {
        value: 'auto',
        label: size ? 'My device — Recommended' : 'Recommended · 9:19.5',
        detail: size ? 'Estimated ' + description(size) : 'Choose a phone or enter its screen size',
        keywords: 'my device suggested default',
        ratio: size ? aspect(size) : standards[0].ratio,
        target: size,
      },
    ]
    if (custom.value) {
      list.push({
        value: 'custom',
        label: 'Custom · ' + pixels(custom.value),
        detail: description(custom.value),
        ratio: aspect(custom.value),
        target: custom.value,
      })
    }
    return [
      ...list,
      ...models.value,
      ...standards,
      {
        value: 'original',
        label: 'Original image ratio',
        detail: description(work()),
        group: 'Standard aspect ratios',
        ratio: aspect(work()),
      },
    ]
  })
  const selected = computed(
    () => options.value.find((o) => o.value === id.value) ?? options.value[0],
  )

  function choose(value: string, size?: Dimensions) {
    if (size && validSize(size)) custom.value = size
    if (!options.value.some((o) => o.value === value)) return
    track({ event: 'profile_selected', profile: value })
    id.value = value
    if (models.value.some((o) => o.value === value))
      recent.value = [value, ...recent.value.filter((previous) => previous !== value)].slice(0, 3)
    write('device', { id: value, recent: recent.value, custom: custom.value })
  }
  async function load() {
    loading.value = true
    failed.value = false
    try {
      models.value = await loadModels()
    } catch {
      failed.value = true
    } finally {
      loading.value = false
    }
  }
  function update() {
    const size = estimate()
    if (auto.value?.width !== size?.width || auto.value?.height !== size?.height) auto.value = size
  }
  function retry() {
    if (failed.value) void load()
  }
  onMounted(() => {
    if (!catalog) void load()
    window.addEventListener('resize', update)
    window.addEventListener('online', retry)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('resize', update)
    window.removeEventListener('online', retry)
  })
  const pending = computed(() => loading.value && selected.value.value !== id.value)
  return reactive({ selected, options, recent, custom, loading, pending, failed, choose, retry })
}
export type Device = ReturnType<typeof useDevice>
