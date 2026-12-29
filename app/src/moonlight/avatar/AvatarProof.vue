<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, watchPostEffect, nextTick } from 'vue'
import { ArrowLeft, ArrowRight, Download, Expand, Moon, Sun, Undo2, X, Images } from '@lucide/vue'
import { until } from '@vueuse/core'
import { usePanel } from '../browsePanel'
import { retry, refreshing, degraded } from '../../snapshot'
import { saveFile } from '../../export'
import { announce } from '../state'
import { useRouter } from 'vue-router'
import { works } from '../catalog'
import Brand from '../Brand.vue'
import { paint, encodePng } from './paint'
import { sizes, fitSize } from './model'
import type { Scene } from './scene'

const router = useRouter()
const props = defineProps<{ scene: Scene; destination: string }>()
const emit = defineEmits<{ edit: []; finish: []; failed: [] }>()
const work = props.scene.work,
  h = props.scene.history
const draft = computed(() => h.current)
const output = ref<HTMLCanvasElement>()
const samples = ref<HTMLDivElement>()
const { dialog: alone, open: full, close, opened } = usePanel('avatar-result')
const unavailable = ref(false)
const copy = ref<HTMLCanvasElement>()
const light = ref(false),
  context = ref(false)
const result = ref<HTMLDivElement>()
const state = ref<'idle' | 'busy' | 'ready' | 'error'>('idle')
const fitted = ref(false)
const canFit = computed(
  () => draft.value.crop.width < 1024 && Math.min(work.width, work.height) >= 1024,
)
const busy = computed(() => state.value === 'busy')
const profileSizes = [32, 64, 128]

function sample(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(output.value!, 0, 0, canvas.width, canvas.height)
}

