<script setup lang="ts">
import { track } from '../analytics/events'
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { Grid2X2, Grid3X3, SlidersHorizontal, SquareCheck, X } from '@lucide/vue'
import type { Searchable } from './browse'
import { blank, colors, countWorks, filterWorks, sorts, type Filters, type Options } from './browse'
import { compact } from './browseRoute'
import { usePanel } from './browsePanel'
import MoonSelect from './MoonSelect.vue'
import { asOptions } from './moonOptions'
import GalleryColors from './GalleryColors.vue'

const props = defineProps<{
  filter: Filters
  options: Options
  pool: Searchable[]
  query: string
  selecting: boolean
  selectionLabel?: string
}>()
const emit = defineEmits<{ apply: [filter: Filters, replacePanel?: boolean]; select: [] }>()
const labels = { theme: 'Theme', light: 'Lighting', hair: 'Hair' }
const any = { theme: 'All themes', light: 'All lighting', hair: 'All hair' }
const dropdowns = computed(() =>
  (['theme', 'light', 'hair'] as const).filter((key) => props.options[key].length),
)
const small = useMediaQuery('(max-width: 799px)')
const orders = Object.entries(sorts).map(([value, label]) => ({ value, label }))
function choices(key: keyof typeof labels) {
  return [{ value: '', label: any[key] }, ...asOptions(props.options[key])]
}

const draft = ref(blank())
// A palette is a set of alternatives. Count each one against all other criteria.
const counts = computed(() => {
  const filter = small.value ? draft.value : props.filter
  const pool = filterWorks(props.pool, props.query, { ...filter, palette: [] })
  const totals: Record<string, number> = {}
  for (const work of pool) {
    for (const color of work.palette) totals[color] = (totals[color] ?? 0) + 1
  }
  return totals
})
const colorOptions = computed(() =>
  props.options.palette.map((label) => {
    const n = counts.value[label] ?? 0
    return {
      label,
      value: label,
      color: colors[label],
      description: n === 1 ? '1 matching wallpaper' : n + ' matching wallpapers',
    }
  }),
)
const { dialog, open, close, opened, drag } = usePanel('filters', () => {
  draft.value = { ...props.filter, palette: [...props.filter.palette] }
})
const total = computed(() => filterWorks(props.pool, props.query, draft.value).length)
watch(small, (mobile) => {
  if (!mobile && opened.value) close()
})
function pick(key: keyof Filters, value: string | string[]) {
  track({ event: 'filter_changed', filter: key })
  emit('apply', { ...props.filter, [key]: value })
}
function openFilters(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  button.focus({ preventScroll: true })
  open()
}
function apply() {
  if (JSON.stringify(draft.value) === JSON.stringify(props.filter)) close()
  else {
    for (const key of Object.keys(draft.value) as (keyof Filters)[])
      if (JSON.stringify(props.filter[key]) !== JSON.stringify(draft.value[key]))
        track({ event: 'filter_changed', filter: key })
    emit('apply', draft.value, true)
  }
}
</script>

<template>
  <div class="filters">
    <button
      v-if="small"
      class="button"
      aria-haspopup="dialog"
      data-act="filter"
      @click="openFilters"
    >
      <SlidersHorizontal />Filters
    </button>
    <template v-else>
      <MoonSelect
        v-for="key in dropdowns"
        :key="key"
        :model-value="filter[key]"
        :placeholder="filter[key]"
        :options="choices(key)"
        :label="labels[key]"
        :data-act="key === 'theme' ? 'filter' : key"
        @update:model-value="pick(key, $event)"
      />
      <MoonSelect
        v-if="options.palette.length"
        label="Colors"
        placeholder="All colors"
        data-act="colors"
        :model-value="filter.palette"
        :options="colorOptions"
        @update:model-value="pick('palette', $event)"
      >
        <template #footer="{ close: done }">
          <button
            type="button"
            class="plain"
            :disabled="!filter.palette.length"
            @click="pick('palette', [])"
          >
            Clear colors
          </button>
          <button type="button" class="plain done" @click="done()">Done</button>
        </template>
      </MoonSelect>
    </template>
    <MoonSelect
      label="Order"
      data-act="sort"
      :model-value="filter.sort"
      :options="orders"
      @update:model-value="pick('sort', $event)"
    />
    <button
      class="round density"
      :aria-pressed="compact"
      aria-label="Compact grid"
      title="Toggle grid density"
      @click="compact = !compact"
    >
      <component :is="compact ? Grid2X2 : Grid3X3" />
    </button>
    <button
      class="plain select"
      :aria-pressed="selecting"
      :aria-label="selectionLabel || 'Select artworks'"
      title="Select artworks"
      @click="emit('select')"
    >
      <SquareCheck /><span>{{ selectionLabel || 'Select' }}</span>
    </button>
  </div>

  <dialog
    ref="dialog"
    aria-label="Filters"
    class="sheet"
    @keydown.esc.stop
    @cancel.prevent="close"
    @click.self="close"
  >
    <div class="bar" v-on="drag">
      <h2>Filters</h2>
      <button class="round" aria-label="Close filters" @click="close"><X /></button>
    </div>
    <div class="body" role="region" aria-label="Filter options" tabindex="0">
      <label v-for="key in dropdowns" :key="key"
        >{{ labels[key] }}
        <MoonSelect
          v-model="draft[key]"
          :placeholder="draft[key]"
          :options="choices(key)"
          :label="labels[key]"
          :data-act="'draft-' + key"
          :sheet="options[key].length > 5"
        />
      </label>
      <template v-if="options.palette.length">
        <h3>Colors</h3>
        <GalleryColors v-model="draft.palette" :options="options.palette" :counts="counts" />
      </template>
    </div>
    <div class="foot">
      <button class="plain" @click="draft = blank(filter.sort)">Reset</button>
      <button class="button primary" @click="apply">Show {{ countWorks(total) }}</button>
    </div>
  </dialog>
