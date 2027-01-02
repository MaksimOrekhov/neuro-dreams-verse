<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Grid2X2, Grid3X3, Monitor, SlidersHorizontal, X } from '@lucide/vue'
import { desktop, refreshDesktop, searchRequest, status } from './channel'
import { collection, featured, type Artwork } from './collection'
import { useSearch } from '../browseRoute'
import { useBrowsePage } from '../browsePage'
import { sortOptions } from '../browse'
import MoonSelect from '../MoonSelect.vue'
import { asOptions } from '../moonOptions'
import GallerySearch from '../GallerySearch.vue'
import DesktopViewer from './DesktopViewer.vue'
import DesktopHero from './DesktopHero.vue'

const route = useRoute()
const router = useRouter()
const { search, change, update } = useSearch()
const items = computed(() => (desktop.value ? collection(desktop.value) : []))
const slides = computed(() => featured(items.value))
const compact = computed(() => route.query.layout === 'compact')
const options = computed(() => {
  const values = (get: (w: Artwork) => string[]) => Array.from(new Set(items.value.flatMap(get)))
  return {
    theme: values((w) => [w.theme, ...w.topics]),
    resolution: values((w) => w.resolutions),
    color: values((w) => w.colors).sort(),
    ratio: values((w) => [w.ratio]),
  }
})
const labels = { theme: 'Theme', resolution: 'Resolution', color: 'Color', ratio: 'Ratio' }
const order = computed(
  () => sortOptions.find((item) => item.value === route.query.sort)?.value ?? 'newest',
)
const filters = computed(() => {
  const read = (key: keyof typeof labels) =>
    options.value[key].find((value) => value === route.query[key])
  return {
    theme: read('theme'),
    resolution: read('resolution'),
    color: read('color'),
    ratio: read('ratio'),
  }
})
const count = computed(
  () => Object.values(filters.value).filter(Boolean).length + Number(!!search.value),
)
const expanded = ref(!!route.query.q || Object.keys(labels).some((key) => !!route.query[key]))
watch(searchRequest, async () => {
  if (viewing.value) await update({ view: undefined }, true)
  expanded.value = true
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('.desktop-panel input')
  input?.focus()
  input?.select()
  input?.scrollIntoView({ block: 'center' })
})
const results = computed(() => {
  const { theme, resolution, color, ratio } = filters.value
  const phrase = search.value.trim().toLowerCase()
  const list = items.value.filter(
    (w) =>
      (!theme || theme === w.theme || w.topics.includes(theme)) &&
      (!resolution || w.resolutions.includes(resolution)) &&
      (!color || w.colors.some((c) => c === color)) &&
      (!ratio || ratio === w.ratio) &&
      (!phrase || w.text.includes(phrase)),
  )
  switch (order.value) {
    case 'oldest':
      return list.reverse()
    case 'name-a-z':
      return list.sort((a, b) => a.title.localeCompare(b.title, 'en'))
    case 'name-z-a':
      return list.sort((a, b) => b.title.localeCompare(a.title, 'en'))
  }
  // Defer only the opening cover, never the active slide.
  if (!count.value && list.length > 1) {
    const cover = list.findIndex((w) => w.id === slides.value[0]?.id)
    if (cover >= 0) {
      const [opening] = list.splice(cover, 1)
      list.splice(5, 0, opening)
    }
  }
  return list
})
const { page, limit, showMore } = useBrowsePage(() => results.value, 48, 'desktop-')
function clear() {
  void update({
    q: undefined,
    theme: undefined,
    resolution: undefined,
    color: undefined,
    ratio: undefined,
  })
}
const viewing = computed(() => typeof route.query.view === 'string')
const selected = computed(() => items.value.find((item) => item.slug === route.query.view))
// Back and Forward can reuse this component for different originating lists.
const source = shallowRef<{ desktopSaved?: string[]; desktopHero?: boolean }>({})
watch(
  () => route.fullPath,
  () => {
    source.value = history.state ?? {}
  },
  { immediate: true },
)
const fromSaved = computed(() => Array.isArray(source.value.desktopSaved))
const sequence = computed(() => {
  const savedSlugs = source.value.desktopSaved
  if (Array.isArray(savedSlugs)) {
    const index = new Map(items.value.map((w) => [w.slug, w]))
    return savedSlugs.flatMap((slug) => index.get(slug) ?? [])
  }
  if (source.value.desktopHero) return slides.value
  return results.value.some((w) => w.slug === route.query.view) ? results.value : items.value
})
const position = computed(() => sequence.value.findIndex((w) => w.slug === route.query.view))
function step(by: number) {
  const size = sequence.value.length
  if (size < 2) return
  const next = sequence.value[(position.value + by + size) % size]
  void update({ view: next.slug }, true)
}
let origin: HTMLElement | null = null
let scroll = 0
function open(item: Artwork, hero = false) {
  origin = hero
    ? document.querySelector('.command .primary')
    : document.getElementById('desktop-' + item.id)
  scroll = window.scrollY
  void router.push({
    path: route.path,
    query: { ...route.query, view: item.slug },
    state: { fromDesktop: true, desktopHero: hero },
  })
}
function close() {
  if (history.state?.fromDesktop || fromSaved.value) router.back()
  else void update({ view: undefined }, true)
}
watch(viewing, async (show) => {
  await nextTick()
  if (route.name !== 'desktop') return
  if (!show) origin?.focus({ preventScroll: true })
  window.scrollTo({ top: show ? 0 : scroll, behavior: 'instant' })
})
watch(
  selected,
  (work) => {
    if (route.name === 'desktop')
      document.title = (work?.title ?? 'Desktop') + ' · NeuroDreamsVerse'
  },
  { immediate: true, flush: 'post' },
)
void refreshDesktop(true)
</script>
<template>
  <DesktopViewer
    v-if="selected"
    :work="selected"
    :total="sequence.length"
    :position="position"
    :from-saved="fromSaved"
    @step="step"
    @close="close"
  />
  <div v-else-if="viewing && (status === 'ready' || status === 'empty')" class="blank">
    <h1>Artwork unavailable</h1>
    <p>This wallpaper is no longer in the desktop collection.</p>
    <button class="button" @click="close">Back to {{ fromSaved ? 'Saved' : 'Desktop' }}</button>
  </div>
  <div v-show="!viewing || (!items.length && status !== 'empty')" class="desktop-page">
    <template v-if="items.length">
      <RouterLink class="plain return" to="/gallery"><ArrowLeft />Gallery</RouterLink>
      <DesktopHero :slides="slides" :suspended="viewing" @open="open($event, true)" />
      <section class="wrap catalog" aria-labelledby="desktop-title">
        <div v-if="desktop?.stale" class="inline" role="status">
          Showing a saved catalog.
          <button class="plain" @click="refreshDesktop(true)">Retry</button>
        </div>
        <div class="bar">
          <h2 id="desktop-title">All <em>wallpapers</em></h2>
          <div class="controls">
            <button
              class="button"
              aria-controls="desktop-filters"
              :aria-expanded="expanded"
              @click="expanded = !expanded"
            >
              <SlidersHorizontal />Filters{{ count ? ' · ' + count : '' }}
            </button>
            <MoonSelect
              label="Sort wallpapers"
              :model-value="order"
              :options="sortOptions"
              @update:model-value="update({ sort: $event === 'newest' ? undefined : $event })"
            />
            <button
              class="button density"
              aria-label="Compact layout"
              :aria-pressed="compact"
              @click="update({ layout: compact ? undefined : 'compact' })"
            >
              <component :is="compact ? Grid2X2 : Grid3X3" />
            </button>
          </div>
        </div>
        <div v-show="expanded" id="desktop-filters" class="desktop-panel">
          <GallerySearch
            label="Search desktop wallpapers"
            :model-value="search"
            @update:model-value="change"
          />
          <label v-for="(label, key) in labels" :key="key">
            {{ label }}
            <MoonSelect
              :label="label"
              :model-value="filters[key] ?? ''"
              :options="[{ value: '', label: 'All' }, ...asOptions(options[key])]"
              :sheet="options[key].length > 5"
              @update:model-value="update({ [key]: $event || undefined })"
            />
          </label>
        </div>
        <div v-if="count" class="summary">
          <span role="status"
            >{{ results.length }} {{ results.length === 1 ? 'wallpaper' : 'wallpapers' }}</span
          >
          <button class="plain" @click="clear">Clear filters <X /></button>
        </div>
        <div v-if="!results.length" class="blank">
          <h3>No matching wallpapers</h3>
          <button class="button" @click="clear">Show all</button>
        </div>
        <div v-else class="landscapes" :class="{ compact }">
          <button
            v-for="art in page"
            :id="'desktop-' + art.id"
            :key="art.id"
            class="tile"
            @click="open(art)"
          >
            <img loading="lazy" decoding="async" :src="art.thumbnail" :alt="art.alt" />
            <span class="legend"
              ><span>{{ art.title }}</span
              ><small
                ><Monitor />{{ art.dimensions
                }}<span v-if="art.resolutions.includes('4K')"> · 4K</span></small
              ></span
            >
          </button>
        </div>
        <button v-if="results.length > limit" class="button more" @click="showMore">
          Show more
        </button>
      </section>
    </template>
    <div v-else class="blank">
      <Monitor />
      <h1>Desktop wallpapers</h1>
      <template v-if="status === 'error'"
        ><p role="alert">Couldn’t load the desktop catalog.</p>
        <button class="button" @click="refreshDesktop(true)">Try again</button></template
      >
      <p v-else role="status">
        {{
          status === 'empty' ? 'The first desktop release will appear here.' : 'Loading wallpapers…'
        }}
      </p>
      <RouterLink class="plain" to="/gallery"><ArrowLeft />Back to Gallery</RouterLink>
    </div>
  </div>
