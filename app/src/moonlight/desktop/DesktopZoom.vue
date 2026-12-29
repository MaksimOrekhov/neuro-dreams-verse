<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import { ArrowLeft, ArrowRight, Minus, Plus, X } from '@lucide/vue'
import { clamp } from '../art'
import type { Artwork } from './collection'
import ScreenLayers from './ScreenLayers.vue'

const props = defineProps<{
  work: Artwork
  multiple: boolean
  mode: 'Clean' | 'Windows 11' | 'macOS'
  side: 'Left' | 'Right' | 'Off'
  bar: boolean
}>()
const emit = defineEmits<{ step: [by: number] }>()
const dialog = ref<HTMLDialogElement>()
const surface = ref<HTMLElement>()
const { width, height } = useElementSize(surface)
const fit = computed(() => Math.min(width.value, height.value * props.work.aspect))
const scale = ref(1)
const x = ref(0),
  y = ref(0)
function pan(left: number, top: number) {
  const horizontal = Math.max(0, (fit.value * scale.value - width.value) / 2)
  const vertical = Math.max(0, ((fit.value * scale.value) / props.work.aspect - height.value) / 2)
  x.value = clamp(left, -horizontal, horizontal)
  y.value = clamp(top, -vertical, vertical)
}
function zoom(value: number, cx = width.value / 2, cy = height.value / 2) {
  const next = clamp(value, 1, 5)
  const factor = next / scale.value
  scale.value = next
  pan(
    x.value * factor + (cx - width.value / 2) * (1 - factor),
    y.value * factor + (cy - height.value / 2) * (1 - factor),
  )
}
watch(
  () => props.work.slug,
  () => zoom(1),
)
watch([width, height], () => pan(x.value, y.value))

const pointers = new Map<number, { x: number; y: number }>()
let start: { x: number; y: number } | undefined
function down(e: PointerEvent) {
  if (e.button !== 0) return
  const point = { x: e.clientX, y: e.clientY }
  pointers.set(e.pointerId, point)
  start = pointers.size === 1 && scale.value === 1 ? point : undefined
  surface.value?.setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  const previous = pointers.get(e.pointerId)
  if (!previous) return
  const next = { x: e.clientX, y: e.clientY }
  pointers.set(e.pointerId, next)
  const other = [...pointers.values()].find((p) => p !== next)
  if (other) {
    const distance = Math.hypot(previous.x - other.x, previous.y - other.y)
    if (distance > 0)
      zoom(
        (scale.value * Math.hypot(next.x - other.x, next.y - other.y)) / distance,
        (other.x + next.x) / 2,
        (other.y + next.y) / 2,
      )
  } else pan(x.value + next.x - previous.x, y.value + next.y - previous.y)
}
function up(e: PointerEvent) {
  pointers.delete(e.pointerId)
  if (start && e.type === 'pointerup') {
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y
    if (Math.abs(dx) > Math.max(48, Math.abs(dy))) emit('step', dx < 0 ? 1 : -1)
  }
  start = undefined
}
function key(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (e.key === 'ArrowLeft') emit('step', -1)
  else if (e.key === 'ArrowRight') emit('step', 1)
  else if (e.key === '+' || e.key === '=') zoom(scale.value + 0.5)
  else if (e.key === '-') zoom(scale.value - 0.5)
  else if (e.key === '0') zoom(1)
  else return
  e.preventDefault()
}
// The dialog also fills the viewport on mobile browsers without Fullscreen API support.
let requested = false
function close() {
  dialog.value?.close()
  pointers.clear()
  start = undefined
  if (requested && document.fullscreenElement === document.documentElement)
    void document.exitFullscreen().catch(() => {})
  requested = false
}
useEventListener(document, 'fullscreenchange', () => {
  if (requested && !document.fullscreenElement) close()
})
onBeforeUnmount(close)
function open() {
  zoom(1)
  dialog.value?.showModal()
  if (document.fullscreenEnabled && !document.fullscreenElement) {
    requested = true
    void document.documentElement.requestFullscreen().catch(() => {
      requested = false
    })
  }
}
defineExpose({ open })
</script>
<template>
  <dialog
    ref="dialog"
    class="fullscreen"
    :aria-label="'Full screen · ' + work.title"
    @cancel.prevent="close"
    @keydown="key"
  >
    <div
      ref="surface"
      class="surface"
      :class="{ panning: scale > 1 }"
      @wheel.prevent="zoom(scale - Math.sign($event.deltaY) * 0.25, $event.clientX, $event.clientY)"
      @dblclick="zoom(scale > 1 ? 1 : 2, $event.clientX, $event.clientY)"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
    >
      <div
        class="picture"
        :style="{
          width: fit + 'px',
          aspectRatio: work.aspect,
          transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')',
        }"
      >
        <img :src="work.image" :alt="work.alt" draggable="false" />
        <ScreenLayers v-if="mode !== 'Clean'" :mode="mode" :side="side" :bar="bar" />
      </div>
    </div>
    <div class="tools">
      <button v-if="multiple" class="plain" aria-label="Previous artwork" @click="emit('step', -1)">
        <ArrowLeft />
      </button>
      <button class="plain" aria-label="Zoom out" :disabled="scale <= 1" @click="zoom(scale - 0.5)">
        <Minus />
      </button>
      <button class="plain" aria-label="Fit image" @click="zoom(1)">
        {{ Math.round(scale * 100) }}%
      </button>
      <button class="plain" aria-label="Zoom in" :disabled="scale >= 5" @click="zoom(scale + 0.5)">
        <Plus />
      </button>
      <button v-if="multiple" class="plain" aria-label="Next artwork" @click="emit('step', 1)">
        <ArrowRight />
      </button>
      <button class="plain" autofocus aria-label="Close full screen" @click="close"><X /></button>
    </div>
  </dialog>
</template>
<style scoped>
dialog.fullscreen {
  background: #010207;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 0;
  width: 100%;
  max-width: 100%;
  height: 100dvh;
  max-height: 100dvh;
  overflow: hidden;
}
.surface {
  display: grid;
  place-items: center;
  height: 100%;
  width: 100%;
  touch-action: none;
  cursor: zoom-in;
  overflow: hidden;
}
.panning {
  cursor: grab;
}
.panning:active {
  cursor: grabbing;
}
.picture {
  position: relative;
  pointer-events: none;
  user-select: none;
}
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.tools {
  position: absolute;
  bottom: max(12px, env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  border-radius: 32px;
  border: 1px solid #ffffff36;
  padding: 4px;
  background: #080d19e0;
  backdrop-filter: blur(16px);
}
.tools button {
  min-width: 44px;
  justify-content: center;
  font-variant-numeric: tabular-nums;
  color: white;
  border-radius: 30px;
}
button[disabled] {
  opacity: 0.5;
}
button:hover {
  background: #ffffff20;
}
</style>
