<script setup lang="ts">
import { computed, ref, watch, watchPostEffect, onBeforeUnmount } from 'vue'
import { useResizeObserver, usePreferredReducedMotion } from '@vueuse/core'
import { ArrowLeft, ArrowRight, SlidersHorizontal } from '@lucide/vue'
import { names, type FrameName } from './frames'
import type { Scene } from './scene'
import { paint } from './paint'
const props = defineProps<{ scene: Scene }>()
const emit = defineEmits<{ adjust: []; failed: [] }>()
const strip = ref<HTMLDivElement>()
const style = computed(() => props.scene.history.current.style)
const first = ref(0),
  count = ref(names.length as number)
const reduced = usePreferredReducedMotion()

// The sheet and large portrait share one decoded original. Coalesce pinch events.
watchPostEffect((cleanup) => {
  const box = strip.value
  if (!box) return
  const { history, image, palette } = props.scene
  const { crop, style } = history.current
  const id = requestAnimationFrame(() => {
    try {
      box
        .querySelectorAll('canvas')
        .forEach((canvas, i) =>
          paint(canvas, image, crop, { ...style, frame: names[i] }, palette, 170),
        )
    } catch {
      emit('failed')
    }
  })
  cleanup(() => cancelAnimationFrame(id))
})

function step(box: HTMLElement) {
  return box.children[1].getBoundingClientRect().left - box.children[0].getBoundingClientRect().left
}
function boundedLeft(box: HTMLElement, left: number) {
  return Math.max(0, Math.min(left, box.scrollWidth - box.clientWidth))
}
function measure() {
  const box = strip.value
  if (!box) return
  const width = step(box)
  if (width <= 0 || box.scrollWidth <= box.clientWidth + 1) {
    count.value = names.length
    first.value = 0
    return
  }
  // WebKit can report positions outside the strip during elastic scrolling.
  const left = boundedLeft(box, box.scrollLeft)
  count.value = Math.max(1, Math.min(names.length, Math.round(box.clientWidth / width)))
  first.value = Math.min(names.length - count.value, Math.round(left / width))
  if (Math.abs(box.scrollLeft - left) > 1) box.scrollTo({ left, behavior: 'instant' })
}
function reveal() {
  const box = strip.value
  if (!box) return
  measure()
  if (count.value < names.length) {
    const pos = names.indexOf(style.value.frame)
    box.scrollLeft = boundedLeft(box, (pos - Math.floor((count.value - 1) / 2)) * step(box))
    measure()
  }
}
useResizeObserver(strip, reveal)
watch(() => style.value.frame, reveal, { flush: 'post' })
function page(direction: -1 | 1) {
  const box = strip.value
  if (!box) return
  const target = first.value + direction * count.value
  box.scrollTo({
    left: boundedLeft(box, target * step(box)),
    behavior: reduced.value === 'reduce' ? 'instant' : 'smooth',
  })
}
function choose(frame: FrameName) {
  const h = props.scene.history
  h.update({ ...h.current, style: { ...style.value, frame } })
}
function release(el: HTMLCanvasElement) {
  el.width = el.height = 0
}
onBeforeUnmount(() => strip.value?.querySelectorAll('canvas').forEach(release))
</script>
<template>
  <div>
    <div
      ref="strip"
      class="choices"
      :data-shape="style.shape"
      role="group"
      aria-label="Frame style"
      @scroll.passive="measure"
    >
      <button
        v-for="name in names"
        :key="name"
        :aria-pressed="style.frame === name"
        @click="choose(name)"
      >
        <span><canvas aria-hidden="true" width="170" height="170" /></span>{{ name }}
      </button>
    </div>
    <div class="spread custom">
      <button
        class="plain"
        data-act="adjust"
        :disabled="style.frame === 'Original'"
        @click="emit('adjust')"
      >
        <SlidersHorizontal />Adjust frame
      </button>
      <span v-if="count >= names.length">{{
        style.frame === 'Original' ? 'No frame' : style.frame
      }}</span>
      <div v-else class="pager">
        <button aria-label="Previous frames" :disabled="first <= 0" @click="page(-1)">
          <ArrowLeft />
        </button>
        <span>{{ first + 1 }}–{{ first + count }} / {{ names.length }}</span>
        <button aria-label="Next frames" :disabled="first + count >= names.length" @click="page(1)">
          <ArrowRight />
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.choices {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--frame-gap) 6px;
}
.choices button {
  flex-direction: column;
  font-size: 14px;
  gap: 9px;
  color: var(--faint);
  font-weight: 540;
  border-radius: 14px;
  height: calc(var(--sample) + 32px);
  outline-offset: -3px;
}
.choices span,
canvas {
  width: var(--sample);
  aspect-ratio: 1;
  height: auto;
}
.choices span {
  position: relative;
  display: block;
}
.choices button[aria-pressed='true'] {
  color: var(--ink);
  font-weight: 710;
}
.choices button[aria-pressed='true'] span:after {
  content: '';
  position: absolute;
  inset: -5px;
  border: 2px solid currentColor;
  border-radius: 50%;
}
[data-shape='square'] button[aria-pressed='true'] span:after {
  border-radius: 4px;
}
[data-shape='round'] button[aria-pressed='true'] span:after {
  border-radius: 24%;
}
.custom {
  margin-top: 10px;
  border-top: 1px solid #ffffff24;
  padding-top: 6px;
  color: var(--faint);
  font-size: 0.92em;
}
.custom .plain {
  color: var(--ink);
}
.pager {
  display: flex;
  align-items: center;
  gap: 3px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
@media (min-width: 1750px) {
  .choices button {
    font-size: 16px;
  }
}
@media (max-width: 950px) {
  .choices {
    --cells: 4;
    grid-auto-flow: column;
    grid-auto-columns: calc(100% / var(--cells));
    gap: 0;
    grid-template-columns: none;
    scroll-snap-type: x mandatory;
    padding: 8px 0 6px;
    overflow: auto;
    scrollbar-width: none;
    overscroll-behavior-x: none;
  }
  .choices button {
    font-size: 13px;
    scroll-snap-align: start;
    gap: 8px;
  }
  .choices span {
    max-width: calc(100% - 12px);
  }
  canvas {
    max-width: 100%;
    margin: auto;
  }
  .custom {
    margin: 4px 0 0;
    padding-top: 5px;
  }
}
@media (min-width: 540px) and (max-width: 950px) {
  .choices {
    --cells: 5;
  }
}
@media (max-width: 369px), (max-height: 550px) and (max-width: 950px) {
  .choices {
    --cells: 3;
  }
  .pager {
    gap: 0;
  }
  .custom .plain {
    font-size: 13px;
    gap: 5px;
  }
}
@media (max-width: 950px) and (max-height: 700px) {
  .choices {
    padding-block: 6px 0;
  }
  .choices button {
    font-size: 12px;
    gap: 6px;
    height: 78px;
  }
  .custom {
    margin: 0;
    padding: 0;
    border: 0;
  }
}
</style>
