<script setup lang="ts">
import { computed, ref, nextTick, onMounted, onBeforeUnmount, watch, watchPostEffect } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ArrowLeftRight,
  Move,
  Crop,
  Undo2,
  Redo2,
  RotateCcw,
  Minus,
  Plus,
  Circle,
  Square,
  SquareRoundCorner,
  Orbit,
} from '@lucide/vue'
import { useEventListener } from '@vueuse/core'
import Brand from '../Brand.vue'
import StudioRange from './StudioRange.vue'
import FrameChooser from './FrameChooser.vue'
import FrameAdjust from './FrameAdjust.vue'
import type { Scene } from './scene'
import { initial, pan, zoom } from './model'
import { paint } from './paint'
import { bind } from './gesture'

const props = defineProps<{ scene: Scene }>()
const emit = defineEmits<{ leave: []; select: []; preview: []; failed: [] }>()
const h = props.scene.history
const work = props.scene.work
const draft = computed(() => h.current)
const percent = computed(() => draft.value.crop.zoom)
const portrait = ref<HTMLCanvasElement>()
const container = ref<HTMLDivElement>()
const panel = ref<'crop' | 'frames' | 'adjust'>(
  draft.value.style.frame === 'Original' ? 'crop' : 'frames',
)
const shapes = [
  ['circle', 'Circle', Circle],
  ['round', 'Rounded', SquareRoundCorner],
  ['square', 'Square', Square],
] as const
const directions = [
  ['left', -1, 0, ArrowLeft],
  ['up', 0, -1, ArrowUp],
  ['down', 0, 1, ArrowDown],
  ['right', 1, 0, ArrowRight],
] as const
const effect = ref('')
let dispose: (() => void) | undefined
onMounted(() => {
  dispose = bind(portrait.value!, work, h)
})
onBeforeUnmount(() => {
  dispose?.()
  if (portrait.value) portrait.value.width = portrait.value.height = 0
})
watchPostEffect((cleanup) => {
  const canvas = portrait.value
  if (!canvas) return
  const { crop, style } = draft.value
  const task = requestAnimationFrame(() => {
    try {
      paint(canvas, props.scene.image, crop, style, props.scene.palette, 1024)
    } catch {
      emit('failed')
    }
  })
  cleanup(() => cancelAnimationFrame(task))
})
watch(
  () => draft.value.style,
  (next, before) => {
    if (next.frame === 'Original' && panel.value === 'adjust') {
      void show(
        'frames',
        document.activeElement?.closest('.adjust') ? '.choices [aria-pressed=true]' : undefined,
      )
    }
    if (next.shape !== before.shape || next.frame !== before.frame) {
      effect.value = ''
      void nextTick(() => {
        effect.value = next.shape !== before.shape ? 'reshape' : 'pulse'
      })
    }
  },
)
function resize(value: number) {
  h.update({ ...draft.value, crop: zoom(work, h.gestureCrop, value) })
}
function shift(x: number, y: number) {
  const step = Math.round(draft.value.crop.width * 0.025)
  h.update({ ...draft.value, crop: pan(work, draft.value.crop, x * step, y * step) })
}
function reset() {
  h.update(initial(work))
  panel.value = 'crop'
}
async function show(panelName: 'crop' | 'frames', focus?: string) {
  panel.value = panelName
  if (focus) {
    await nextTick()
    container.value?.querySelector<HTMLButtonElement>(focus)?.focus({ preventScroll: true })
  }
}
useEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && panel.value === 'adjust' && !document.querySelector('dialog[open]')) {
      e.preventDefault()
      void show('frames', '[data-act=adjust]')
    }
  },
  { capture: true },
)
function switchPanel(e: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const crop = e.key === 'Home' || (e.key !== 'End' && panel.value !== 'crop')
  void show(crop ? 'crop' : 'frames', '.moon-panels [aria-pressed=true]')
}
</script>
<template>
  <div ref="container" class="atelier" :data-panel="panel">
    <header>
      <button aria-label="Back to artwork" data-act="back" @click="$emit('leave')">
        <ArrowLeft /><span>Artwork</span>
      </button>
      <div class="brand"><Brand /></div>
      <h1>Avatar <em>Studio</em></h1>
      <button class="compact-change" aria-label="Change artwork" @click="$emit('select')">
        <ArrowLeftRight />
      </button>
      <div class="history">
        <button aria-label="Undo" title="Undo" :disabled="!h.canUndo" @click="h.undo()">
          <Undo2 />
        </button>
        <button aria-label="Redo" title="Redo" :disabled="!h.canRedo" @click="h.redo()">
          <Redo2 />
        </button>
        <button aria-label="Reset" title="Reset" @click="reset"><RotateCcw /></button>
      </div>
    </header>
    <div class="desk">
      <div class="stage">
        <div class="moon">
          <div class="orbit" aria-hidden="true"><i></i><i></i><i></i></div>
          <canvas
            id="portrait"
            ref="portrait"
            :class="effect"
            width="1024"
            height="1024"
            role="group"
            tabindex="0"
            :aria-label="
              'Position ' +
              work.title +
              '. Use arrows to move, Shift for larger steps and plus or minus to zoom.'
            "
            @animationend="effect = ''"
            @contextlost="$emit('failed')"
          />
        </div>
        <button class="position" title="Show arrow controls" @click="show('crop', '.pan button')">
          <Move /> Drag to reposition
        </button>
        <div class="zoom">
          <button
            class="round"
            aria-label="Zoom out"
            :disabled="percent <= 100"
            @click="resize(percent - 5)"
          >
            <Minus />
          </button>
          <StudioRange
            label="Zoom"
            :value="percent"
            :min="100"
            :max="300"
            :history="h"
            @adjust="resize"
          />
          <button
            class="round"
            aria-label="Zoom in"
            :disabled="percent >= 300"
            @click="resize(percent + 5)"
          >
            <Plus />
          </button>
        </div>
      </div>
      <div class="tools">
        <h1>Avatar <em>Studio</em></h1>
        <button class="source" title="Change artwork" @click="$emit('select')">
          <img :src="work.thumb" alt="" width="38" height="44" /><span>{{ work.title }}</span
          ><b><ArrowLeftRight />Change</b>
        </button>
        <div class="controls">
          <div class="moon-panels" role="group" aria-label="Editing tools" @keydown="switchPanel">
            <button class="plain" :aria-pressed="panel === 'crop'" @click="show('crop')">
              <Crop />Crop
            </button>
            <button class="plain" :aria-pressed="panel !== 'crop'" @click="show('frames')">
              <Orbit />Frames
            </button>
          </div>
          <div class="tool-area">
            <div :key="panel" class="panelbody">
              <div v-if="panel === 'crop'" class="cropbody">
                <div>
                  <strong>Shape</strong>
                  <div class="shapes moon-segments" role="group" aria-label="Shape">
                    <button
                      v-for="[shape, label, icon] in shapes"
                      :key="shape"
                      :aria-pressed="draft.style.shape === shape"
                      @click="h.update({ ...draft, style: { ...draft.style, shape } })"
                    >
                      <component :is="icon" />{{ label }}
                    </button>
                  </div>
                </div>
                <div class="pan spread">
                  <strong>Move artwork</strong>
                  <div>
                    <button
                      v-for="[dir, x, y, icon] in directions"
                      :key="dir"
                      class="round"
                      :aria-label="'Move ' + dir"
                      @click="shift(x, y)"
                    >
                      <component :is="icon" />
                    </button>
                  </div>
                </div>
                <div class="focusline spread">
                  <button class="plain" @click="h.update({ ...draft, crop: initial(work).crop })">
                    <RotateCcw />Refocus
                  </button>
                  <span>{{ draft.crop.width }} × {{ draft.crop.height }} px</span>
                </div>
              </div>
              <FrameChooser
                v-else-if="panel === 'frames'"
                :scene="scene"
                @adjust="panel = 'adjust'"
                @failed="$emit('failed')"
              />
              <FrameAdjust v-else :scene="scene" @back="show('frames', '[data-act=adjust]')" />
            </div>
          </div>
          <button id="avatar-preview" class="button primary preview" @click="$emit('preview')">
            Preview<ArrowRight />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.history,
