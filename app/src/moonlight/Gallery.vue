<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { showDesktop as desktopAvailable } from './desktop/channel'
import { Monitor, FolderPlus, Heart, Search, X } from '@lucide/vue'
import { byId, works, type Collection } from './catalog'
import { library } from './library'
import { addSaved, openFolders } from './state'
import { compact, useSearch } from './browseRoute'
import {
  blank,
  choices,
  countWorks,
  filterWorks,
  readFilters,
  relatedCollection,
  writeFilters,
  type Filters,
} from './browse'
import GalleryFilters from './GalleryFilters.vue'
import GallerySearch from './GallerySearch.vue'
import Grid from './Grid.vue'

defineOptions({ name: 'ArtworkGallery' })
const props = defineProps<{ collection?: Collection }>()
const route = useRoute()
const { search, change, update } = useSearch()
const pool = computed(() => (props.collection ? props.collection.members.map(byId) : works))
const options = computed(() => {
  const available = choices(pool.value)
  if (props.collection) available.theme = []
  return available
})
const filter = computed(() => readFilters(route.query, options.value, !props.collection))
const results = computed(() =>
  filterWorks(pool.value, search.value, filter.value, Boolean(props.collection)),
)
const related = computed(() => (props.collection ? relatedCollection(props.collection) : []))
const applied = computed(() => {
  const { theme, light, hair, palette } = filter.value
  return [
    { key: 'theme', value: theme },
    { key: 'light', value: light },
    { key: 'hair', value: hair },
    ...palette.map((value) => ({ key: 'palette', value })),
  ].filter((item) => item.value)
})
const filtered = computed(() => search.value || applied.value.length)
const expanded = ref(false)
const showControls = computed(
  () =>
    !props.collection ||
    expanded.value ||
    Boolean(filtered.value) ||
    route.query.panel === 'filters',
)
function apply(next: Filters, replacePanel = false) {
  void update({ ...writeFilters(next), panel: undefined }, replacePanel)
}
function remove(key: string, value: string) {
  const next = { ...filter.value }
  if (key === 'palette') next.palette = next.palette.filter((c) => c !== value)
  else if (key === 'theme' || key === 'light' || key === 'hair') next[key] = ''
  apply(next)
}
function reset() {
  void update({ ...writeFilters(blank(filter.value.sort)), q: undefined })
}

const selecting = ref(false)
const selection = ref<number[]>([])
function fileSelection() {
  openFolders(selection.value, '', () => selectMode(false))
}
const all = computed(() => selection.value.length === results.value.length)
function toggle(id: number) {
  selection.value = selection.value.includes(id)
    ? selection.value.filter((n) => n !== id)
    : [...selection.value, id]
}
function selectMode(enter: boolean) {
  selecting.value = enter
  selection.value = []
}
function saveSelection() {
  if (addSaved(selection.value)) selectMode(false)
}
watch(
  () => library.scopeKey,
  () => selectMode(false),
)
watch(results, (list) => {
  if (!selection.value.length) return
  const allowed = new Set(list.map((w) => w.id))
  selection.value = selection.value.filter((id) => allowed.has(id))
})
watch(
  () => props.collection?.id,
  () => {
    selectMode(false)
    expanded.value = false
  },
)
</script>