function release(canvas?: HTMLCanvasElement) {
  if (canvas) canvas.width = canvas.height = 0
}
onBeforeUnmount(() => {
  release(output.value)
  release(copy.value)
  samples.value?.querySelectorAll('canvas').forEach(release)
})
watchPostEffect(() => {
  const target = output.value
  if (!target) return
  const { crop, style, size, social } = draft.value
  try {
    paint(target, props.scene.image, crop, style, props.scene.palette, size || 256, social)
    samples.value?.querySelectorAll('canvas').forEach(sample)
    if (opened.value && copy.value) {
      copy.value.width = copy.value.height = target.width
      sample(copy.value)
    }
  } catch {
    emit('failed')
  }
})
watch(draft, () => {
  state.value = 'idle'
})
async function fit() {
  if (fitted.value) h.undo()
  else h.update({ ...draft.value, crop: fitSize(work, draft.value.crop, 1024), size: 1024 })
  fitted.value = !fitted.value
  await nextTick()
  result.value
    ?.closest('section')
    ?.querySelector<HTMLButtonElement>('.format button')
    ?.focus({ preventScroll: true })
}
function update(values: { size?: number; social?: boolean }) {
  if (values.size === draft.value.size || values.social === draft.value.social) return
  fitted.value = false
  h.update({ ...draft.value, ...values })
}
async function download() {
  const target = output.value,
    d = draft.value
  if (busy.value || !target || !d.size) return
  state.value = 'busy'
  unavailable.value = false
  try {
    // A cached API edition may have been withdrawn since the tab was opened.
    if (retry.value) {
      if (refreshing.value) await until(refreshing).toBe(false)
      else await retry.value()
      if (output.value !== target || !target.isConnected) {
        const current = router.currentRoute.value
        if (
          current.name === 'avatar' &&
          current.params.slug === work.slug &&
          current.query.preview === '1' &&
          works.some((item) => item.slug === work.slug)
        ) {
          announce('Gallery updated. Check your preview and download again.')
        }
        return
      }
      if (degraded.value || !works.includes(work)) {
        unavailable.value = true
        throw Error('Artwork unavailable')
      }
    }
    if (!works.includes(work)) throw Error('Artwork unavailable')
    const blob = await encodePng(target)
    if (output.value !== target || draft.value !== d || !target.isConnected) return
    if (!works.includes(work) || refreshing.value || degraded.value) {
      unavailable.value = true
      throw Error('Artwork unavailable')
    }
    const mask = d.social ? 'social' : d.style.shape
    saveFile(blob, [work.slug, d.style.frame.toLowerCase(), mask, d.size].join('-') + '.png')
    state.value = 'ready'
  } catch {
    if (output.value !== target || draft.value !== d) return
    state.value = 'error'
  }
  await nextTick()
  result.value
    ?.querySelector<HTMLButtonElement>('button:last-child')
    ?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="proof">
    <header>
      <button data-act="back" @click="$emit('edit')"><ArrowLeft />Edit</button>
      <div class="brand"><Brand /></div>
      <h1>Avatar <em>preview</em></h1>
      <button @click="$emit('finish')">{{ destination }}<Images /></button>
    </header>
    <div class="desk">
      <div class="stage">
        <button
          class="clean"
          :aria-label="'View ' + work.title + ' avatar alone'"
          :disabled="busy"
          @click="full"
        >
          <canvas ref="output" data-avatar-output @contextlost="$emit('failed')" />
        </button>
        <button :disabled="busy" @click="full"><Expand />View alone</button>
      </div>
      <section class="export">
        <h1>Avatar <em>preview</em></h1>
        <div class="samplemodes moon-segments" role="group" aria-label="Sample view">
          <button :aria-pressed="!context" @click="context = false">Sizes</button
          ><button :aria-pressed="context" @click="context = true">In use</button>
        </div>
        <div class="theme moon-segments" role="group" aria-label="Background">
          <button :aria-pressed="!light" @click="light = false"><Moon />Dark</button>
          <button :aria-pressed="light" @click="light = true"><Sun />Light</button>
        </div>
        <div
          ref="samples"
          class="samples"
          :class="{ light, context, social: draft.social }"
          aria-label="Avatar examples"
          role="group"
        >
          <div class="sizes">
            <figure v-for="n in profileSizes" :key="n">
              <canvas :width="n" :height="n" />
              <figcaption>{{ n }} px</figcaption>
            </figure>
          </div>
          <div class="profile">
            <canvas width="64" height="64" />
            <div><strong>Alex Rivera</strong><small>@alexrivera</small></div>
          </div>
          <div class="message">
            <canvas width="32" height="32" />
            <div>
              <strong>Alex Rivera</strong> <small>2 min ago</small>
              <p>Found my new favorite.</p>
            </div>
          </div>
        </div>
        <div class="spread format">
          <strong>PNG size</strong>
          <button v-if="canFit || fitted" :disabled="busy" @click="fit">
            <Undo2 v-if="fitted" />{{ fitted ? 'Undo fit' : 'Fit 1024 px'
            }}<small v-if="!fitted">Zoom out to include more</small>
          </button>
          <span v-else>{{ draft.crop.width }} px crop</span>
        </div>
        <div class="moon-segments" role="group" aria-label="PNG size">
          <button
            v-for="n in sizes"
            :key="n"
            :disabled="busy || n > draft.crop.width"
            :aria-pressed="n === draft.size"
            @click="update({ size: n })"
          >
            {{ n }} px
          </button>
        </div>
        <label class="safe"
          ><input
            type="checkbox"
            :checked="draft.social"
            :disabled="busy"
            @change="update({ social: !draft.social })"
          />
          <span
            >Square for social apps<small>{{
              draft.social
                ? 'Samples show the circular crop.'
                : 'Fill the corners for apps that crop to a circle.'
            }}</small></span
          >
        </label>
        <div ref="result" aria-live="polite">
          <div v-if="!draft.size">Zoom out in Edit for a 256 px PNG.</div>
          <div v-else-if="state === 'ready'" class="success">
            <button @click="download"><Download />Save again</button>
            <button class="button primary" @click="$emit('finish')">
              Back to {{ destination }}<ArrowRight />
            </button>
          </div>
          <div v-else-if="state === 'error'" class="error spread" role="alert">
            {{
              unavailable
                ? 'Couldn’t verify this artwork. Check your connection.'
                : 'Couldn’t save PNG. Try a smaller size.'
            }}<button @click="download">{{ unavailable ? 'Retry PNG' : 'Retry' }}</button>
          </div>
          <button v-else class="button primary" :disabled="busy" @click="download">
            <Download />{{ busy ? 'Preparing PNG…' : 'Download PNG' }}
          </button>
        </div>
      </section>
    </div>
    <dialog
      ref="alone"
      aria-label="Your avatar"
      @close="!opened && release(copy)"
      @cancel.prevent="close"
      @click.self="close"
    >
      <canvas ref="copy" />
      <button class="round" aria-label="Close" @click="close"><X /></button>
    </dialog>
  </div>
</template>
<style scoped>
.clean {
  width: min(42vw, 58dvh, 840px);
  aspect-ratio: 1;
  margin-bottom: 12px;
}
.export h1 {
  font-size: clamp(46px, min(4.4vw, 7.2dvh), 84px);
}
.export {
  display: grid;
  min-width: 0;
  gap: clamp(8px, 1.15dvh, 18px);
}
.samples {
  color: #fbfcff;
  background: #151b26;
  border-radius: 20px 6px;
  border: 1px solid var(--line);
  padding: clamp(14px, 2.7dvh, 36px);
  display: grid;
  gap: clamp(12px, 1.5dvh, 22px);
}
.light {
  color: #161e2d;
  background: #f2f5fc;
}
.samplemodes {
  display: none;
}
.sizes,
.profile,
.message,
.safe,
.success {
  display: flex;
  align-items: center;
  gap: 14px;
}
.sizes {
  justify-content: space-around;
  align-items: flex-end;
  text-align: center;
}
.sizes canvas {
  margin: auto;
}
.social canvas {
  border-radius: 50%;
}
figcaption,
small {
  font-size: 14px;
  opacity: 0.85;
}
figcaption {
  margin-top: 8px;
}
.profile,
.message {
  border-top: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  padding-top: clamp(12px, 1.5dvh, 22px);
}
.profile {
  font-size: 20px;
}
.message {
  font-size: 14px;
}
.message small {
  margin-left: 8px;
}
.message p {
  color: inherit;
  line-height: 1.4;
}
.profile small,
.safe small {
  display: block;
}
.format span,
.format small {
  color: var(--faint);
  font-size: 14px;
}
.format button {
  color: var(--ink);
  font-size: 0.94em;
}
.format button:has(small) {
  flex-direction: column;
  align-items: end;
  gap: 1px;
}
.safe {
  cursor: pointer;
  padding-left: 9px;
  min-height: 44px;
  font-weight: 600;
}
.safe input {
  padding: 0;
  width: 22px;
  height: 22px;
  cursor: pointer;
  flex: none;
  margin: 0;
}
@media (forced-colors: none) {
  .safe input {
    appearance: none;
    display: grid;
    place-items: center;
    background: transparent;
    border: 1px solid var(--placeholder);
    border-radius: 6px;
  }
  .safe input:checked {
    background: var(--ink);
    border-color: var(--ink);
  }
  .safe input:checked:after {
    content: '';
    width: 5px;
    height: 11px;
    border: solid var(--on-primary);
    border-width: 0 2px 2px 0;
    transform: translateY(-1px) rotate(45deg);
  }
}
.safe small {
  font-weight: 500;
  opacity: 1;
  color: var(--faint);
  margin-top: 3px;
}
.success > button:first-child {
  flex: none;
}
.error {
  color: var(--error);
  display: grid;
  grid-template-columns: 1fr auto;
  min-height: var(--cta);
  font-size: 14px;
  gap: 8px;
}
dialog {
  background: var(--base);
  border: 0;
  max-width: none;
  max-height: none;
  width: 100%;
  height: 100%;
  padding: 0;
}
dialog[open] {
  display: grid;
  place-items: center;
}
dialog canvas {
  width: min(92vw, 86dvh, 1024px);
  height: auto;
}
dialog button {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  right: var(--pad);
}
@media (max-height: 790px) and (min-width: 951px) {
  .samples {
    gap: 9px;
    padding: 12px;
  }
  .profile,
  .message {
    padding-top: 9px;
  }
  .export {
    gap: 7px;
  }
}
@media (max-width: 950px) {
  header {
    grid-template-columns: 1fr auto 1fr;
    padding-inline: var(--pad);
  }
  .proof header h1 {
    font-size: clamp(21px, 6.2vw, 34px);
  }
  .desk {
    grid-template-rows: minmax(0, 1fr) auto;
    min-height: 510px;
  }
  .clean {
    width: min(60cqw, 100cqh - 62px);
    margin: 0;
  }
  .stage {
    margin-bottom: 8px;
  }
  .export {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 6px;
  }
  .export > :not(.samplemodes, .theme) {
    grid-column: 1/-1;
  }
  .samplemodes {
    display: flex;
  }
  .theme .lucide {
    width: 16px;
  }
  .samples {
    padding: 14px 8px;
    min-height: 188px;
    gap: 10px;
    align-content: center;
  }
  .samples:not(.context) :is(.profile, .message),
  .context .sizes {
    display: none;
  }
  .profile {
    border: none;
    padding-top: 0;
  }
  .profile,
  .message {
    margin-inline: 12px;
  }
  .safe {
    padding-left: 10px;
    gap: 12px;
    min-height: 48px;
  }
  .safe small,
  .format small {
    font-size: 13px;
  }
}
@media (max-width: 950px) and (max-height: 700px) {
  .proof .desk {
    min-height: 470px;
  }
  .export {
    gap: 4px;
  }
  .stage {
    margin: 0;
    flex-direction: row;
    gap: 22px;
  }
  .clean {
    width: min(44cqw, 100cqh - 12px);
  }
  .samples {
    min-height: 160px;
    padding: 4px;
  }
  figcaption {
    margin-top: 3px;
    font-size: 13px;
  }
  .safe {
    padding: 0;
    gap: 8px;
  }
}
@media (max-width: 369px) {
  header button {
    gap: 4px;
    font-size: 13px;
  }
  header button:last-child svg {
    display: none;
  }
  .samples {
    padding-inline: 3px;
  }
  .sizes {
    gap: 4px;
  }
  .safe small,
  .format small {
    font-size: 12px;
  }
  .success {
    font-size: 13px;
    gap: 6px;
  }
  .success button {
    gap: 6px;
    padding: 0;
  }
}
@media (max-width: 950px) and (orientation: landscape) and (max-height: 550px) {
  .proof .desk {
    display: block;
    width: calc(100% - var(--pad) * 2);
    min-height: 268px;
    padding-bottom: 4px;
  }
  .stage {
    position: absolute;
    top: env(safe-area-inset-top);
    left: 30%;
    width: 40%;
    height: var(--head);
    container-type: normal;
  }
  .proof header button:last-child {
    grid-column: 3;
  }
  .proof header h1 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .stage .clean {
    display: none;
  }
  .export {
    height: 100%;
    align-content: center;
    grid-template-columns: minmax(242px, 1fr) minmax(250px, 1fr);
    grid-template-rows: auto auto auto auto;
    gap: 4px 3vw;
  }
  .export > :not(.samplemodes, .theme) {
    grid-column: 2;
  }
  .export .samples {
    grid-column: 1;
    grid-row: 2/5;
  }
  .export .format {
    gap: 2px;
    grid-row: 1;
  }
  .export .samplemodes,
  .export .theme {
    grid-row: 1;
    grid-column: 1;
    width: 49%;
  }
  .theme {
    justify-self: end;
  }
  .export .moon-segments button {
    font-size: 13px;
  }
  .sizes {
    gap: 2px;
  }
  .samples {
    padding-inline: 3px;
  }
  figcaption {
    white-space: nowrap;
    font-size: 12px;
  }
  .theme .lucide {
    display: none;
  }
  .safe small {
    font-size: 12px;
  }
}
</style>
