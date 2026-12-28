<script setup lang="ts">
import { track } from '../analytics/events'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, Link2, Share } from '@lucide/vue'
import { artOrder, byId, works, type Work } from './catalog'
import { previewLink, workLink } from './art'
import { back, copyLink, share } from './state'
import {
  adjust,
  face,
  initialFrame,
  move,
  nudge,
  picture,
  topClock,
  type Frame,
  type Screen,
} from './crop'
import { useDevice } from './device'
import PreviewPhone from './PreviewPhone.vue'
import PreviewControls from './PreviewControls.vue'
import Heart from './Heart.vue'

defineOptions({ name: 'WallpaperPreview' })
const props = defineProps<{ work: Work }>()
const router = useRouter()
const sequence = computed(() => {
  const available = new Set(works.map((w) => w.id))
  const order = artOrder.value.filter((id) => available.has(id))
  return order.includes(props.work.id) ? order : [...available]
})
const index = computed(() => sequence.value.indexOf(props.work.id))
const phone = ref<InstanceType<typeof PreviewPhone>>()
const ready = ref(false)
const mode = ref<Screen>('Lock')
watch(mode, (value) => track({ event: 'mode_selected', mode: value }))
const device = useDevice(() => props.work)
const ratio = computed(() => device.selected.ratio)
const frame = ref(initialFrame(props.work, ratio.value))
// Loading devices.json rebuilds the menu. Keep the current export alive
// when the selected output dimensions and the crop haven't changed.
const outputSize = computed(() => device.selected.target)
const photo = computed(() => picture(frame.value, outputSize.value))
const clock = ref<number>()
const icons = ref<boolean>()
const eye = computed(() => face(props.work, frame.value).y)
const clockAt = computed(() => clock.value ?? topClock(props.work))
const appsBelow = computed(() => icons.value ?? eye.value < 0.26)
const edits = new Map<number, { frame?: Frame; clock?: number; icons?: boolean }>()
let edited = false

function reset() {
  phone.value?.release()
  edited = false
  frame.value = initialFrame(props.work, ratio.value)
  clock.value = icons.value = undefined
}
function edit(next: Frame) {
  track({ event: next.zoom !== frame.value.zoom ? 'zoom_changed' : 'crop_changed' })
  edited = true
  frame.value = next
}
function zoom(percent: number) {
  edit(adjust(props.work, ratio.value, frame.value, percent))
}
function shift(x: number, y: number) {
  edit(nudge(props.work, frame.value, x, y))
}
function change(direction: number) {
  const list = sequence.value
  if (list.length < 2) return
  const next = list[(index.value + direction + list.length) % list.length]
  void router.replace(previewLink(byId(next)))
}
watch([() => props.work.id, ratio], ([id], [previous]) => {
  let source = edited ? frame.value : undefined
  if (previous !== id) {
    edits.set(previous, {
      frame: source,
      clock: clock.value,
      icons: icons.value,
    })
    const last = edits.get(id)
    source = last?.frame
    clock.value = last?.clock
    icons.value = last?.icons
  }
  edited = !!source
  const center = { x: 0.5, y: 0.5 }
  frame.value = source
    ? move(props.work, ratio.value, source, source.zoom, center, center)
    : initialFrame(props.work, ratio.value)
})

function close() {
  back(workLink(props.work))
}
function keys(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    document.querySelector('dialog[open],.moon-popup')
  )
    return
  const key = event.key
  const target = event.target as HTMLElement
  if (key === 'Escape') close()
  else if (target.matches?.('input,select,textarea,[contenteditable=true]')) return
  else if (target.matches?.('[data-crop]') && key.startsWith('Arrow')) {
    const step = event.shiftKey ? 0.05 : 0.015
    shift(
      (Number(key === 'ArrowRight') - Number(key === 'ArrowLeft')) * step,
      (Number(key === 'ArrowDown') - Number(key === 'ArrowUp')) * step,
    )
  } else if (key === 'ArrowLeft' || key === 'ArrowRight') change(key === 'ArrowLeft' ? -1 : 1)
  else if (key === '+' || key === '=') zoom(frame.value.zoom + 10)
  else if (key === '-') zoom(frame.value.zoom - 10)
  else if (key === '0' || (key === 'Home' && target.matches?.('[data-crop]'))) reset()
  else return
  event.preventDefault()
}