<template>
  <div :class="collection ? 'within' : 'wrap'" @keydown.esc="selectMode(false)">
    <div class="heading">
      <h2 v-if="collection">Artworks</h2>
      <h1 v-else>Gallery</h1>
      <RouterLink
        v-if="!collection && desktopAvailable"
        id="desktop-entry"
        class="plain desktop-entry"
        to="/desktop"
        ><Monitor />Desktop<span> wallpapers</span></RouterLink
      >
      <button
        v-if="collection && !filtered"
        class="plain"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <component :is="expanded ? X : Search" />{{ expanded ? 'Hide filters' : 'Search & filter' }}
      </button>
      <GallerySearch
        v-if="showControls"
        :model-value="search"
        :label="collection ? 'Search this collection' : 'Search artworks or tags'"
        @update:model-value="change"
      />
    </div>
    <GalleryFilters
      v-if="showControls"
      :filter="filter"
      :options="options"
      :pool="pool"
      :query="search"
      :selecting="selecting"
      @apply="apply"
      @select="selectMode(!selecting)"
    />
    <div v-if="showControls" class="summary">
      <span role="status">{{ countWorks(results.length) }}</span>
      <button
        v-for="item in applied"
        :key="item.key + item.value"
        class="plain condition"
        :aria-label="'Remove ' + item.key + ' ' + item.value"
        @click="remove(item.key, item.value)"
      >
        {{ item.value }}<X />
      </button>
      <button v-if="filtered" class="plain reset" @click="reset"><X />Clear filters</button>
    </div>
    <div v-if="selecting" class="selection">
      <span role="status">{{ selection.length }} selected</span>
      <button
        class="plain"
        :disabled="!results.length"
        @click="selection = all ? [] : results.map((w) => w.id)"
      >
        {{ all && selection.length ? 'Deselect all' : 'Select all' }}
      </button>
      <button class="button" :disabled="!selection.length" @click="fileSelection">
        <FolderPlus />Folders
      </button>
      <button class="button primary" :disabled="!selection.length" @click="saveSelection">
        <Heart />Save
      </button>
      <button class="plain cancel" aria-label="Cancel selection" @click="selectMode(false)">
        <X />Cancel
      </button>
    </div>
    <h2 v-if="!collection && results.length" class="visually-hidden">Artworks</h2>
    <Grid
      v-if="results.length"
      :items="results"
      :compact="compact"
      :selection="selection"
      :selectable="selecting"
      @toggle="toggle"
    />
    <section v-else class="empty" role="status">
      <h2>{{ pool.length ? 'No artworks found' : 'No artworks yet' }}</h2>
      <button v-if="filtered" class="button" @click="reset">Show all artworks</button>
      <RouterLink v-else-if="collection" to="/gallery" class="button">Explore gallery</RouterLink>
    </section>
    <section v-if="related.length && !filtered && !selecting" class="related">
      <h2>Related artworks</h2>
      <Grid :items="related" />
    </section>
  </div>
</template>

<style scoped>
.desktop-entry {
  display: none;
}
@media (max-width: 740px) {
  .desktop-entry {
    display: inline-flex;
    color: var(--ink);
    gap: 0;
    white-space: pre;
  }
  .desktop-entry svg {
    margin-right: 7px;
  }
}
@media (max-width: 375px) {
  .desktop-entry span {
    display: none;
  }
}

.heading,
.summary,
.selection {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.heading {
  justify-content: space-between;
  margin-bottom: clamp(22px, 3vw, 54px);
}
.within .heading {
  margin-bottom: 20px;
}
.summary {
  gap: 0 20px;
  margin: 8px 0 12px;
  color: var(--faint);
  font-size: 15px;
  min-height: 44px;
}
.summary span,
.selection span {
  font-variant-numeric: tabular-nums;
}
.condition {
  color: var(--ink);
  gap: 4px;
}
.condition svg {
  width: 16px;
}
.reset {
  margin-left: auto;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 20px;
  text-align: center;
  padding: clamp(48px, 12vh, 168px) 0;
}
.selection {
  position: sticky;
  z-index: 4;
  top: env(safe-area-inset-top);
  background: var(--base);
  padding: 10px 0;
  margin: 0 0 18px;
  font-size: 15px;
}
.selection span {
  margin-right: auto;
}
.related {
  margin-top: clamp(52px, 6vw, 104px);
}
.related h2 {
  margin-bottom: 28px;
}
@media (max-width: 740px) {
  .summary {
    gap: 0 12px;
    font-size: 14px;
  }
  .selection {
    gap: 4px 12px;
    padding: 4px 0 10px;
  }
  .selection .cancel {
    order: -1;
  }
  .selection span {
    order: -2;
    margin-right: 0;
  }
  .selection .button {
    padding-inline: 10px;
    gap: 6px;
    flex: 1;
  }
  .selection .plain:first-of-type {
    margin-left: auto;
    order: -1;
  }
  .selection span {
    flex-basis: calc(100% - 180px);
  }
}
@media (max-width: 370px) and (max-height: 600px) {
  .wrap {
    padding-top: 12px;
  }
  .heading {
    gap: 10px;
    margin-bottom: 12px;
  }
  .summary {
    margin: 4px 0;
  }
  .summary:not(:has(button)) {
    min-height: 36px;
  }
}
</style>
