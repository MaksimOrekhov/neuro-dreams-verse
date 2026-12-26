<script setup lang="ts">
import { atmosphere } from '../atmosphere'
import { useEventListener } from '@vueuse/core'
import { canonical, wallpaperPath } from '../publicLinks'
import { useMediaEvents } from '../snapshot'
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  Download,
  ZoomIn,
  RotateCcw,
  Link2,
  X,
  Share,
  Move,
} from '@lucide/vue'
import { type Wallpaper } from '../catalog'
import { ratios } from '../mediaLimits'
import { useOriginal } from '../composables/original'
import { drawCrop, exportJpeg, saveFile } from '../export'
import { initialFrame, displaySize, gesture, move, type Point, type Frame } from '../fit'
import FavoriteButton from './FavoriteButton.vue'
import ScreenOverlay from './ScreenOverlay.vue'

const mediaEvents = useMediaEvents()
const props = defineProps<{
  item: Wallpaper
  items: Wallpaper[]
  saved: boolean
  sharePath?: string
}>()
const emit = defineEmits<{
  request: [format: 'JPG' | 'WebP', size: { width: number; height: number }]
  close: []
  toggle: []
  open: [Wallpaper]
}>()
const modal = ref<HTMLDialogElement>()
defineExpose({ modal })
const canvas = ref<HTMLCanvasElement>()
const image = ref<HTMLImageElement>()
const ready = ref(false)
const failed = ref(false)
const attempt = ref(0)
function unavailable() {
  failed.value = true
  ready.value = false
}
function retry() {
  failed.value = false
  attempt.value++
}
const message = ref('')
const mode = ref('Lock')
const tall = ref(ratios[0])
const ratio = computed(() => 9 / tall.value)
const source = computed(() => props.item.size)
function initial() {
  return initialFrame(source.value, ratio.value, props.item.portrait)
}
const crop = ref(initial())
const display = ref({ width: 0, height: 0 })
const previewUrl = computed(() => {
  const thumb = props.item.variants.thumb
  const scale = Math.max(
    display.value.width / crop.value.width,
    display.value.height / crop.value.height,
  )
  return display.value.width &&
    scale <= thumb.width / source.value.width &&
    scale <= thumb.height / source.value.height
    ? thumb.url
    : props.item.src
})
const center = { x: 0.5, y: 0.5 }
const pointers = new Map<number, Point>()
const list = computed(() =>
  props.items.some((i) => i.id === props.item.id) ? props.items : [props.item, ...props.items],
)
const multiline = computed(() => list.value.some((w) => w.name.length > 14))
const index = computed(() => list.value.findIndex((i) => i.id === props.item.id))
function cycle(direction: number) {
  const n = list.value.length
  cancelExport()
  if (n > 1) emit('open', list.value[(index.value + direction + n) % n])
}
function reset() {
  pointers.clear()
  crop.value = initial()
}
watch(tall, reset)
watch(
  () => props.item.id,
  () => {
    message.value = ''
    attempt.value = 0
    cancelExport()
    clearNeighbor()
    ready.value = failed.value = false
    reset()
  },
)
let neighbor: HTMLImageElement | undefined
function clearNeighbor() {
  neighbor?.removeAttribute('src')
  neighbor = undefined
}
// Redraw when the adaptive image changes even if the previous source was already ready.
const revision = ref(0)
function loaded(e: Event) {
  if (e.target !== image.value) return
  revision.value++
  ready.value = true
  failed.value = false
  if (list.value.length > 1 && !neighbor) {
    const next = list.value[(index.value + 1) % list.value.length]
    neighbor = new Image()
    neighbor.fetchPriority = 'low'
    neighbor.src = next.src
  }
}
watchEffect(
  () => {
    const el = canvas.value
    if (!el) return
    if (!ready.value || !image.value) {
      el.width = 0
      return
    }
    if (!revision.value || !display.value.width || !image.value.naturalWidth) return
    try {
      drawCrop(el, image.value, crop.value, source.value, display.value)
    } catch {
      failed.value = true
      ready.value = false
    }
  },
  { flush: 'post' },
)