// Only the free space in the header initiates a dismiss gesture.
let swipe: PointerEvent | undefined
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return
  const bar = event.currentTarget as Element
  swipe = event
  bar.setPointerCapture(event.pointerId)
}
function end(event: PointerEvent) {
  if (!swipe || swipe.pointerId !== event.pointerId) return
  const distance = event.clientY - swipe.clientY
  if (distance > 56 && distance > Math.abs(event.clientX - swipe.clientX) * 1.25) close()
  swipe = undefined
}
onMounted(() => window.addEventListener('keydown', keys))
onBeforeUnmount(() => window.removeEventListener('keydown', keys))
</script>

<template>
  <section
    class="editor"
    :data-device="device.selected.value"
    :style="{ '--ratio': photo.output.width / photo.output.height }"
    aria-label="Wallpaper preview"
  >
    <div
      class="bar"
      @pointerdown="begin"
      @pointerup="end"
      @pointercancel="swipe = undefined"
      @lostpointercapture="swipe = undefined"
    >
      <div class="inline">
        <button class="plain" data-act="back" aria-label="Back from preview" @click="close">
          <ArrowLeft /><span>Back</span>
        </button>
        <button
          class="plain"
          data-act="copy"
          aria-label="Copy wallpaper link"
          title="Copy wallpaper link"
          @click="copyLink(workLink(work))"
        >
          <Link2 />
        </button>
      </div>
      <div class="heading">
        <span><span class="qualifier">Wallpaper </span>preview</span>
        <span v-if="sequence.length > 1" class="count"
          >{{ index + 1 }} / {{ sequence.length }}</span
        >
      </div>
      <div class="inline">
        <button
          class="plain"
          data-act="share"
          aria-label="Share artwork"
          title="Share artwork"
          @click="share(work.title, workLink(work))"
        >
          <Share />
        </button>
        <Heart :work="work" />
      </div>
    </div>
    <div class="stage">
      <button
        v-if="sequence.length > 1"
        class="round prev"
        data-act="prev"
        aria-label="Previous artwork"
        @click="change(-1)"
      >
        <ArrowLeft />
      </button>
      <PreviewPhone
        ref="phone"
        :frame="frame"
        :picture="photo"
        :work="work"
        :mode="mode"
        :ratio="ratio"
        :clock="clockAt"
        :apps-below="appsBelow"
        @update:frame="edit"
        @clock="clock = $event"
        @ready="ready = $event"
      />
      <button
        v-if="sequence.length > 1"
        class="round next"
        data-act="next"
        aria-label="Next artwork"
        @click="change(1)"
      >
        <ArrowRight />
      </button>
    </div>
    <PreviewControls
      v-model:mode="mode"
      :work="work"
      :frame="frame"
      :device="device"
      :picture="photo"
      :ready="ready && !device.pending"
      :clock="clockAt"
      :apps-below="appsBelow"
      :near-eyes="Math.abs(clockAt - eye) < 0.125"
      @clock="clock = $event"
      @icons="icons = !appsBelow"
      @zoom="zoom"
      @shift="shift"
      @reset="reset"
    />
  </section>
</template>

