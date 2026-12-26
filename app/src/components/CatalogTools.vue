<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { ToggleGroupRoot, ToggleGroupItem } from 'reka-ui'
import { SlidersHorizontal, X } from '@lucide/vue'
import MoonOverlay from '../ui/MoonOverlay.vue'
import MoonSelect from '../ui/MoonSelect.vue'
import MoonButton from '../ui/MoonButton.vue'
import FilterFields from './FilterFields.vue'
import { snapshot } from '../snapshot'
import { themes, type Wallpaper } from '../catalog'
import { defaults, results, sorts, type Criteria } from '../filters'

const props = defineProps<{ pool: Wallpaper[]; criteria: Criteria; tag: string; locked: boolean }>()
const emit = defineEmits<{ apply: [tag: string, criteria: Criteria] }>()
const mobile = useMediaQuery('(max-width:799px)')
const expanded = ref(false)
const draft = ref(defaults())
const availableThemes = computed(() =>
  themes.filter((theme) => snapshot.value.artworks.some((w) => w.theme === theme)),
)
const count = computed(() => results(props.pool, props.tag, draft.value).length)
// A palette chip adds an alternative, so count it independently of the other colors.
const palettePool = computed(() =>
  results(props.pool, props.tag, { ...(mobile.value ? draft.value : props.criteria), palette: [] }),
)
const chips = computed(() => {
  const { palette, hair, light } = props.criteria
  return [
    ...palette.map((color) => ({
      label: color,
      next: { ...props.criteria, palette: palette.filter((c) => c !== color) },
    })),
    ...(light ? [{ label: light, next: { ...props.criteria, light: '' } }] : []),
    ...(hair ? [{ label: hair + ' hair', next: { ...props.criteria, hair: '' } }] : []),
  ]
})
function reset() {
  emit('apply', props.locked ? props.tag : 'All', { ...defaults(), sort: props.criteria.sort })
}
watch(mobile, () => {
  expanded.value = false
})
watch(expanded, (open) => {
  if (open) draft.value = { ...props.criteria }
})
function applyDraft() {
  emit('apply', props.tag, draft.value)
  expanded.value = false
}
</script>
<template>
  <div class="toolbar">
    <ToggleGroupRoot
      v-if="!locked && (availableThemes.length > 1 || tag !== 'All')"
      type="single"
      :model-value="tag"
      aria-label="Filter by theme"
      class="filters"
      @update:model-value="
        (v) => {
          if (v) emit('apply', String(v), criteria)
        }
      "
    >
      <ToggleGroupItem v-for="t in ['All', ...availableThemes]" :key="t" :value="t">{{
        t
      }}</ToggleGroupItem>
    </ToggleGroupRoot>
    <div class="actions">
      <MoonOverlay
        v-if="mobile"
        v-model="expanded"
        sheet
        split
        title="Filters"
        description="Combine colors, lighting and hair color."
      >
        <template #trigger
          ><button class="trigger">
            <SlidersHorizontal /> Filters {{ chips.length || '' }}
          </button></template
        >
        <div class="options" role="region" aria-label="Filter options" tabindex="0">
          <FilterFields v-model="draft" :pool="palettePool" />
        </div>
        <div class="bottom">
          <button @click="draft = { ...defaults(), sort: criteria.sort }">Reset</button>
          <MoonButton @click="applyDraft"
            >Show {{ count }} {{ count === 1 ? 'result' : 'results' }}</MoonButton
          >
        </div>
      </MoonOverlay>
      <button
        v-else
        class="trigger"
        :aria-expanded="expanded"
        aria-controls="advanced"
        @click="expanded = !expanded"
      >
        <SlidersHorizontal /> Filters {{ chips.length || '' }}
      </button>
      <MoonSelect
        label="Sort wallpapers"
        :options="sorts"
        :model-value="criteria.sort"
        @update:model-value="(sort) => emit('apply', tag, { ...criteria, sort })"
      />
    </div>
  </div>
  <div v-if="!mobile" v-show="expanded" id="advanced">
    <FilterFields
      :pool="palettePool"
      :model-value="criteria"
      @update:model-value="(v) => emit('apply', tag, v)"
    />
  </div>
  <div v-if="chips.length || (!locked && tag !== 'All')" class="chips">
    <button
      v-for="chip in chips"
      :key="chip.label"
      :aria-label="'Remove ' + chip.label"
      @click="emit('apply', tag, chip.next)"
    >
      {{ chip.label }} <X :size="14" />
    </button>
    <button @click="reset">Clear filters</button>
  </div>
</template>
<style scoped>
.toolbar,
.actions,
.trigger,
.chips,
.chips button,
.bottom {
  display: flex;
  align-items: center;
}
.toolbar {
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}
.filters {
  margin: 0;
  max-width: 100%;
}
.actions {
  gap: 10px;
  margin-left: auto;
}
.trigger {
  border: 1px solid var(--line);
  background: var(--surface);
  border-radius: 14px;
  min-height: 46px;
  padding: 0 14px;
  gap: 8px;
  font-size: 14px;
  justify-content: center;
}
.trigger svg {
  width: 17px;
}
.trigger[aria-expanded='true'],
.trigger:hover {
  border-color: #cfb8ff66;
  color: var(--accent);
}
#advanced {
  margin-bottom: 18px;
  border: 1px solid var(--line);
  background: var(--surface);
  border-radius: var(--radius);
  padding: 20px;
  animation: reveal var(--motion);
}
.chips {
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}
.chips button {
  gap: 6px;
  background: #cfb8ff12;
  border-radius: var(--pill);
  font-size: 13px;
  min-height: 36px;
  padding: 0 12px;
}
.chips button:last-child {
  color: var(--accent);
  background: none;
}
.options {
  overflow-y: auto;
  overscroll-behavior: contain;
  margin-inline: -6px;
  padding: 6px;
  scroll-padding: 6px;
}
.bottom {
  padding: 10px 0 0;
  background: var(--surface);
  justify-content: space-between;
  border-top: 1px solid var(--line);
  margin-top: 4px;
}
.bottom > button:first-child {
  color: var(--accent);
  min-height: 44px;
}
@media (max-width: 799px) {
  .actions {
    width: 100%;
  }
  .trigger,
  .actions :deep(.choice) {
    flex: 1;
    min-width: 0;
    gap: 6px;
    padding: 0 10px;
  }
  .filters {
    width: 100%;
    justify-content: space-between;
  }
}
</style>