let start: Frame, origin: ReturnType<typeof gesture>
function current() {
  const rect = canvas.value!.getBoundingClientRect()
  const g = gesture([...pointers.values()])
  return { x: (g.x - rect.left) / rect.width, y: (g.y - rect.top) / rect.height, span: g.span }
}
function down(e: PointerEvent) {
  if (!ready.value || pointers.size >= 2 || e.button !== 0) return
  canvas.value!.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  start = crop.value
  origin = current()
}
function drag(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const point = current()
  crop.value = move(
    source.value,
    ratio.value,
    start,
    start.zoom * (origin.span ? point.span / origin.span : 1),
    origin,
    point,
  )
}
function up(e: PointerEvent) {
  if (pointers.delete(e.pointerId) && pointers.size) {
    start = crop.value
    origin = current()
  }
}
function zoom(value: number) {
  crop.value = move(source.value, ratio.value, crop.value, value, center, center)
}
function keys(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return
  const onImage = e.target === canvas.value
  if (onImage && e.key.startsWith('Arrow')) {
    const x = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const y = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    crop.value = move(source.value, ratio.value, crop.value, crop.value.zoom, center, {
      x: 0.5 + x * 0.05,
      y: 0.5 + y * 0.05,
    })
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') cycle(e.key === 'ArrowLeft' ? -1 : 1)
  else if (e.key === '+' || e.key === '=') zoom(crop.value.zoom + 0.1)
  else if (e.key === '-') zoom(crop.value.zoom - 0.1)
  else if (e.key === '0') reset()
  else return
  e.preventDefault()
}
async function share() {
  const url = new URL(props.sharePath ?? canonical(wallpaperPath(props.item.slug)), location.href)
  try {
    await navigator.clipboard.writeText(url.href)
    message.value = 'Link copied'
  } catch {
    message.value = url.href
  }
}
const {
  pending: originalBusy,
  error: originalError,
  downloadOriginal,
  cancel: cancelOriginal,
} = useOriginal(
  () => props.item,
  () => emit('request', 'WebP', props.item.size),
)
const canSend = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
const prepared = shallowRef<File>()
const shareNow = ref(false)
const sharing = ref(false)
const busy = ref(false)
let job: AbortController | undefined
function cancelExport() {
  job?.abort()
  job = undefined
  busy.value = false
  prepared.value = undefined
  shareNow.value = false
}
useEventListener('pagehide', () => {
  cancelOriginal()
  cancelExport()
})
watch(crop, cancelExport, { flush: 'sync' })
watch(
  ready,
  (value) => {
    if (!value) cancelExport()
  },
  { flush: 'sync' },
)
function close() {
  cancelExport()
  cancelOriginal()
  emit('close')
}
function original() {
  message.value = ''
  void downloadOriginal()
}

// The retry path must reach navigator.share before any await or network operation.
async function sendPrepared(retry: boolean) {
  const file = prepared.value
  if (!file || !ready.value || sharing.value) return
  const data = { files: [file] }
  const fallback = 'Sharing unavailable. Try Download JPG.'
  shareNow.value = false
  sharing.value = true
  try {
    if (!navigator.canShare?.(data)) {
      message.value = fallback
      return
    }
    if (!retry && navigator.userActivation?.isActive === false) {
      shareNow.value = true
      return
    }
    await navigator.share(data)
    if (prepared.value === file) prepared.value = undefined
  } catch (e) {
    if (prepared.value !== file) return
    const name = (e as Error).name
    if (name === 'NotAllowedError' && !retry) shareNow.value = true
    else if (name !== 'AbortError') message.value = fallback
  } finally {
    sharing.value = false
  }
}

async function download(send = false) {
  if (!ready.value || job || sharing.value) return
  message.value = ''
  const item = props.item
  const selection = { ...crop.value }
  if (!prepared.value) {
    const task = new AbortController()
    job = task
    busy.value = true
    try {
      const blob = await exportJpeg(item.variants.download, selection, task.signal)
      if (job !== task || props.item.id !== item.id) return
      prepared.value = new File([blob], item.name + '.jpg', { type: 'image/jpeg' })
    } catch {
      if (job === task) message.value = 'Could not create the JPG. Try again or save the original.'
      return
    } finally {
      if (job === task) {
        job = undefined
        busy.value = false
      }
    }
  }
  if (send) return sendPrepared(shareNow.value)
  shareNow.value = false
  try {
    saveFile(prepared.value, prepared.value.name)
    emit('request', 'JPG', selection)
    prepared.value = undefined
  } catch {
    message.value = 'Could not save the JPG. Please try again.'
  }
}
let observer: ResizeObserver
onMounted(() => {
  modal.value?.showModal()
  function measure() {
    if (canvas.value)
      display.value = displaySize(canvas.value.getBoundingClientRect(), window.devicePixelRatio)
  }
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(canvas.value!)
})
onBeforeUnmount(() => {
  cancelExport()
  clearNeighbor()
  observer?.disconnect()
  if (canvas.value) canvas.value.width = canvas.value.height = 0
  image.value?.removeAttribute('src')
  modal.value?.close()
})
</script>

<template>
  <dialog
    ref="modal"
    aria-labelledby="wallpaper-title"
    :style="{ '--tint': atmosphere(item) }"
    @cancel.prevent="close"
    @keydown="keys"
  >
    <div class="viewer">
      <header>
        <button class="icon glass" aria-label="Close preview" autofocus @click="close">
          <X />
        </button>
        <span>{{ index + 1 }} / {{ list.length }}</span>
        <button
          class="icon glass"
          aria-label="Copy wallpaper link"
          title="Copy wallpaper link"
          @click="share"
        >
          <Link2 />
        </button>
        <FavoriteButton :name="item.name" :saved="saved" @toggle="emit('toggle')" />
        <button v-if="busy" class="message" @click="cancelExport">Preparing JPG · Cancel</button>
        <button v-else-if="shareNow" class="message" @click="sendPrepared(true)">Share now</button>
        <button v-else-if="message" role="status" class="message" @click="message = ''">
          {{ message }}
        </button>
        <button v-else-if="originalError" class="message" role="status" @click="original">
          {{ originalError }}
        </button>
        <button v-else-if="originalBusy" class="message" @click="cancelOriginal">
          Getting original · Cancel
        </button>
      </header>
      <section class="stage" aria-label="Wallpaper fitting">
        <button
          class="icon glass"
          :disabled="list.length < 2"
          aria-label="Previous wallpaper"
          @click="cycle(-1)"
        >
          <ArrowLeft />
        </button>
        <div class="device" :style="{ aspectRatio: String(ratio), '--clock': 9.5 / ratio + 'cqw' }">
          <img
            v-if="display.width"
            :key="item.id + '-' + attempt"
            ref="image"
            hidden
            :src="
              previewUrl +
              (attempt && !previewUrl.startsWith('/media/v1/') ? '?retry=' + attempt : '')
            "
            :alt="item.alt"
            v-bind="mediaEvents"
            @load="loaded"
            @error="unavailable"
          />
          <canvas
            ref="canvas"
            :aria-description="item.alt"
            tabindex="0"
            :aria-label="
              item.name + '. Use arrow keys to reposition, plus and minus to zoom, 0 to reset.'
            "
            @pointerdown="down"
            @pointermove="drag"
            @pointerup="up"
            @pointercancel="up"
            @lostpointercapture="up"
          />
          <ScreenOverlay v-if="ready" :mode="mode" />
          <div v-else-if="failed" class="failure" role="alert">
            Image unavailable<button class="glass" @click="retry">Retry</button>
          </div>
          <span v-else role="status">Loading…</span>
        </div>
        <button
          class="icon glass"
          :disabled="list.length < 2"
          aria-label="Next wallpaper"
          @click="cycle(1)"
        >
          <ArrowRight />
        </button>
      </section>
      <div class="tools" :class="{ multiline }">
        <div class="eyebrow">{{ item.theme }}</div>
        <h2 id="wallpaper-title" aria-live="polite">{{ item.name }}</h2>
        <div class="choices" role="group" aria-label="Screen preview">
          <button
            v-for="m in ['Clean', 'Lock', 'Home']"
            :key="m"
            :aria-pressed="mode === m"
            @click="mode = m"
          >
            {{ m }}
          </button>
        </div>
        <div class="ratios" role="group" aria-label="Aspect ratio">
          <button v-for="r in ratios" :key="r" :aria-pressed="tall === r" @click="tall = r">
            9:{{ r }}
          </button>
        </div>
        <div class="scale">
          <ZoomIn :size="18" />
          <input
            type="range"
            min="1"
            max="3"
            step=".01"
            :value="crop.zoom"
            aria-label="Zoom"
            @input="zoom(($event.target as HTMLInputElement).valueAsNumber)"
          />
          <output>{{ Math.round(crop.zoom * 100) }}%</output>
          <button
            class="icon"
            aria-label="Reset position and zoom"
            title="Reset position and zoom"
            @click="reset"
          >
            <RotateCcw />
          </button>
        </div>
        <p><Move :size="14" /> Drag to reposition · Overlays stay off downloads</p>
        <div class="actions">
          <button
            class="primary"
            :aria-busy="busy"
            :disabled="!ready || busy || sharing"
            @click="download()"
          >
            <Download /> Download JPG <small>{{ crop.width }} × {{ crop.height }}</small>
          </button>
          <button
            v-if="canSend"
            class="icon glass"
            aria-label="Share cropped JPG"
            :disabled="!ready || busy || sharing"
            @click="download(true)"
          >
            <Share />
          </button>
        </div>
        <a
          :aria-busy="originalBusy"
          :href="item.variants.download.url"
          :download="item.name + '.webp'"
          @click.prevent="original"
          ><Download :size="16" /> Original WebP
          <span>· {{ item.size.width }} × {{ item.size.height }}</span
          ><small>{{ item.variants.download.bytes.toLocaleString('en-US') }} B</small></a
        >
      </div>
    </div>
  </dialog>
</template>
<style scoped>
dialog {
  position: fixed;
  inset: 0;
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  border: 0;
  color: var(--text);
  background: radial-gradient(ellipse at 50% 20%, var(--tint), transparent 65%), var(--canvas);
  overscroll-behavior: contain;
}
dialog::backdrop {
  background: var(--canvas);
}
.viewer {
  display: grid;
  grid-template-rows: auto minmax(232px, 1fr) auto;
  gap: 12px;
  height: 100%;
  padding: max(8px, env(safe-area-inset-top)) var(--gutter) max(6px, env(safe-area-inset-bottom));
  max-width: 1280px;
  margin: auto;
}
header,
.stage,
.actions,
.scale,
.choices,
.ratios,
.tools a,
p {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  position: relative;
  z-index: 2;
}
header span {
  margin-right: auto;
  margin-left: 6px;
  color: var(--muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.message {
  position: absolute;
  top: 110%;
  right: 0;
  padding: 10px 18px;
  font-size: 13px;
  background: var(--raised);
  border: 1px solid var(--line);
  border-radius: 16px;
  max-width: 100%;
  overflow-wrap: anywhere;
  user-select: all;
}
.stage {
  justify-content: space-between;
  min-width: 0;
  container-type: size;
  max-width: 580px;
  width: 100%;
  margin: auto;
  height: 100%;
}
.device {
  height: min(98cqh, calc((100cqw - 108px) * 1.77), 840px);
  position: relative;
  overflow: hidden;
  border-radius: 14% / 6.46%;
  container-type: inline-size;
  background: #100e18;
  box-shadow:
    0 0 0 4px #090910,
    0 0 0 5px #c5b7dc88,
    0 22px 50px #0007;
}
.device img {
  display: none;
}
.device:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 6px;
}
.failure {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  text-align: center;
  gap: 12px;
  font-size: 13px;
}
.failure button {
  border-radius: 24px;
  min-height: 44px;
}

.device span {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--muted);
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
  outline: none;
}
canvas:active {
  cursor: grabbing;
}
.tools {
  container-type: inline-size;
  width: min(100%, 390px);
  min-width: 0;
  margin: auto;
  text-align: center;
}
.eyebrow {
  display: none;
}
h2 {
  font: 550 32px/1.1 var(--serif);
  letter-spacing: -0.025em;
  margin: 0 0 10px;
}
.multiline h2 {
  display: grid;
  overflow: hidden;
  align-items: center;
  height: 2.2em;
  font-size: min(8.5cqw, 30px);
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.choices {
  border-radius: 30px;
  background: #06050b77;
  border: 1px solid var(--line);
  padding: 3px;
  gap: 2px;
}
.choices button,
.ratios button {
  flex: 1;
  min-height: 38px;
  border-radius: 28px;
  font-size: 13px;
  color: var(--muted);
  transition:
    background var(--motion),
    color var(--motion);
}
.choices button[aria-pressed='true'] {
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--text);
}
.ratios {
  margin: 10px 0 2px;
  gap: 6px;
}
.ratios button {
  box-shadow: inset 0 0 0 1px var(--line);
}
.ratios [aria-pressed='true'] {
  background: #c9b1ff19;
  color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.scale {
  padding-left: 10px;
  color: var(--accent);
}
input {
  flex: 1;
  min-width: 0;
  height: 42px;
  accent-color: var(--accent);
  cursor: pointer;
}
output {
  font-size: 13px;
  width: 40px;
  font-variant-numeric: tabular-nums;
}
p,
.tools a {
  justify-content: center;
}
p {
  color: var(--muted);
  font-size: clamp(10px, 3vw, 12px);
  margin: 2px 0 14px;
  gap: 5px;
}
.primary {
  flex: 1;
  padding: 0 8px;
  gap: 8px;
  font-size: 13px;
}
.primary small {
  font-size: 11px;
  font-weight: 550;
  width: 72px;
}
.primary small,
.tools a span {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.actions button:disabled {
  opacity: 1;
}
.tools a small {
  white-space: nowrap;
  font-size: 11px;
  color: var(--muted);
}
@media (max-width: 370px) {
  .tools a {
    gap: 4px;
    font-size: 12px;
  }
  .tools a svg {
    display: none;
  }
}
.tools a {
  min-height: 42px;
  color: var(--accent);
  font-size: 13px;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (min-width: 740px) and (orientation: landscape),
  (min-width: 920px),
  (min-width: 590px) and (max-height: 500px) {
  dialog {
    background: radial-gradient(ellipse at 28% 42%, var(--tint), transparent 62%), var(--canvas);
  }
  .viewer {
    grid-template-columns: 1fr minmax(280px, 38%);
    grid-template-rows: auto minmax(310px, 1fr);
    column-gap: 4vw;
    padding: 16px 4vw 28px;
  }
  header {
    grid-column: 1/-1;
  }
  .stage {
    max-height: 88dvh;
  }
  .tools {
    text-align: left;
  }
  .eyebrow {
    display: flex;
    justify-content: start;
  }
  h2 {
    font-size: min(14cqw, 4vw, 56px);
    margin: 6px 0 24px;
  }
  .multiline h2 {
    font-size: min(12cqw, 4vw, 46px);
  }
  .ratios {
    margin: 16px 0 8px;
  }
  p {
    margin: 6px 0 22px;
  }
  .tools a {
    margin-top: 8px;
  }
}
@media (max-height: 670px) {
  .viewer {
    gap: 6px;
    padding: 6px 12px;
    grid-template-rows: auto minmax(200px, 1fr) auto;
  }
  .eyebrow,
  p {
    display: none;
  }
  .multiline h2 {
    font-size: min(7.5cqw, 22px);
  }
  h2 {
    font-size: 26px;
    margin: 0 0 6px;
  }
  .ratios,
  .tools a {
    margin: 5px 0 0;
  }
  .tools a {
    min-height: 34px;
  }
  .tools {
    text-align: center;
  }
}
@media (min-width: 590px) and (max-height: 500px) {
  .viewer {
    grid-template-rows: auto minmax(268px, 1fr);
    grid-template-columns: 1fr 280px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  dialog[open],
  .device canvas {
    animation: appear 0.26s ease-out;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
}
</style>
