<script lang="ts">
import { defineAsyncComponent } from 'vue'
import { enabled as desktopEnabled } from './desktop/channel'

// Keep the resolved component for Back so the router can focus the saved card immediately.
const DesktopSaved = desktopEnabled
  ? defineAsyncComponent(() => import('./desktop/DesktopSaved.vue'))
  : undefined
</script>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useRoute } from 'vue-router'
import {
  FolderPlus,
  Folder,
  Check,
  Heart,
  History,
  Trash2,
  Pencil,
  FolderInput,
  FolderMinus,
  Download,
  ArrowUpRight,
  Layers3,
} from '@lucide/vue'
import { available, status } from './desktop/channel'
import { useMixedWorks, isMobile } from './desktop/mixed'
import { savedFolders, removeSaved, useDesktopFavorites } from './desktop/favorites'
import { byId, collections } from './catalog'
import { library, known, libraryIds } from './library'
import { matchingRequests } from '../library'
import { degraded, useMediaEvents } from '../snapshot'
import { savedSeries, openFolders, log, clearLog } from './state'
import Grid from './Grid.vue'
import GalleryFilters from './GalleryFilters.vue'
import { choices, readFilters, writeFilters, filterLibrary, blank, type Filters } from './browse'
import { compact, useSearch } from './browseRoute'
import GallerySearch from './GallerySearch.vue'
import CollectionCard from './CollectionCard.vue'
import FolderEdit from './FolderEdit.vue'
import HistoryList from './HistoryList.vue'

