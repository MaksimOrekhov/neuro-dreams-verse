<script setup lang="ts">
import { feedbackHost } from './state'
import { ref, toRef, watch } from 'vue'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ClockArrowDown,
  ClockArrowUp,
  Download,
  Move,
  MoveVertical,
  RotateCcw,
  Share,
  X,
} from '@lucide/vue'
import type { Work } from './catalog'
import { clamp } from './art'
import { downloadOriginal } from './state'
import {
  bottomLimit,
  lowerClock,
  screens,
  topClock,
  type Picture,
  type Frame,
  type Screen,
} from './crop'
import { pixels, type Device } from './device'
import DevicePicker from './DevicePicker.vue'
import { usePreviewJpeg } from './previewJpeg'
import Title from './Title.vue'

const props = defineProps<{
  work: Work
  frame: Frame
  device: Device
  picture: Picture
  ready: boolean
  clock: number
  appsBelow: boolean
  nearEyes: boolean
}>()
const mode = defineModel<Screen>('mode', { required: true })
const emit = defineEmits<{
  zoom: [percent: number]
  reset: []
  shift: [x: number, y: number]
  clock: [position: number]
  icons: []
}>()
const { busy, sharing, canSend, shareNow, exportJpeg, cancel } = usePreviewJpeg(
  () => props.work,
  toRef(props, 'picture'),
)
watch(
  () => props.ready,
  (value) => {
    if (!value) cancel()
  },
  { flush: 'sync' },
)
const editing = ref(false)
const expanded = ref(false)
watch(
  () => props.work.id,
  () => {
    expanded.value = false
    editing.value = false
  },
)
</script>

<template>
  <div class="controls">
    <h1 :class="{ lengthy: work.title.length > 36 }" aria-live="polite">
      <template v-if="work.title.length > 36">
        <button :aria-expanded="expanded" @click="expanded = !expanded">
          <span><Title :text="work.title" /></span><ChevronDown />
        </button>
      </template>
      <Title v-else :text="work.title" />
    </h1>
    <div class="modes" role="group" aria-label="Screen preview">
      <button
        v-for="item in screens"
        :key="item"
        :data-act="item.toLowerCase()"
        :aria-pressed="mode === item"
        @click="mode = item"
      >
        {{ item }}
      </button>
    </div>
    <div class="position">
      <button
        class="plain"
        data-act="move"
        :aria-pressed="editing"
        :aria-label="editing ? 'Done' : 'Move artwork'"
        :title="editing ? 'Done' : 'Move artwork'"
        @click="editing = !editing"
      >
        <Check v-if="editing" /><Move v-else /><span>{{ editing ? 'Done' : 'Move artwork' }}</span>
      </button>
      <button
        v-if="mode === 'Lock'"
        class="plain"
        data-act="clock"
        :aria-label="clock > 0.45 ? 'Clock to top' : 'Lower clock'"
        :title="clock > 0.45 ? 'Clock to top' : 'Lower clock'"
        @click="emit('clock', clock > 0.45 ? topClock(work) : lowerClock)"
      >
        <ClockArrowUp v-if="clock > 0.45" /><ClockArrowDown v-else /><span>{{
          clock > 0.45 ? 'Clock to top' : 'Lower clock'
        }}</span>
      </button>
      <button
        v-else-if="mode === 'Home'"
        class="plain"
        data-act="icons"
        :aria-label="appsBelow ? 'Icons to top' : 'Lower icons'"
        :title="appsBelow ? 'Icons to top' : 'Lower icons'"
        @click="emit('icons')"
      >
        <MoveVertical /><span>{{ appsBelow ? 'Icons to top' : 'Lower icons' }}</span>
      </button>
      <button
        v-if="canSend"
        class="plain send"
        data-act="send"
        :disabled="!ready || busy || sharing"
        :aria-label="shareNow ? 'Share now' : 'Share cropped JPG'"
        title="Share cropped JPG"
        @click="exportJpeg(true)"
      >
        <Share /><span :class="{ retry: shareNow }">{{
          shareNow ? 'Share now' : 'Share JPG'
        }}</span>
      </button>
    </div>
    <DevicePicker :device="device" :output="picture.output" />
    <div v-if="editing" class="adjust fine" role="group" aria-label="Reposition wallpaper">
      <button class="round" aria-label="Move artwork left" @click="emit('shift', -0.025, 0)">
        <ArrowLeft />
      </button>
      <button class="round" aria-label="Move artwork right" @click="emit('shift', 0.025, 0)">
        <ArrowRight />
      </button>
      <button class="round" aria-label="Move artwork up" @click="emit('shift', 0, -0.025)">
        <ArrowUp />
      </button>
      <button class="round" aria-label="Move artwork down" @click="emit('shift', 0, 0.025)">
        <ArrowDown />
      </button>
      <template v-if="mode === 'Lock'">
        <button
          class="round"
          aria-label="Move clock up"
          @click="emit('clock', clamp(clock - 0.025, topClock(work), bottomLimit))"
        >
          <ClockArrowUp />
        </button>
        <button
          class="round"
          aria-label="Move clock down"
          @click="emit('clock', clamp(clock + 0.025, topClock(work), bottomLimit))"
        >
          <ClockArrowDown />
        </button>
      </template>
    </div>
    <div v-else class="adjust">
      <input
        type="range"
        min="100"
        max="300"
        step="1"
        :value="frame.zoom"
        aria-label="Zoom"
        :aria-valuetext="frame.zoom + '%'"
        @input="emit('zoom', ($event.target as HTMLInputElement).valueAsNumber)"
      />
      <output>{{ frame.zoom }}%</output>
      <button
        class="round"
        data-act="reset"
        title="Reset crop"
        aria-label="Reset crop"
        @click="emit('reset')"
      >
        <RotateCcw />
      </button>
    </div>
    <p class="guide" aria-live="polite">
      <template v-if="mode === 'Lock' && nearEyes && clock > topClock(work)"
        >Drag the clock to keep the face clear. Your JPG only includes the artwork.</template
      >
      <template v-else-if="mode === 'Lock'"
        >Drag the clock to move it. Only the artwork goes into your JPG.</template
      >
      <template v-else>Drag to position the artwork. Use the slider or pinch to zoom.</template>
    </p>
    <div ref="feedbackHost" class="files">
      <button v-if="busy" class="button primary" aria-label="Cancel preparing JPG" @click="cancel">
        <X />Cancel JPG
      </button>
      <button
        v-else
        class="button primary"
        :disabled="!ready || sharing"
        data-act="jpg"
        :title="'Download JPG · ' + pixels(picture.output)"
        @click="exportJpeg()"
      >
        <span class="file-label"><Download />Download JPG</span>
        <span class="file-size" data-jpg-size>{{ pixels(picture.output) }}</span>
      </button>
      <a
        class="plain"
        data-act="webp"
        :href="work.variants.download.url"
        :download="work.name + '.webp'"
        :title="work.bytes ? work.bytes.toLocaleString('en-US') + ' B' : undefined"
        @click.prevent="downloadOriginal(work)"
      >
        <span class="file-label">Original WebP</span>
        <span class="file-size">{{ pixels(work) }}</span>
      </a>
      <span class="visually-hidden" aria-live="polite"
        >JPG size {{ pixels(picture.output) }} pixels</span
      >
    </div>
  </div>
