<script setup lang="ts">
import { computed, onMounted, nextTick, ref } from 'vue'
import { useMediaQuery, useResizeObserver } from '@vueuse/core'
import { Check, Heart, Monitor, Smartphone } from '@lucide/vue'
import { workLink } from '../art'
import { artOrder } from '../catalog'
import { dimensions } from '../browse'
import { save } from '../state'
import { compact } from '../browseRoute'
import GalleryImage from '../GalleryImage.vue'
import { useDesktopFavorites } from './favorites'
import { isMobile, type SavedWork } from './mixed'
import { arrange, type Layout } from './savedLayout'

const props = defineProps<{
  items: SavedWork[]
  selection: number[]
  selectable: boolean
  landscape: boolean
}>()
defineEmits<{ toggle: [id: number] }>()
const { toggle: favorite } = useDesktopFavorites()
const grid = ref<HTMLElement>()
const width = ref(0)
const phone = useMediaQuery('(max-width: 740px)')
const layout = computed<Layout>(() =>
  props.landscape ? 'landscape' : phone.value ? 'masonry' : 'justified',
)
const selected = computed(() => new Set(props.selection))
const mobile = computed(() => props.items.filter(isMobile).map((w) => w.id))
const order = computed(() => props.items.flatMap((w) => (isMobile(w) ? [] : [w.wide.slug])))
const ratios = computed(() =>
  props.items.map((w) => (isMobile(w) ? w.width / w.height : w.wide.aspect)),
)
const plan = computed(() => arrange(ratios.value, width.value, layout.value, compact.value))
const cards = computed(() =>
  plan.value.boxes.map(({ left, top, width, height }, i) => {
    const work = props.items[i]
    return {
      work,
      id: isMobile(work) ? 'open-' + work.id : 'saved-wide-' + work.wide.slug,
      to: isMobile(work)
        ? workLink(work)
        : {
            path: '/desktop',
            query: { view: work.wide.slug },
            state: { desktopSaved: order.value },
          },
      style: { left: left + 'px', top: top + 'px', width: width + 'px', '--frame': height + 'px' },
    }
  }),
)
async function remove(event: MouseEvent, work: SavedWork) {
  const button = event.currentTarget as HTMLButtonElement
  const position = props.items.indexOf(work)
  const keyboard = button.matches(':focus-visible')
  if (isMobile(work)) save(work.id)
  else favorite(work.wide.slug)
  if (!keyboard) return
  await nextTick()
  const hearts = grid.value?.querySelectorAll<HTMLButtonElement>('.heart')
  const target = hearts?.length
    ? hearts[Math.min(position, hearts.length - 1)]
    : document.querySelector<HTMLButtonElement>('.formats [aria-pressed=true]')
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
}
function measure() {
  width.value = grid.value?.clientWidth ?? 0
}
onMounted(measure)
useResizeObserver(grid, measure)
function remember(event: MouseEvent, work: SavedWork) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0) return
  if (isMobile(work)) artOrder.value = mobile.value
}
</script>
<template>
  <div ref="grid" class="grid mixed" :data-layout="layout" :style="{ height: plan.height + 'px' }">
    <article
      v-for="{ work, id, to, style } in cards"
      :key="work.id"
      :data-work="work.id"
      :class="{ 'saved-wide': !isMobile(work), chosen: selectable && selected.has(work.id) }"
      :style="style"
    >
      <div class="frame">
        <GalleryImage v-if="isMobile(work)" :work="work" shared />
        <img v-else :src="work.wide.thumbnail" :alt="work.wide.alt" loading="lazy" />
      </div>
      <h3 :title="work.title">
        <button
          v-if="selectable"
          class="target"
          :aria-label="'Select ' + work.title"
          :aria-pressed="selected.has(work.id)"
          @click="$emit('toggle', work.id)"
        >
          {{ work.title }}
        </button>
        <RouterLink
          v-else
          :id="id"
          class="target"
          :to="to"
          :aria-label="work.title + (isMobile(work) ? ' · Mobile' : ' · Desktop')"
          @click="remember($event, work)"
          >{{ work.title }}</RouterLink
        >
      </h3>
      <small
        ><Smartphone v-if="isMobile(work)" /><Monitor v-else />
        {{ isMobile(work) ? dimensions(work) : work.wide.dimensions }}
      </small>
      <span v-if="selectable" class="round mark"><Check v-if="selected.has(work.id)" /></span>
      <button
        v-else
        class="round heart"
        data-act="save"
        :data-save="work.id"
        :aria-label="'Remove from Saved: ' + work.title"
        aria-pressed="true"
        @click="remove($event, work)"
      >
        <Heart fill="currentColor" />
      </button>
    </article>
  </div>
</template>
<style scoped>
.mixed {
  position: relative;
}
article {
  position: absolute;
  container-type: inline-size;
  isolation: isolate;
}
.frame {
  height: var(--frame);
  position: relative;
  border-radius: clamp(6px, 3cqw, 14px) clamp(20px, 12cqw, 48px);
  overflow: hidden;
  box-shadow: 0 12px 24px #0005;
  background: var(--night);
}
.frame::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1px solid #ffffff3d;
  pointer-events: none;
}
.picture,
.frame :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  object-position: center;
}
h3 {
  font-size: clamp(20px, 9cqw, 25px);
  line-height: 1.04;
  margin: 10px 0 5px;
}
.target {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-align: left;
  overflow-wrap: anywhere;
  letter-spacing: inherit;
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
article:has(.target:focus-visible) .frame,
.chosen .frame {
  outline: 3px solid var(--ink);
  outline-offset: 4px;
}
small {
  display: flex;
  align-items: center;
  font-size: clamp(12px, 6cqw, 14px);
  line-height: 1.2;
  gap: 6px;
  color: #c1c6d1;
  white-space: nowrap;
}
small svg {
  width: 16px;
  height: 16px;
}
.round {
  position: absolute;
  top: calc(var(--frame) - 52px);
  right: 8px;
  z-index: 4;
  width: 44px;
  min-width: 44px;
  min-height: 44px;
  height: 44px;
  background: #080e1bf0;
  border: 1px solid #fff5;
  box-shadow: 0 2px 6px #0003;
}
.mark {
  pointer-events: none;
  display: grid;
  place-items: center;
}
.round:hover {
  background: #263347;
}
.target,
.heart {
  scroll-margin-block: 24px 96px;
}
@container (max-width:215px) {
  .round {
    top: calc(var(--frame) - 48px);
    right: 4px;
  }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .frame {
    transition: filter 0.25s ease;
  }
  article:has(.target:hover) .frame {
    filter: brightness(1.09);
  }
}
</style>