</template>

<style scoped>
.filters,
.bar,
.foot,
label {
  display: flex;
  align-items: center;
  gap: 10px;
}
.filters > * {
  flex: 0 0 auto;
  min-height: 46px;
  height: 46px;
  min-width: 46px;
  border-radius: var(--radius-button);
}
.filters .moon-select {
  flex: 0 1 clamp(138px, 12vw, 168px);
}
.filters .select {
  padding: 0 10px;
  border: 1px solid var(--line);
  background: var(--surface-control);
  color: var(--text);
}
.filters button:is(.select, .density) svg {
  width: 20px;
  height: 20px;
}
.done {
  min-width: 48px;
  color: var(--ink);
}
@media (hover: hover) {
  .filters .select:hover {
    color: var(--ink);
    border-color: var(--ink);
    background-color: var(--surface-hover);
  }
}
.density {
  margin-left: auto;
}
.density[aria-pressed='true'],
.select[aria-pressed='true'] {
  color: var(--ink);
  border-color: var(--ink);
}
.sheet {
  padding: 0;
  max-width: none;
  width: min(100%, 520px);
  margin: auto auto 0;
  border-radius: 22px 22px 0 0;
}
.sheet[open] {
  display: flex;
  flex-direction: column;
  max-height: 92dvh;
}
.bar,
.foot,
label {
  justify-content: space-between;
}
.bar,
.foot,
.body {
  padding: 16px max(20px, env(safe-area-inset-right)) 16px max(20px, env(safe-area-inset-left));
}
.bar {
  position: relative;
  padding-top: 21px;
  border-bottom: 1px solid var(--line);
  touch-action: none;
}
.bar:before {
  content: '';
  position: absolute;
  inset: 8px auto auto 50%;
  transform: translateX(-50%);
  width: 38px;
  height: 4px;
  border-radius: 4px;
  background: var(--line);
}
.body {
  scroll-padding: 10px;
  outline-offset: -3px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
label + label,
.body h3 {
  margin-top: 12px;
}
label .moon-select {
  width: 66%;
}
h3 {
  margin-bottom: 6px;
}
.foot .plain {
  min-width: 44px;
}
.foot {
  border-top: 1px solid var(--line);
  padding-bottom: calc(16px + env(safe-area-inset-bottom));
}
@media (max-width: 1120px) {
  .filters {
    gap: 7px;
  }
  .filters .select {
    padding: 0;
  }
  .select span {
    display: none;
  }
}
@media (min-width: 800px) and (max-width: 940px) {
  .filters {
    --moon-inset: 8px;
    --moon-gap: 4px;
    gap: 6px;
  }
  .filters .moon-select {
    font-size: 14px;
  }
}
@media (max-width: 799px) {
  .filters {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    gap: 6px;
    --moon-inset: 10px;
    --moon-gap: 6px;
  }
  .filters > * {
    height: 44px;
    min-height: 44px;
    min-width: 44px;
  }
  .filters .button {
    padding-inline: 12px;
    font-size: 14px;
    gap: 7px;
  }
  .density {
    margin: 0;
  }
}
@media (max-width: 365px) {
  .filters {
    gap: 4px;
  }
  .filters .button {
    padding-inline: 9px;
  }
  .filters .button svg {
    display: none;
  }
}
@media (max-height: 500px) {
  .bar,
  .foot {
    padding-block: 6px;
  }
  .foot {
    padding-bottom: calc(6px + env(safe-area-inset-bottom));
  }

  .bar:before {
    display: none;
  }
}
</style>