.pan > div,
.zoom,
.source b {
  display: flex;
  align-items: center;
  gap: 10px;
}
.history button:last-child {
  position: relative;
}
.history button:last-child:before {
  content: '';
  position: absolute;
  left: -6px;
  height: 22px;
  border-left: 1px solid var(--line);
}
.moon {
  width: min(43vw, 65dvh, 880px);
  aspect-ratio: 1;
  position: relative;
  isolation: isolate;
}
#portrait {
  touch-action: none;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
#portrait.moving {
  cursor: grabbing;
}
.orbit {
  position: absolute;
  pointer-events: none;
  inset: -5%;
  z-index: -1;
  border: 1px solid color-mix(in srgb, var(--ink) 26%, transparent);
  border-radius: 50%;
  transform: rotate(-28deg);
}
.orbit:before,
.orbit:after {
  content: '';
  position: absolute;
  inset: 30% -19%;
  border: 1px solid color-mix(in srgb, var(--ink) 30%, transparent);
  border-radius: 50%;
}
.orbit:after {
  transform: rotate(48deg);
  inset: 22% -15%;
  opacity: 0.58;
}
.orbit i {
  position: absolute;
  width: 6px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #fff;
  box-shadow:
    0 0 8px 2px var(--ink),
    0 0 18px 4px var(--light);
}
.orbit i:first-child {
  top: calc(50% - 3px);
  left: -19%;
}
.orbit i:nth-child(2) {
  bottom: -3px;
  left: 50%;
}
.orbit i:last-child {
  right: -1px;
  top: 50%;
  width: 3px;
}
.position {
  margin-top: clamp(22px, 4dvh, 52px);
  font-size: 14px;
  color: var(--faint);
  font-weight: 520;
}
.zoom {
  width: min(78%, 440px);
}
.tools {
  display: grid;
  min-width: 0;
  gap: clamp(12px, 2.1dvh, 25px);
}
.source {
  width: 100%;
  gap: 14px;
  min-width: 0;
}
.source img {
  object-fit: cover;
  object-position: center top;
  border-radius: var(--radius-art);
}
.source span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.source b {
  margin-left: auto;
  color: var(--ink);
  font-size: 0.92em;
  gap: 7px;
}
.controls {
  min-width: 0;
}
.moon-panels {
  height: clamp(46px, 6dvh, 56px);
  gap: 10px;
}
.moon-panels button {
  font-size: inherit;
}
.tool-area {
  min-height: calc(3 * (var(--sample) + 32px) + 2 * var(--frame-gap) + 61px);
  margin-block: clamp(12px, 2.2dvh, 32px);
  display: grid;
  align-content: center;
  grid-template-columns: 100%;
}
.cropbody {
  display: grid;
  gap: clamp(16px, 3dvh, 44px);
}
.shapes {
  margin-top: 14px;
}
.shapes button {
  height: clamp(64px, 11dvh, 124px);
  flex-direction: column;
  gap: 12px;
}
.shapes .lucide {
  width: 26px;
  height: 26px;
  stroke-width: 1.4;
}
.focusline {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.focusline span {
  font-size: 0.9em;
  color: var(--faint);
}
.focusline button {
  color: var(--ink);
}
@media (hover: hover) {
  .source:hover span,
  .focusline button:hover {
    color: var(--ink);
    text-decoration: underline;
  }
  .moon-panels button:hover {
    background: #ffffff0b;
  }
}
@media (min-width: 951px) and (max-height: 790px) {
  .tool-area {
    margin-block: 10px;
  }
  .tools {
    gap: 10px;
  }
}
@media (max-width: 950px) {
  .history {
    gap: 0;
  }
  .history button:last-child:before,
  .position,
  .cropbody > div:first-child strong {
    display: none;
  }
  .desk {
    grid-template-rows: 44px minmax(0, 1fr) auto;
  }
  .tools {
    display: contents;
  }
  .source {
    grid-row: 1;
    gap: 9px;
    font-size: 14px;
  }
  .source img {
    width: 30px;
    height: 34px;
  }
  .stage {
    grid-row: 2;
  }
  .orbit {
    inset: -4%;
  }
  .orbit:before {
    inset: 25% -6%;
  }
  .orbit:after {
    inset: 27% -5%;
  }
  .orbit i:first-child {
    left: -6%;
  }
  .moon {
    margin: auto;
    width: min(88cqw, 100cqh - 94px);
  }
  .zoom {
    width: 100%;
    margin: 0 auto 6px;
  }
  .controls {
    grid-row: 3;
  }
  .moon-panels {
    height: 46px;
  }
  .tool-area {
    min-height: 0;
    height: clamp(156px, 21dvh, 206px);
    margin-block: 8px;
  }
  .cropbody {
    gap: 10px;
    font-size: 14px;
  }
  .shapes {
    margin: 0;
  }
  .shapes button {
    height: 44px;
    flex-direction: row;
  }
  .shapes .lucide {
    width: 17px;
    height: 17px;
  }
  .pan > div {
    gap: 5px;
  }
  .focusline {
    border: 0;
    padding: 0;
  }
  [data-panel='adjust'] .moon-panels {
    display: none;
  }
  [data-panel='adjust'] .tool-area {
    height: calc(46px + clamp(156px, 21dvh, 206px));
  }
}
@media (max-width: 950px) and (max-height: 700px) {
  [data-panel='adjust'] .tool-area {
    height: 185px;
  }
  .moon {
    width: min(85cqw, 100cqh - 66px);
  }
  .zoom {
    margin-bottom: 0;
  }
  .tool-area {
    height: 140px;
    margin-block: 4px;
  }
  .moon-panels {
    height: 45px;
  }
  .cropbody {
    gap: 0;
  }
}
@media (max-width: 369px) {
  .pan {
    font-size: 13px;
  }
  .pan > div {
    gap: 2px;
  }
  .zoom {
    gap: 6px;
  }
  .shapes .lucide {
    width: 14px;
  }
}
@media (max-width: 950px) and (max-height: 550px) and (orientation: landscape) {
  .desk {
    min-height: 264px;
    grid-template-columns: minmax(0, 1fr) minmax(290px, 1.14fr);
    grid-template-rows: 1fr;
    gap: 3vw;
    width: calc(100% - var(--pad) * 2);
  }
  .stage,
  .controls {
    grid-row: 1;
  }
  .source {
    display: none;
  }
  .pan {
    gap: 4px;
    font-size: 13px;
  }
  .pan > div {
    gap: 2px;
  }
  .compact-change {
    display: flex;
  }
  header {
    grid-template-columns: auto 1fr auto auto;
  }
  .tool-area {
    margin-block: 6px;
  }
  .zoom {
    gap: 6px;
  }
}
</style>
