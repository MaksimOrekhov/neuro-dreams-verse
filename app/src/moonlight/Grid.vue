<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { useBrowsePage } from './browsePage'
import { Check, ChevronDown, Download, Smartphone } from '@lucide/vue'
import { useRoute } from 'vue-router'
import { artOrder, type Work } from './catalog'
import { paint, workLink, previewLink } from './art'
import { downloadOriginal } from './state'
import { dimensions, fileSize } from './browse'
import GalleryImage from './GalleryImage.vue'
import Heart from './Heart.vue'

defineOptions({ name: 'ArtworkGrid' })
const props = defineProps<{
  items: Work[]
  compact?: boolean
  selection?: number[]
  selectable?: boolean
}>()
defineEmits<{ toggle: [id: number] }>()
const route = useRoute()
const { limit, page, showMore } = useBrowsePage(() => props.items, 48, 'open-')
const home = computed(() => route.name === 'home')
// Native lazy loading may fetch several screenfuls on fast networks.
// Reserve geometry now, request the full row just before it enters the viewport.
const grid = ref<HTMLElement>()
const ready = ref(!home.value || !('IntersectionObserver' in window))
let observer: IntersectionObserver | undefined
function reveal() {
  ready.value = true
  observer?.disconnect()
}
onMounted(() => {
  if (!ready.value && grid.value) {
    observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) reveal()
      },
      { rootMargin: '112px 0px' },
    )
    observer.observe(grid.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
const selected = computed(() => new Set(props.selection))

function remember(event: MouseEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
  artOrder.value = props.items.map((w) => w.id)
}
function downloadLabel(w: Work) {
  return ['Download original WebP', w.title, dimensions(w), fileSize(w)].filter(Boolean).join(' · ')
}
</script>

<template>
  <div
    ref="grid"
    class="grid"
    :class="{
      compact,
      selectable,
      short: route.name === 'home' && items.length <= 4,
    }"
    @focusin="reveal"
  >
    <article
      v-for="(w, i) in page"
      :key="w.id"
      :data-work="w.id"
      :data-preview="w.src"
      :style="paint(w.id)"
      :class="{ chosen: selectable && selected.has(w.id) }"
    >
      <div class="portrait">
        <GalleryImage v-if="ready" :work="w" :small="compact" :eager="!home && i < 4" shared />
        <span v-if="selectable" class="mark"><Check v-if="selected.has(w.id)" /></span>
        <div v-else class="tools">
          <Heart :work="w" />
          <RouterLink
            :id="'preview-' + w.id"
            :to="previewLink(w)"
            class="round"
            :aria-label="'Preview ' + w.title"
            title="Preview"
            @click="remember"
            ><Smartphone
          /></RouterLink>
        </div>
      </div>
      <div class="caption">
        <component
          :is="route.name === 'gallery' ? 'h2' : 'h3'"
          class="work-title"
          :class="{ long: w.title.length > 32 }"
        >
          <button
            v-if="selectable"
            :id="'open-' + w.id"
            class="target"
            :aria-label="'Select ' + w.title"
            :aria-pressed="selected.has(w.id)"
            @click="$emit('toggle', w.id)"
          >
            {{ w.title }}
          </button>
          <RouterLink
            v-else
            :id="'open-' + w.id"
            class="target"
            :to="workLink(w)"
            @click="remember"
          >
            {{ w.title.replace(/ · (\d+)$/, '\u00a0·\u00a0$1') }}
          </RouterLink>
        </component>
        <button
          v-if="!selectable"
          class="plain file"
          :title="downloadLabel(w)"
          :aria-label="downloadLabel(w)"
          @click="downloadOriginal(w)"
        >
          <Download />
        </button>
      </div>
    </article>
  </div>
  <div v-if="limit < items.length" class="more">
    <button class="button" @click="showMore">Show more <ChevronDown /></button>
    <span>{{ page.length }} of {{ items.length }}</span>
  </div>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 36px clamp(15px, 2vw, 40px);
}
article {
  position: relative;
  min-width: 0;
  isolation: isolate;
  container-type: inline-size;
}
.portrait {
  aspect-ratio: 2/3;
  background: var(--night);
  border-radius: 4% 16% 4% 16% / 2.67% 10.67% 2.67% 10.67%;
  box-shadow: 0 12px 25px #0005;
}
.picture {
  height: 100%;
  width: 100%;
  border-radius: inherit;
}
.picture::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 1px #ffffff38;
  pointer-events: none;
}
.picture :deep(img) {
  transition: transform 0.55s var(--ease);
}
.caption {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 4px;
}
.work-title {
  margin-top: 16px;
  font-weight: 600;
  font-size: clamp(22px, 7.6cqi, 28px);
  line-height: 1.12;
  text-wrap: pretty;
  min-width: 0;
}
.long {
  font-size: clamp(20px, 7cqi, 25px);
}
.target {
  text-align: left;
  letter-spacing: inherit;
  overflow-wrap: anywhere;
  display: block;
}
.target::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
}
.target:focus-visible {
  outline: none;
}
article:has(.target:focus-visible) .portrait {
  outline: 3px solid var(--ink);
  outline-offset: 5px;
}
.file {
  position: relative;
  z-index: 2;
  min-width: 44px;
  margin: 9px -8px 0 0;
}
.file svg {
  width: 18px;
  height: 18px;
}
.tools,
.mark {
  position: absolute;
  /* Keep the actions usable even if the image shows its retry control. */
  z-index: 4;
  right: 9px;
  top: 0;
  width: 100%;
  aspect-ratio: 2/3;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 6px;
  padding-bottom: 10px;
  pointer-events: none;
}
.tools .round {
  pointer-events: auto;
  background: #080b13dc;
  min-width: 44px;
  min-height: 44px;
}
.tools .round:hover {
  background: #121f30;
}
.mark {
  top: 12px;
  left: 12px;
  padding: 0;
  width: 30px;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 2px solid var(--text);
  background: #080b1399;
  place-content: center;
  place-items: center;
  display: grid;
}
.chosen .portrait {
  box-shadow: 0 0 0 3px var(--ink);
}
.chosen .mark {
  border-color: var(--ink);
  background: var(--ink);
  color: var(--base);
}
.compact:not(.short) {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.compact.short {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.compact .work-title {
  font-size: clamp(18px, 8.5cqi, 25px);
}
.compact.short .work-title {
  font-size: clamp(20px, 7.6cqi, 28px);
}
.more {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 40px;
  gap: 10px;
  color: var(--faint);
  font-size: 14px;
}
@media (hover: hover) {
  article:has(.target:hover) :deep(img) {
    transform: scale(1.055);
  }
  .target:hover {
    color: var(--ink);
  }
}
@media (max-width: 980px) {
  .grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .compact:not(.short) {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@media (max-width: 740px) {
  .grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 22px 12px;
  }
  .compact:not(.short) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: 8px;
  }
  .compact.short {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .work-title,
  .long {
    font-size: clamp(20px, 5.25vw, 28px);
    margin-top: 10px;
  }
  .tools {
    right: 5px;
    padding-bottom: 5px;
    gap: 4px;
  }
  .file {
    margin: 0 -8px 0 -4px;
  }
  .mark {
    top: 8px;
    left: 8px;
    width: 26px;
  }
}
@media (max-width: 540px) {
  .compact:not(.short) .tools {
    right: 0;
    gap: 2px;
    justify-content: center;
    padding-bottom: 3px;
  }
  .compact:not(.short) article {
    grid-row: span 3;
    display: grid;
    grid-template-rows: subgrid;
    row-gap: 0;
  }
  .compact:not(.short) .caption {
    display: contents;
  }
  .compact:not(.short) .file {
    justify-self: start;
    margin: 0;
    gap: 6px;
    font-size: 13px;
  }
  .compact:not(.short) .file:after {
    content: 'WebP';
  }
}
</style>