</template>
<style scoped>
@media (prefers-reduced-motion: no-preference) {
  em {
    transition: color 0.65s ease;
  }
}
.desktop-page {
  background: radial-gradient(
    ellipse 75% 570px at 60% 0,
    color-mix(in srgb, var(--light) 17%, transparent),
    transparent
  );
}
.return {
  display: none;
  color: var(--ink);
}
.catalog {
  padding-top: 26px;
}
.bar,
.controls,
.summary {
  display: flex;
  align-items: center;
  gap: 12px;
}
.bar,
.summary {
  justify-content: space-between;
}
.bar {
  margin-bottom: 26px;
  flex-wrap: wrap;
}
h2 {
  font-size: clamp(34px, 3.55vw, 66px);
}
em,
.summary button {
  color: var(--ink);
}
.controls .button {
  min-height: 46px;
  min-width: 46px;
}
.controls .moon-select {
  width: 144px;
}
@media (max-width: 799px) {
  .controls .button {
    min-height: var(--target);
    min-width: var(--target);
    font-size: 14px;
  }
}
.controls .density {
  padding: 0;
}
.controls button[aria-pressed='true'],
.controls .button[aria-expanded='true'] {
  color: var(--ink);
  border-color: var(--ink);
}
.desktop-panel {
  display: grid;
  grid-template-columns: minmax(210px, 2fr) repeat(4, minmax(110px, 1fr));
  gap: 14px;
  align-items: end;
  margin-bottom: 20px;
}
.desktop-panel :deep(.field) {
  width: 100%;
}
label {
  display: grid;
  gap: 5px;
  color: var(--faint);
  font-size: 14px;
}
label .moon-select {
  width: 100%;
}
@media (min-width: 851px) and (max-width: 1160px) {
  .desktop-panel {
    --moon-inset: 8px;
    --moon-gap: 4px;
  }
}
.summary {
  margin-bottom: 14px;
  color: var(--faint);
}
.landscapes {
  display: grid;
  grid-template-columns: repeat(var(--columns, 1), minmax(0, 1fr));
  gap: 30px clamp(18px, 2vw, 40px);
}
.tile {
  text-align: left;
  align-self: start;
  border-radius: 12px;
  min-width: 0;
}
.tile img {
  display: block;
  width: 100%;
  aspect-ratio: 16/9;
  border: 1px solid var(--line);
  border-radius: 3% 12%;
  background: var(--surface);
  transition: border-color 0.2s;
}
.tile:hover img,
.tile:focus-visible img {
  border-color: var(--ink);
}
.legend {
  display: grid;
  gap: 7px;
  margin-top: 12px;
  overflow-wrap: anywhere;
}
.legend > span {
  font: var(--weight-title) var(--size-card)/1.06 var(--type-title);
  letter-spacing: var(--tracking-title);
}
small {
  font-size: 14px;
  color: var(--faint);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
small svg {
  width: 15px;
  height: 15px;
}
.more {
  display: flex;
  margin: 36px auto 0;
}
@media (min-width: 741px) {
  .landscapes {
    --columns: 2;
  }
  .compact {
    --columns: 3;
  }
}
@media (min-width: 1001px) {
  .landscapes {
    --columns: 3;
  }
  .compact {
    --columns: 4;
  }
}
@media (min-width: 1800px) {
  .landscapes {
    --columns: 4;
  }
  .compact {
    --columns: 5;
  }
}
@media (max-width: 850px) {
  .desktop-panel {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .desktop-panel :deep(.field) {
    grid-column: 1/-1;
  }
}
@media (max-width: 740px) {
  .return {
    display: inline-flex;
    margin-left: var(--pad);
  }
  .catalog {
    padding-top: 32px;
  }
  .controls {
    width: 100%;
    gap: 8px;
  }
  .controls .button:not(.density) {
    padding-inline: 10px;
    gap: 6px;
  }
  .controls .moon-select {
    flex: 1;
    --moon-inset: 8px;
    --moon-gap: 4px;
  }
  .bar {
    margin-bottom: 18px;
  }
  .landscapes {
    gap: 22px;
  }
  .compact .tile {
    display: grid;
    align-items: center;
    grid-template-columns: 43% 1fr;
    gap: 14px;
  }
  .compact .legend {
    margin-top: 0;
  }
  .compact small {
    font-size: 12px;
  }
  .compact small svg {
    display: none;
  }
}
</style>