defineOptions({ name: 'SavedLibrary' })
const { slugs } = useDesktopFavorites()
const mediaEvents = useMediaEvents()
const route = useRoute()
const parts = [
  ['all', 'Favorites', Heart],
  ['folders', 'Folders', Folder],
  ['series', 'Collections', Layers3],
  ['recent', 'Recently viewed', History],
  ['downloads', 'Downloads', Download],
] as const
const section = computed(() => parts.find(([id]) => id === route.query.view)?.[0])
const folder = computed(() =>
  savedFolders.value.find(
    (f) => f.id === (route.query.folder || (!section.value && route.query.view)),
  ),
)
const view = computed(() => (folder.value ? 'folder' : section.value || 'all'))
const folderLink = (id: string) => ({
  path: '/saved',
  query: parts.some(([key]) => id === key) ? { folder: id } : { view: id },
})
const tabs = ref<HTMLElement>()
const leftHint = ref(false)
const rightHint = ref(false)
function edges() {
  const box = tabs.value
  if (!box) return
  leftHint.value = box.scrollLeft > 1
  rightHint.value = box.scrollLeft + box.clientWidth < box.scrollWidth - 1
}
function reveal(link?: HTMLElement | null, smooth = false) {
  const box = tabs.value
  const item = link || box?.querySelector<HTMLElement>('.active')
  if (!box || !item) return
  const a = box.getBoundingClientRect(),
    b = item.getBoundingClientRect()
  const dx = b.left < a.left + 23 ? b.left - a.left - 23 : Math.max(0, b.right - a.right + 23)
  if (dx)
    box.scrollBy({
      left: dx,
      behavior:
        smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
    })
  edges()
}
function moveTab(e: KeyboardEvent) {
  if (!tabs.value || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const links = Array.from(tabs.value.querySelectorAll('a'))
  const index = links.indexOf(e.target as HTMLAnchorElement)
  if (index < 0) return
  const n = {
    ArrowRight: index + 1,
    ArrowLeft: index - 1,
    Home: 0,
    End: links.length - 1,
  }[e.key]
  if (n === undefined) return
  e.preventDefault()
  const link = links[(n + links.length) % links.length]
  link.focus({ preventScroll: true })
}
watch(view, () => nextTick(() => reveal(null, true)))
onMounted(async () => {
  reveal()
  await document.fonts.ready
  reveal()
})
useResizeObserver(tabs, () => reveal())
const { search: q, change: searchLibrary, update } = useSearch()
const query = computed(() => q.value.trim().toLowerCase())
const folders = computed(() =>
  savedFolders.value.filter((f) => f.name.toLowerCase().includes(query.value)),
)
const list = computed(() =>
  collections.filter(
    (c) => savedSeries.value.includes(c.id) && c.title.toLowerCase().includes(query.value),
  ),
)
const hiddenSeries = computed(
  () => savedSeries.value.filter((id) => !collections.some((c) => c.id === id)).length,
)
const history = computed(() => view.value === 'recent' || view.value === 'downloads')
const ids = computed(() => libraryIds(folder.value?.id ?? (history.value ? view.value : '')))
const mobile = computed(() => [...new Set(ids.value)].filter((id) => known.has(id)).map(byId))
const browsing = computed(() => desktopEnabled && !history.value && view.value !== 'series')
const { pool, index } = useMixedWorks(mobile, folder, browsing)
const formats = computed(() => browsing.value && available.value && view.value !== 'folders')
const format = computed(() => {
  const value = route.query.format
  return formats.value && (value === 'mobile' || value === 'desktop') ? value : 'all'
})
const pending = computed(
  () => browsing.value && !!slugs.value.length && status.value === 'loading' && !index.value.size,
)
function folderThumb(id: number) {
  return known.has(id) ? byId(id).thumb : index.value.get(id)?.thumbnail
}
const formatPool = computed(() =>
  format.value === 'all'
    ? pool.value
    : pool.value.filter((w) => isMobile(w) === (format.value === 'mobile')),
)
const options = computed(() => choices(pool.value))
const shownOptions = computed(() =>
  format.value === 'all' ? options.value : choices(formatPool.value),
)
const filters = computed(() =>
  view.value === 'downloads' ? blank() : readFilters(route.query, options.value),
)
const matches = computed(() => filterLibrary(pool.value, q.value, filters.value))
const portraits = computed(() => matches.value.filter(isMobile))
const landscapes = computed(() => matches.value.filter((w) => !isMobile(w)))
const items = computed(() =>
  format.value === 'mobile'
    ? portraits.value
    : format.value === 'desktop'
      ? landscapes.value
      : matches.value,
)
const counts = computed(
  () =>
    [
      ['all', 'All', matches.value.length],
      ['mobile', 'Mobile', portraits.value.length],
      ['desktop', 'Desktop', landscapes.value.length],
    ] as const,
)
function switchFormat(value: string) {
  leave()
  void update({ format: value === 'all' ? undefined : value })
}
const rows = computed(() => matchingRequests(log.value, items.value))
const refinements = computed(() => {
  const { theme, hair, light, palette } = filters.value
  return [theme, hair, light, ...palette].filter(Boolean)
})
// A search with no matches still needs the controls for its original format.
const filterable = computed(
  () => !['folders', 'series', 'downloads'].includes(view.value) && formatPool.value.length > 0,
)
watch(
  () => route.query.panel === 'filters' && !filterable.value && !pending.value,
  (emptyPanel) => {
    if (emptyPanel) void update({ panel: undefined }, true)
  },
  { immediate: true },
)
function apply(next: Filters, replacePanel = false) {
  leave()
  void update({ ...writeFilters(next), panel: undefined }, replacePanel)
}
const missing = computed(() =>
  (view.value === 'downloads' ? log.value.map((x) => x.id) : ids.value).filter(
    (id) => !known.has(id),
  ),
)
const unavailable = computed(
  () =>
    !pool.value.length &&
    missing.value.length &&
    view.value !== 'folders' &&
    view.value !== 'series',
)
const selecting = ref(false)
const selection = ref<number[]>([])
const edit = ref<InstanceType<typeof FolderEdit>>()
function leave() {
  selecting.value = false
  selection.value = []
}
function select(id: number) {
  selection.value = selection.value.includes(id)
    ? selection.value.filter((n) => n !== id)
    : [...selection.value, id]
}
const allSelected = computed(
  () => items.value.length > 0 && selection.value.length === items.value.length,
)
function selectAll() {
  selection.value = allSelected.value ? [] : items.value.map((w) => w.id)
}
function act(action: string) {
  const ids = [...selection.value]
  const f = folder.value
  if (action === 'file' || action === 'move')
    return openFolders(ids, action === 'move' ? f?.id : '', leave)
  if (action === 'remove') removeSaved(ids)
  if (action === 'unfile' && f) removeSaved(ids, f.id)
  leave()
}
function clear(unavailable = false) {
  if (history.value) clearLog(view.value === 'recent' ? 'recent' : 'downloads', unavailable)
  else if (folder.value)
    library.edit({ kind: 'remove', id: folder.value.id, ids: missing.value }, 'Removed from folder')
  else if (unavailable) library.remove(missing.value)
}
watch([view, () => folder.value?.id, () => library.scopeKey], leave)
watch([q, format], leave)
// Back, Forward or another tab can change the result set without invoking apply().
watch(() => items.value.map((w) => w.id).join(','), leave)
const empty = computed(() =>
  query.value || refinements.value.length
    ? 'No matches'
    : format.value !== 'all'
      ? 'No ' + format.value + ' wallpapers saved'
      : folder.value
        ? 'This folder is empty'
        : (
            {
              all: 'Your favorites will appear here',
              folders: 'Make your first folder',
              series: hiddenSeries.value
                ? 'Saved collections are temporarily unavailable'
                : 'No collections saved yet',
              recent: 'No recent views',
              downloads: 'No downloads yet',
            } as Record<string, string>
          )[view.value],
)
const hasResults = computed(() =>
  view.value === 'downloads'
    ? rows.value.length
    : view.value === 'series'
      ? list.value.length
      : view.value === 'folders'
        ? folders.value.length
        : items.value.length,
)
</script>
<template>
  <section class="wrap library" :class="{ uncropped: formats && format === 'mobile' }">
    <div class="spread">
      <h1>Saved</h1>
      <RouterLink v-if="library.viewer" class="plain library-owner" to="/account">
        <span>{{
          library.viewer.session.viewer?.username || 'Guest library'
        }}</span><ArrowUpRight />
      </RouterLink>
      <span v-else-if="!library.temporary" class="library-owner">Saved on this device</span>
    </div>
    <nav
      ref="tabs"
      aria-label="Saved sections"
      class="parts"
      :class="{ leftHint, rightHint }"
      @scroll.passive="edges"
      @keydown="moveTab"
      @focusin="reveal($event.target as HTMLElement, true)"
    >
      <RouterLink
        v-for="[id, title, icon] in parts"
        :key="id"
        v-slot="{ href, navigate }"
        :to="id === 'all' ? '/saved' : '/saved?view=' + id"
        custom
        ><a
          :href="href"
          :aria-current="id === (folder ? 'folders' : view) ? 'page' : undefined"
          :class="{ active: id === (folder ? 'folders' : view) }"
          class="plain"
          @click="navigate"
          ><component :is="icon" />{{ title }}</a
        ></RouterLink
      >
    </nav>
    <div v-if="folder" class="spread">
      <h2>{{ folder.name }}</h2>
      <div class="actions">
        <button class="plain" @click="edit?.show(folder)"><Pencil />Rename</button>
        <button class="plain" @click="edit?.show(folder, true)"><Trash2 />Delete folder</button>
      </div>
    </div>
    <div class="spread filter" :class="{ mixedTools: formats }">
      <GallerySearch :model-value="q" label="Search library" @update:model-value="searchLibrary" />
      <div v-if="!formats || !folder" class="actions">
        <span v-if="view === 'downloads'" aria-live="polite" class="count"
          >{{ rows.length }} {{ rows.length === 1 ? 'request' : 'requests' }}</span
        >
        <button
          v-if="view === 'folders' || view === 'all'"
          class="button"
          aria-label="New folder"
          title="New folder"
          @click="edit?.show()"
        >
          <FolderPlus /><span>New folder</span>
        </button>
        <button v-if="history && pool.length" class="plain" @click="clear()">
          <Trash2 />Clear history
        </button>
      </div>
      <div v-if="formats" class="formats moon-segments" role="group" aria-label="Format">
        <button
          v-for="[key, name, count] in counts"
          :key="key"
          :data-format="key"
          :aria-pressed="format === key"
          @click="switchFormat(key)"
        >
          {{ name }} <span>{{ count }}</span>
        </button>
      </div>
    </div>
    <div v-if="filterable || refinements.length" class="refine">
      <GalleryFilters
        v-if="filterable"
        :filter="filters"
        :options="shownOptions"
        :pool="formatPool"
        :query="q"
        :selecting="selecting"
        :selection-label="selecting ? 'Cancel' : 'Select'"
        @select="selecting ? leave() : (selecting = true)"
        @apply="apply"
      />
      <div v-if="refinements.length" class="actions applied">
        <span>{{ refinements.join(' · ') }}</span>
        <button class="plain" @click="apply(blank(filters.sort))">Clear filters</button>
      </div>
    </div>
    <div v-if="view === 'series' && hiddenSeries" class="spread missing" role="status">
      <span
        >{{ hiddenSeries }} unavailable {{ hiddenSeries === 1 ? 'collection' : 'collections' }} ·
        Still saved</span
      >
    </div>
    <div
      v-if="missing.length && !['folders', 'series'].includes(view)"
      class="spread missing"
      role="status"
    >
      <span
        >{{ missing.length }} unavailable{{
          view === 'downloads' ? (missing.length === 1 ? ' request' : ' requests') : ''
        }}
        <template v-if="view === 'downloads' && !unavailable">
          · Clear history keeps unavailable requests.</template
        ></span
      >
      <button v-if="!degraded || history" class="plain" @click="clear(true)">
        Clear unavailable
      </button>
    </div>
    <div v-if="selecting" class="actions pick">
      <button class="plain" :disabled="!items.length" @click="selectAll">
        <Check />{{ allSelected ? 'Deselect all' : 'Select all' }}
      </button>
      <span aria-live="polite">{{ selection.length }} selected</span>
      <button class="button primary" :disabled="!selection.length" @click="act('file')">
        <FolderPlus />Add to folder
      </button>
      <template v-if="folder">
        <button class="button" :disabled="!selection.length" @click="act('move')">
          <FolderInput />Move
        </button>
        <button class="plain" :disabled="!selection.length" @click="act('unfile')">
          <FolderMinus />Unfile
        </button>
      </template>
      <button v-if="!history" class="plain" :disabled="!selection.length" @click="act('remove')">
        <Trash2 />Remove
      </button>
    </div>
    <h2 v-if="hasResults && !folder && view !== 'series'" class="visually-hidden">
      {{ parts.find((p) => p[0] === view)?.[1] }}
    </h2>
    <div v-if="pending" class="blank" role="status">Loading favorites…</div>
    <div v-else-if="unavailable" class="blank empty" role="status">
      <h2>
        {{
          view === 'downloads'
            ? 'History stays here until cleared'
            : 'These wallpapers are temporarily unavailable.'
        }}
      </h2>
      <p>Unavailable wallpapers can reappear if republished.</p>
    </div>
    <div v-else-if="!hasResults" class="blank empty" role="status">
      <Folder v-if="view === 'folders' || folder" /><Heart v-else />
      <h2>{{ empty }}</h2>
      <button v-if="query" class="button" @click="searchLibrary('')">Clear search</button>
      <RouterLink v-else-if="format === 'desktop'" class="button primary" to="/desktop"
        >Explore Desktop</RouterLink
      >
      <RouterLink v-else-if="folder" class="button primary" to="/saved"
        >Choose from favorites</RouterLink
      >
      <button v-else-if="view === 'folders'" class="button primary" @click="edit?.show()">
        Create folder
      </button>
      <RouterLink v-else-if="view === 'series'" class="button primary" to="/collections"
        >Explore collections</RouterLink
      >
      <RouterLink v-else class="button primary" to="/gallery">Explore the gallery</RouterLink>
    </div>
    <div v-else-if="view === 'folders'" class="folders">
      <RouterLink v-for="f in folders" :key="f.id" :to="folderLink(f.id)" class="spread">
        <span class="inline"
          ><img
            v-if="folderThumb(f.ids[0])"
            :src="folderThumb(f.ids[0])"
            v-bind="mediaEvents"
            alt=""
          /><Folder v-else />{{ f.name }}</span
        >
        <span class="inline">{{ f.ids.length }} <ArrowUpRight /></span>
      </RouterLink>
    </div>
    <div v-else-if="view === 'series'" class="series">
      <CollectionCard v-for="c in list" :key="c.id" :collection="c" />
    </div>
    <div v-else-if="view === 'downloads'" class="request-log">
      <HistoryList :items="portraits" :rows="rows" />
    </div>
    <DesktopSaved
      v-else-if="DesktopSaved && formats && format !== 'mobile'"
      :items="items"
      :selection="selection"
      :selectable="selecting"
      :landscape="format === 'desktop'"
      @toggle="select"
    />
    <Grid
      v-else-if="portraits.length"
      :compact="compact"
      :items="portraits"
      :selection="selection"
      :selectable="selecting"
      @toggle="select"
    />
    <FolderEdit ref="edit" />
  </section>
</template>
<style scoped>
.applied {
  color: var(--faint);
  font-size: var(--size-label);
  flex-wrap: wrap;
  justify-content: flex-start;
}
.applied button {
  color: var(--ink);
}
.formats {
  width: fit-content;
  max-width: 100%;
  margin-left: auto;
}
.formats button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding-inline: clamp(5px, 1.4vw, 20px);
}
.formats span {
  font-size: var(--size-numerals);
  font-variant-numeric: tabular-nums;
  font-weight: 520;
}
@media (max-width: 359px) {
  .formats button {
    padding-inline: 2px;
    gap: 3px;
  }
  .formats span {
    font-size: 12px;
  }
}
@media (max-width: 980px) {
  .mixedTools .formats {
    width: 100%;
    margin-left: 0;
  }
  .mixedTools .formats button {
    flex: 1 1 auto;
  }
  .filter.mixedTools > :first-child {
    flex: 1;
    min-width: 0;
  }
  .filter.mixedTools .actions button {
    width: 44px;
    padding: 0;
  }
  .mixedTools .actions span {
    display: none;
  }
}
@media (max-width: 430px) {
  .filter.mixedTools {
    margin-bottom: 12px;
  }
}
.uncropped :deep(.portrait img) {
  object-fit: contain;
  object-position: center;
  transform: none;
}
.missing {
  margin-bottom: 20px;
}
span.library-owner {
  color: var(--faint);
  font-size: 15px;
}
.library-owner {
  min-width: 0;
  max-width: 100%;
  text-align: left;
}
.library-owner span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.library-owner svg {
  flex: none;
}
.library {
  max-width: 1540px;
}
.parts {
  display: flex;
  flex-wrap: nowrap;
  white-space: nowrap;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  mask-image: linear-gradient(
    90deg,
    var(--edge-left, #000),
    #000 21px,
    #000 calc(100% - 21px),
    var(--edge-right, #000)
  );
  column-gap: clamp(14px, 2.1vw, 36px);
  row-gap: 2px;
  margin-block: 24px;
  border-bottom: 1px solid var(--line);
}
.parts.leftHint {
  --edge-left: transparent;
}
.parts.rightHint {
  --edge-right: transparent;
}
.parts a {
  flex: none;
  outline-offset: -3px;
  padding: 9px 0 15px;
  gap: 7px;
}
.parts a.active {
  color: var(--ink);
  box-shadow: inset 0 -2px var(--ink);
}
.count {
  font-size: 14px;
  color: var(--faint);
}
.filter .actions > button {
  min-height: 46px;
  border-radius: var(--radius-button);
}
@media (max-width: 799px) {
  .filter .actions > button {
    min-height: 44px;
  }
}
.refine {
  margin-bottom: 20px;
}
.filter {
  margin: 24px auto 14px;
}
.blank {
  min-height: 38svh;
}
.filter > :first-child {
  width: min(100%, 385px);
}
.pick {
  position: sticky;
  z-index: 5;
  top: env(safe-area-inset-top);
  background: #0b0f19f7;
  border-block: 1px solid var(--line);
  margin: 12px auto 26px;
  padding: 12px 0;
}
.folders,
.series {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 26px;
}
.folders a {
  padding: 16px 0;
  border-bottom: 1px solid var(--line);
  overflow-wrap: anywhere;
  min-height: 94px;
}
.folders .inline {
  font-size: 18px;
}
.folders img {
  width: 50px;
  height: 66px;
  object-fit: contain;
  border-radius: 4px 12px;
}
.folders svg {
  color: var(--ink);
}
@media (max-width: 820px) {
  .folders,
  .series {
    grid-template-columns: 1fr;
  }
  .parts a {
    padding: 0;
    font-size: 14px;
  }
  .parts {
    margin-block: 16px;
    justify-content: flex-start;
  }
  .parts svg {
    display: none;
  }
  .filter {
    margin: 14px auto 20px;
    gap: 12px;
  }
  .pick {
    gap: 4px 12px;
    padding: 4px 0;
    justify-content: start;
  }
  .pick .button,
  .pick .plain {
    font-size: 13px;
  }
  .pick .button {
    padding-inline: 10px;
  }
  .blank {
    padding-inline: 0;
  }
}
@media (max-height: 550px) {
  .pick {
    position: static;
  }
}
</style>
