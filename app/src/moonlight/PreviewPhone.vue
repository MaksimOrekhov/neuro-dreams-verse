<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  Signal,
  Wifi,
  BatteryFull,
  Camera,
  Flashlight,
  Phone,
  Mail,
  Globe,
  Music,
  Images,
  Settings,
  Map as MapIcon,
  Calendar,
} from '@lucide/vue'
import type { Work } from './catalog'
import { clamp } from './art'
import { useMediaEvents } from '../snapshot'
import { gesture as measureGesture } from '../fit'
import {
  bottomLimit,
  cropStyle,
  move,
  topClock,
  type Picture,
  type Frame,
  type Point,
  type Screen,
} from './crop'

const props = defineProps<{
  work: Work
  picture: Picture
  ratio: number
  mode: Screen
  clock: number
  appsBelow: boolean
}>()
const frame = defineModel<Frame>('frame', { required: true })
const emit = defineEmits<{ clock: [position: number]; ready: [ready: boolean] }>()
const phone = ref<HTMLElement>()
const mediaEvents = useMediaEvents()
const date = new Date().toLocaleDateString('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
})
const shortDate = new Date().toLocaleDateString('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})
const compact = computed(() => topClock(props.work) < 0.1)

// Keep the last decoded DOM image and its crop until the incoming image is ready.
type Layer = { id: number; key: number; src: string; url: string }
const visible = shallowRef<Layer>()
const attempt = ref(0)
const revision = ref(0)
const failed = ref(false)
const ready = computed(
  () =>
    visible.value?.id === props.work.id && visible.value?.src === props.work.src && !failed.value,
)
const layers = computed(() => {
  const list = visible.value && !failed.value ? [visible.value] : []
  if (!ready.value) {
    const src = props.work.src
    const url =
      revision.value && !src.startsWith('/media/v1/') ? src + '?retry=' + revision.value : src
    list.push({ id: props.work.id, key: attempt.value, src, url })
  }
  return list
})
const style = computed(() => cropStyle(props.work, props.picture.crop))
const heldStyle = computed<ReturnType<typeof cropStyle>>((last) =>
  ready.value || !last ? style.value : last,
)

watch(ready, (value) => emit('ready', value), { immediate: true })
watch([() => props.work.id, () => props.work.src], () => {
  revision.value = 0
  failed.value = false
  attempt.value++
})
function retry() {
  if (failed.value) revision.value++
  failed.value = false
  attempt.value++
}
function unavailable(layer: Layer) {
  if (layer.key !== attempt.value) return
  visible.value = undefined
  failed.value = true
}
async function loaded(layer: Layer, event: Event) {
  const image = event.target as HTMLImageElement
  try {
    await image.decode()
    if (image.isConnected && layer.id === props.work.id && layer.key === attempt.value) {
      visible.value = layer
      failed.value = false
    }
  } catch {
    unavailable(layer)
  }
}
function reconnect() {
  if (failed.value) retry()
}
onMounted(() => window.addEventListener('online', reconnect))
onBeforeUnmount(() => window.removeEventListener('online', reconnect))

const pointers = new Map<number, Point>()
let bounds: DOMRect
let start: Frame
let origin: ReturnType<typeof gesture>
let clockStart: number | undefined
function gesture() {
  const point = measureGesture([...pointers.values()])
  return {
    x: (point.x - bounds.left) / bounds.width,
    y: (point.y - bounds.top) / bounds.height,
    span: point.span,
  }
}
function anchor() {
  bounds = phone.value!.getBoundingClientRect()
  start = frame.value
  origin = gesture()
  clockStart = undefined
}
function press(event: PointerEvent) {
  if (!ready.value || event.button !== 0 || pointers.size >= 2) return
  phone.value!.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  anchor()
  if (pointers.size === 1 && (event.target as Element).closest('.clock')) clockStart = props.clock
}
function drag(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  const point = gesture()
  if (clockStart !== undefined) {
    emit('clock', clamp(clockStart + point.y - origin.y, topClock(props.work), bottomLimit))
    return
  }
  const zoom = origin.span ? (start.zoom * point.span) / origin.span : start.zoom
  frame.value = move(props.work, props.ratio, start, zoom, origin, point)
}
function end(event: PointerEvent) {
  if (pointers.delete(event.pointerId) && pointers.size) anchor()
}
function release() {
  for (const id of pointers.keys()) {
    if (phone.value?.hasPointerCapture(id)) phone.value.releasePointerCapture(id)
  }
  pointers.clear()
}
watch([() => props.work.id, () => props.ratio, () => props.mode], release)
defineExpose({ release })
</script>

<template>
  <div
    ref="phone"
    class="phone"
    data-crop
    :data-shared="work.slug"
    tabindex="0"
    role="group"
    aria-label="Wallpaper crop. Use arrow keys to position, plus and minus to zoom, 0 to reset."
    :aria-busy="!ready && !failed"
    @pointerdown="press"
    @pointermove="drag"
    @pointerup="end"
    @pointercancel="end"
    @lostpointercapture="end"
  >
    <img v-if="!visible && !failed" :src="work.thumb" :style="style" alt="" draggable="false" />
    <img
      v-for="layer of layers"
      :key="layer.key"
      :src="layer.url"
      :alt="ready ? work.alt : ''"
      :class="{ current: layer === visible }"
      :style="layer === visible ? heldStyle : style"
      :aria-hidden="!ready"
      fetchpriority="high"
      draggable="false"
      v-bind="mediaEvents"
      @load="loaded(layer, $event)"
      @error="unavailable(layer)"
    />
    <div v-if="failed" class="failure" role="alert">
      Image unavailable
      <button class="button" @click="retry">Retry</button>
    </div>
    <span v-else-if="!ready" class="loading" role="status">Loading…</span>
    <div v-else-if="mode !== 'Clean'" class="overlay" aria-hidden="true">
      <div class="status">
        <span>{{ mode === 'Home' ? '9:41' : '' }}</span><Signal /><Wifi /><BatteryFull />
      </div>
      <template v-if="mode === 'Lock'">
        <div class="clock" :class="{ compact }" :style="{ top: clock * 100 + '%' }">
          <span>{{ compact ? shortDate : date }}</span>9:41
        </div>
        <div class="shortcuts"><Flashlight /><Camera /></div>
      </template>
      <template v-else>
        <div class="apps" :class="{ below: appsBelow }">
          <Calendar /><Images /><MapIcon /><Settings />
        </div>
        <div class="apps tray"><Phone /><Mail /><Globe /><Music /></div>
      </template>
      <i></i>
    </div>
  </div>
</template>

<style scoped>
.phone {
  grid-column: 2;
  width: min(calc(100cqh * var(--ratio)), calc(100cqw - 2 * var(--side)), 540px);
  aspect-ratio: var(--ratio);
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: min(11%, 5.2% / var(--ratio)) / min(5.2%, 11% * var(--ratio));
  box-shadow:
    0 0 0 5px #090b11,
    0 0 0 6px #bcd0ea88,
    0 22px 72px #000b;
  background: var(--base);
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  container-type: size;
}
.phone:active {
  cursor: grabbing;
}
.phone:focus-visible {
  outline-offset: 9px;
}
.phone img {
  position: absolute;
  max-width: none;
  pointer-events: none;
}
.phone img:not(.current)[fetchpriority] {
  visibility: hidden;
}
.failure,
.loading {
  position: absolute;
  display: grid;
  place-content: center;
  text-align: center;
  gap: 12px;
  font-size: 13px;
  background: #070910d9;
}
.failure {
  inset: 0;
  cursor: default;
}
.loading {
  inset: auto 8% 8%;
  padding-block: 4px;
  border-radius: 8px;
  animation: wait 0.22s step-end;
}
@keyframes wait {
  from {
    opacity: 0;
  }
}
.overlay {
  --unit: min(1cqw, 0.48cqh);
  pointer-events: none;
  position: absolute;
  inset: 0;
  color: white;
  background: linear-gradient(to bottom, #0007, transparent 19%, transparent 84%, #0007);
}
.status,
.shortcuts,
.apps {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: space-between;
  left: 8%;
  right: 8%;
}
.status {
  top: 1.65%;
  gap: var(--unit);
  font-size: calc(4 * var(--unit));
  font-weight: 650;
  filter: drop-shadow(0 1px 2px #000b);
}
.status span {
  margin-right: auto;
}
.status .lucide {
  width: calc(5 * var(--unit));
  height: calc(5 * var(--unit));
}
.clock {
  pointer-events: auto;
  font:
    540 calc(20 * var(--unit))/0.98 Sans,
    sans-serif;
  letter-spacing: -0.04em;
  text-shadow:
    0 1px 9px #000e,
    0 1px 3px #000d,
    0 1px 1px #000b;
  position: absolute;
  left: 0;
  right: 0;
  text-align: center;
  transform: translateY(-50%);
  cursor: ns-resize;
  touch-action: none;
}
.clock span {
  display: block;
  text-shadow:
    0 0 2px #000,
    0 1px 3px #000,
    0 1px 9px #000e;
  font:
    600 calc(4.5 * var(--unit))/1.2 Sans,
    sans-serif;
  letter-spacing: 0;
}
.clock.compact {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: row-reverse;
  gap: calc(3 * var(--unit));
  font-size: calc(13 * var(--unit));
}
.shortcuts {
  bottom: 6%;
}
.shortcuts .lucide,
.apps .lucide {
  background: #121822a8;
  width: calc(13 * var(--unit));
  height: calc(13 * var(--unit));
  padding: calc(3.3 * var(--unit));
  border-radius: 50%;
}
.apps {
  top: 8%;
  width: calc(84 * var(--unit));
  inset-inline: 0;
  margin-inline: auto;
}
.apps .lucide {
  width: calc(16 * var(--unit));
  height: calc(16 * var(--unit));
  border-radius: 25%;
  background: #213855dd;
}
.apps .lucide:nth-child(2) {
  background: #5475be;
}
.apps .lucide:nth-child(3) {
  background: #379783;
}
.apps .lucide:nth-child(4) {
  background: #666d82;
}
.apps.below {
  top: auto;
  bottom: 24%;
}
.apps.tray {
  top: auto;
  bottom: 5%;
  width: calc(92 * var(--unit));
  padding: calc(4 * var(--unit));
  background: #ffffff43;
  border-radius: calc(6 * var(--unit));
}
.overlay i {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: calc(36 * var(--unit));
  bottom: 1.5%;
  height: 0.65%;
  background: white;
  border-radius: 2cqw;
}
</style>