<style scoped>
.bar button:focus-visible {
  outline-width: 2px;
  outline-offset: -2px;
  border-radius: 12px;
}
.editor {
  display: grid;
  grid-template-columns: minmax(0, 1.13fr) minmax(0, 1fr);
  grid-template-rows: var(--nav) minmax(286px, 1fr);
  column-gap: clamp(36px, 6vw, 120px);
  align-items: center;
  width: min(100%, 1680px);
  height: calc(100dvh - env(safe-area-inset-top));
  margin: auto;
  padding: 0 max(var(--pad), env(safe-area-inset-right)) env(safe-area-inset-bottom)
    max(var(--pad), env(safe-area-inset-left));
}
.bar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  grid-column: 1 / -1;
  height: 100%;
  font-size: 17px;
  font-weight: 600;
  touch-action: pan-x pinch-zoom;
  user-select: none;
}
.bar .inline:first-child {
  justify-self: start;
  gap: 12px;
}
.bar .inline:last-child {
  justify-self: end;
  gap: 6px;
}
.bar .plain {
  min-width: 44px;
}
.heading {
  display: flex;
  align-items: center;
  gap: 14px;
}
.count {
  font-variant-numeric: tabular-nums;
  font-size: 14px;
  color: var(--faint);
  white-space: nowrap;
}
.stage {
  --gap: clamp(14px, 2.1vw, 48px);
  --side: calc(56px + var(--gap));
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: var(--gap);
  height: 100%;
  padding-block: 2svh 6svh;
  container-type: size;
}
.prev {
  justify-self: end;
}
.next {
  justify-self: start;
}
@media (max-width: 980px) {
  .editor {
    column-gap: 24px;
  }
  .stage {
    --gap: 14px;
    --side: 62px;
  }
}
@media (orientation: portrait), (max-width: 550px) {
  .editor {
    grid-template-columns: 100%;
    grid-template-rows:
      min(var(--nav), 60px) minmax(calc(min(120px / var(--ratio), 260px) + 22px), 1fr)
      auto;
    padding-bottom: max(9px, env(safe-area-inset-bottom));
  }
  .stage {
    --gap: 12px;
    --side: 58px;
    padding-block: 12px 10px;
  }
}
@media (max-width: 740px), (max-height: 540px) {
  .bar {
    font-size: 15px;
    column-gap: 4px;
  }
  .bar .inline:first-child,
  .bar .inline:last-child {
    gap: 2px;
  }
  .bar .plain span {
    display: none;
  }
  .count {
    font-size: 12px;
  }
  .heading {
    justify-self: center;
  }
}
@media (max-width: 470px) {
  .bar {
    position: relative;
    margin-inline: -7px;
  }
  .heading {
    flex-direction: column;
    font-size: 15px;
    line-height: 1.1;
    gap: 2px;
    padding-top: 5px;
  }
  .bar::before {
    content: '';
    position: absolute;
    top: 3px;
    width: 32px;
    height: 3px;
    left: calc(50% - 16px);
    border-radius: 3px;
    background: var(--line);
  }
}
@media (max-width: 350px) {
  .qualifier {
    display: none;
  }
  .heading > span:first-child {
    text-transform: capitalize;
  }
}
@media (max-height: 620px) {
  .editor {
    grid-template-rows:
      50px minmax(calc(min(120px / var(--ratio), 260px) + 22px), 1fr)
      auto;
    padding-bottom: max(6px, env(safe-area-inset-bottom));
  }
}
@media (max-height: 580px) and (orientation: portrait) {
  .editor {
    grid-template-rows:
      44px minmax(calc(min(114px / var(--ratio), 246px) + 20px), 1fr)
      auto;
  }
  .stage {
    padding-block: 9px 11px;
  }
}
@media (min-width: 551px) and (orientation: landscape) and (max-height: 620px) {
  .editor {
    grid-template-rows: 50px minmax(244px, 1fr);
    grid-template-columns: minmax(0, 1fr) minmax(268px, 1fr);
    column-gap: 12px;
  }
  .stage {
    --gap: 12px;
    --side: 56px;
    padding-block: 10px;
  }
}
@media (min-width: 470px) and (max-width: 550px) and (orientation: landscape) and (max-height: 620px) {
  .editor {
    grid-template-rows: 50px minmax(244px, 1fr);
    grid-template-columns: minmax(0, 1fr) minmax(268px, 1fr);
    column-gap: 12px;
  }
  .stage {
    grid-template-columns: 1fr 1fr;
    grid-template-rows: minmax(0, 1fr) auto;
    --side: 6px;
    gap: 10px;
    padding-block: 10px;
  }
  .stage :deep(.phone) {
    grid-area: 1/1/2/-1;
    justify-self: center;
    width: min(calc((100cqh - 54px) * var(--ratio)), calc(100cqw - 2 * var(--side)), 540px);
  }
  .stage .prev,
  .stage .next {
    grid-row: 2;
  }
}
</style>