</template>

<style scoped>
.controls {
  width: min(100%, 510px);
  min-width: 0;
  padding: 24px 0 5svh;
}
h1 {
  --title-size: clamp(48px, 5.1vw, 82px);
  font-size: var(--title-size);
  margin-bottom: clamp(24px, 4svh, 56px);
}
h1.lengthy {
  font-size: clamp(30px, 3.2vw, 48px);
}
@media (orientation: landscape) and (min-width: 551px) and (min-height: 701px) {
  /* Keep the controls stationary as the artwork title wraps to a second line. */
  h1 {
    min-block-size: calc(2 * var(--title-size) * var(--leading-title, 0.98));
    align-content: end;
  }
}
h1 button {
  display: flex;
  align-items: center;
  text-align: inherit;
  letter-spacing: inherit;
  gap: 8px;
  min-height: 44px;
}
h1 button[aria-expanded='false'] > span {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.08;
}
h1 button[aria-expanded='true'] .lucide {
  transform: rotate(180deg);
}
.modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  background: #0b0f18;
  border: 1px solid var(--line);
  border-radius: 13px;
  padding: 4px;
}
.modes button {
  min-height: 44px;
  color: var(--faint);
  border-radius: 9px;
  font-weight: 610;
}
.modes button:hover,
.position [aria-pressed='true'] {
  color: var(--ink);
}
.modes [aria-pressed='true'] {
  color: var(--ink);
  background: color-mix(in srgb, var(--light) 26%, #131825);
}
.position,
.adjust {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.position {
  margin-block: 8px;
}
.position .plain {
  min-width: 44px;
}
.position .lucide {
  width: 18px;
  height: 18px;
}
.adjust {
  margin-bottom: 12px;
}
.fine button:nth-child(n + 5) {
  color: var(--ink);
  border-color: var(--ink);
}
.fine button:nth-child(5) {
  margin-left: auto;
}
input {
  flex: 1;
  cursor: pointer;
  width: 100%;
  height: 44px;
  min-width: 0;
  margin: 0;
}
output {
  font-variant-numeric: tabular-nums;
  font-size: 15px;
}
.guide {
  font-size: 15px;
}
.files {
  display: grid;
  grid-template-columns: 1.24fr 1fr;
  gap: 8px 12px;
  text-align: center;
  margin-top: clamp(28px, 5svh, 68px);
}
.files .file-size {
  color: var(--faint);
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.files :is(button, a):has(.file-label) {
  flex-direction: column;
  min-height: 64px;
  line-height: 1.28;
  gap: 4px;
}
.file-label {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  justify-content: center;
}
.files .button .file-size {
  color: inherit;
}
.files .plain {
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.files .plain:hover {
  color: var(--ink);
  border-color: var(--ink);
}
.files .button {
  padding-inline: 8px;
}
@media (max-width: 980px), (orientation: portrait), (max-height: 620px) {
  .position {
    margin-block: 0;
  }
  .position .plain {
    font-size: 14px;
    gap: 6px;
  }
  .send span:not(.retry) {
    display: none;
  }
  .send:has(.retry) .lucide {
    display: none;
  }
  .files .button,
  .files .plain {
    font-size: 14px;
    gap: 6px;
  }
  .adjust {
    gap: 7px;
  }
  .fine {
    gap: 4px;
  }
  .fine .round {
    min-width: 44px;
    min-height: 44px;
  }
}
@media (orientation: portrait), (max-width: 550px), (max-height: 620px) {
  .controls {
    justify-self: center;
    padding: 0;
    max-width: 520px;
  }
  h1,
  h1.lengthy {
    margin: 7px 0 10px;
    font-size: clamp(26px, 7vw, 40px);
    text-align: center;
  }
  h1.lengthy {
    font-size: 21px;
  }
  .guide {
    display: none;
  }
  .modes {
    font-size: 14px;
    padding: 3px;
  }
  .position,
  .adjust {
    gap: 8px;
  }
  .adjust {
    margin-bottom: 6px;
  }
  .files {
    margin-top: 0;
    gap: 4px 10px;
  }
  .files .file-size {
    font-size: 13px;
  }
  .files :is(button, a):has(.file-label) {
    min-height: 56px;
    gap: 2px;
  }
}
@media (max-width: 366px), (max-height: 700px) {
  h1 {
    font-size: 23px;
    margin: 6px 0 9px;
  }
  h1.lengthy {
    font-size: 20px;
    margin: 4px 0;
  }
  .position .plain,
  .files .button,
  .files .plain {
    font-size: 13px;
    gap: 4px;
  }
  .position {
    gap: 4px;
  }
  .fine {
    gap: 2px;
  }
  .files .file-size {
    font-size: 12px;
  }
  .adjust {
    margin-bottom: 5px;
  }
}
@media (max-height: 620px) {
  .modes {
    padding: 1px;
  }
  .files {
    row-gap: 2px;
  }
  .files .button {
    padding-inline: 3px;
  }
  .files .file-size {
    line-height: 1.3;
  }
  .position {
    gap: 2px;
  }
  .adjust {
    gap: 4px;
  }
  .fine {
    gap: 0;
  }
  h1 {
    margin: 4px 0 6px;
  }
}
@media (max-height: 700px) {
  .controls {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 44px;
    grid-template-areas: 'name name name' 'move screens clock' 'device device device' 'zoom zoom zoom' 'save save save';
    gap: 4px;
    padding: 0;
  }
  .guide {
    display: none;
  }
  h1 {
    grid-area: name;
    text-align: center;
    margin: 3px 0 5px;
  }
  .modes {
    grid-area: screens;
  }
  .adjust {
    grid-area: zoom;
    margin: 0;
  }
  .files {
    grid-area: save;
    margin-top: 0;
    row-gap: 3px;
  }
  .controls .position {
    display: contents;
  }
  .controls .position span {
    display: none;
  }
  .position button {
    grid-area: clock;
  }
  .position [data-act='move'] {
    grid-area: move;
  }
  .position .send {
    grid-area: zoom;
    justify-self: start;
  }
  .controls:has(.send) .adjust:not(.fine) {
    margin-left: 52px;
  }
  .controls:has(.fine) .send {
    display: none;
  }
  .position .send:has(.retry) .lucide {
    display: block;
    color: var(--ink);
  }
  .position .lucide {
    width: 21px;
    height: 21px;
  }
}
@media (max-height: 370px) and (orientation: landscape) {
  h1,
  h1.lengthy {
    margin: 0;
    font-size: 20px;
  }
  h1.lengthy button[aria-expanded='false'] > span {
    -webkit-line-clamp: 1;
  }
  .controls {
    gap: 2px;
  }
}
@media (max-height: 620px) {
  h1.lengthy {
    margin: 0;
  }
  .files :is(button, a):has(.file-label) {
    min-height: 48px;
    gap: 0;
  }
  .file-label .lucide {
    width: 16px;
    height: 16px;
  }
  .controls {
    gap: 2px;
  }
}
</style>
