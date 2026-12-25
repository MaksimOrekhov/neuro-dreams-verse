<script setup lang="ts">
import { atmosphere } from '../atmosphere'
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useDocumentVisibility, useElementVisibility } from '@vueuse/core'
import emblaCarouselVue from 'embla-carousel-vue'
import { slideClock } from '../clock'
import { useReducedMotion } from '../motion'
import Fade from 'embla-carousel-fade'
import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play, Sparkles } from '@lucide/vue'
import { type Wallpaper } from '../catalog'
import { snapshot, useMediaEvents } from '../snapshot'
const featured = computed(() => snapshot.value.featured)
import FavoriteButton from './FavoriteButton.vue'

const mediaEvents = useMediaEvents()
const props = defineProps<{ saved: number[]; previewing: boolean }>()
defineEmits<{ preview: [item: Wallpaper]; toggle: [id: number]; collection: [theme: string] }>()

const delay = 7000
const reduced = useReducedMotion()
const visibility = useDocumentVisibility()
const paused = ref(reduced.value)
const index = ref(0)
// Reserve the same title block across the entire carousel, including crossfades.
const multiline = computed(() => featured.value.some((item) => item.name.length > 14))
const current = computed(() => featured.value[index.value])
const hovering = ref(false)
const keyboard = ref(false)
const dragging = ref(false)
const clock = slideClock(delay)
const meter = ref<HTMLElement>()
let frame = 0
const [viewport, api] = emblaCarouselVue(
  computed(() => ({
    loop: true,
    duration: reduced.value ? 0 : 35,
    watchSlides: false,
    watchFocus: false,
  })),
  [Fade()],
)
const inView = useElementVisibility(viewport)
const canPlay = computed(
  () =>
    inView.value &&
    !paused.value &&
    !props.previewing &&
    !hovering.value &&
    !dragging.value &&
    !keyboard.value &&
    visibility.value === 'visible',
)

function paint(progress: number) {
  meter.value?.style.setProperty('--remaining', String(1 - progress))
}
function tick(now: number) {
  if (!canPlay.value) return
  const progress = clock.progress(now)
  if (progress >= 1) {
    clock.reset(now)
    api.value?.scrollNext(reduced.value)
  } else paint(progress)
  frame = requestAnimationFrame(tick)
}
function sync() {
  cancelAnimationFrame(frame)
  const now = performance.now()
  if (api.value && canPlay.value) {
    clock.resume(now)
    frame = requestAnimationFrame(tick)
  } else clock.pause(now)
}
onBeforeUnmount(() => cancelAnimationFrame(frame))
function select() {
  index.value = api.value?.selectedScrollSnap() ?? 0
  clock.reset(performance.now())
  paint(0)
}
function step(direction: number) {
  if (direction > 0) api.value?.scrollNext(reduced.value)
  else api.value?.scrollPrev(reduced.value)
}
function togglePlay() {
  paused.value = !paused.value
  if (!paused.value) {
    hovering.value = false
    keyboard.value = false
  }
}
function enter(event: PointerEvent) {
  if (event.pointerType === 'mouse') hovering.value = true
}
function onFocus(event: FocusEvent) {
  keyboard.value = (event.target as HTMLElement).matches(':focus-visible')
}
watch(reduced, (mode) => {
  if (mode) paused.value = true
})
watch(canPlay, sync)
watch(api, (instance) => {
  if (!instance) return
  instance
    .on('select', select)
    .on('reInit', sync)
    .on('pointerDown', () => {
      dragging.value = true
    })
    .on('pointerUp', () => {
      dragging.value = false
    })
  sync()
})
</script>

<template>
  <div class="stage" :style="{ '--ambient': atmosphere(current) }">
    <section
      class="feature"
      aria-roledescription="carousel"
      aria-label="Featured wallpapers"
      @pointerenter="enter"
      @pointerleave="hovering = false"
      @focusin="onFocus"
      @focusout="keyboard = false"
      @keydown.left.prevent="step(-1)"
      @keydown.right.prevent="step(1)"
    >
      <div ref="viewport" class="viewport" aria-hidden="true">
        <div class="slides">
          <div
            v-for="(item, i) in featured"
            :key="item.id"
            class="slide"
            :style="{
              '--tint': atmosphere(item),
              '--portrait': item.portrait,
              '--landscape': item.landscape,
            }"
          >
            <img
              v-if="
                i === index ||
                i === (index + 1) % featured.length ||
                i === (index + featured.length - 1) % featured.length
              "
              :src="item.src"
              alt=""
              :fetchpriority="i === index ? 'high' : 'auto'"
              draggable="false"
              v-bind="mediaEvents"
            />
          </div>
        </div>
      </div>
      <div class="shade"></div>
      <a
        class="theme-link glass"
        :class="{ wrap: current.release.title.length > 14 }"
        :href="'#/collections/' + current.release.slug"
        :aria-label="'Open ' + current.release.title + ' collection'"
        @click.exact.prevent="$emit('collection', current.release.id)"
      >
        <span class="release-name">{{ current.release.title }}</span>
        <span class="release-label">Collection</span>
        <ArrowUpRight :size="16" />
      </a>
      <div class="feature-title" :class="{ multiline }">
        <span class="eyebrow"><Sparkles /> Featured wallpaper</span>
        <h1 :aria-live="canPlay ? 'off' : 'polite'">
          <Transition name="title">
            <span
              :key="current.id"
              :class="{ long: current.name.length > 9, extended: current.name.length > 14 }"
              >{{ current.name }}</span
            >
          </Transition>
        </h1>
      </div>
      <div class="actions">
        <button class="primary" @click="$emit('preview', current)">
          Preview <ArrowUpRight class="preview-arrow" />
        </button>
        <FavoriteButton
          :name="'featured wallpaper'"
          :saved="saved.includes(current.id)"
          @toggle="$emit('toggle', current.id)"
        />
      </div>
      <div ref="meter" class="controls">
        <button
          class="icon"
          :aria-label="paused ? 'Play slideshow' : 'Pause slideshow'"
          @click="togglePlay"
        >
          <svg class="ring" viewBox="0 0 42 42" aria-hidden="true">
            <circle cx="21" cy="21" r="19" pathLength="1" />
          </svg>
          <Play v-if="paused" /><Pause v-else />
        </button>
        <div class="position" aria-hidden="true">
          <span>{{ String(index + 1).padStart(2, '0') }}</span>
          <div class="track"><div></div></div>
          <span>{{ String(featured.length).padStart(2, '0') }}</span>
        </div>
        <button class="icon glass" aria-label="Previous wallpaper" @click="step(-1)">
          <ChevronLeft />
        </button>
        <button class="icon glass" aria-label="Next wallpaper" @click="step(1)">
          <ChevronRight />
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.stage {
  position: relative;
  isolation: isolate;
}
.stage::before {
  content: '';
  position: absolute;
  inset: -10% -1% -8%;
  background: var(--ambient);
  mask-image: radial-gradient(ellipse at 60% 48%, black 46%, transparent 73%);
  filter: blur(38px);
  opacity: 0.64;
  transition: background-color 800ms ease;
  pointer-events: none;
}
.theme-link {
  position: absolute;
  top: var(--inset);
  left: var(--inset);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 42px;
  min-width: 112px;
  max-width: calc(100% - 2 * var(--inset) - 52px);
  padding: 6px 12px;
  overflow-wrap: anywhere;
  font-weight: 550;
  font-size: 13px;
  border-radius: var(--pill);
  background: #150e23a3;
  transition: background var(--motion);
}
.release-label {
  display: none;
}
@media (max-width: 699px) {
  .wrap .release-name {
    display: none;
  }
  .wrap .release-label {
    display: inline;
  }
  .multiline h1 {
    margin-top: 3px;
  }
  .multiline {
    bottom: calc(var(--bottom) + 52px);
  }
  .theme-link.wrap {
    min-width: 0;
    padding-inline: 10px;
    gap: 4px;
    font-size: 12px;
  }
  .theme-link svg {
    flex: none;
  }
}
.theme-link:hover {
  background: #322840;
}
@media (min-width: 700px) {
  .theme-link {
    top: 9%;
  }
}

.feature {
  --inset: clamp(16px, 5vw, 28px);
  --bottom: 22px;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: var(--radius-xl);
  height: clamp(360px, 108vw, 480px);
  background: #181220;
  container-type: inline-size;
  color: #fff;
  /* Clip once. No stacked borders or individually rounded images. */
  clip-path: inset(0 round var(--radius-xl));
}
.viewport,
.shade {
  position: absolute;
  inset: -2px;
  overflow: hidden;
}
.viewport {
  cursor: grab;
}
.viewport:active {
  cursor: grabbing;
}
.slides {
  display: flex;
  height: 100%;
  touch-action: pan-y pinch-zoom;
}
.slide {
  flex: 0 0 100%;
  min-width: 0;
  position: relative;
  background: var(--tint);
}
.slide img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--portrait);
  user-select: none;
}
.shade {
  pointer-events: none;
  background: linear-gradient(0deg, #0d091bef 1%, #10091c91 30%, transparent 67%);
}
.feature-title {
  position: absolute;
  right: var(--inset);
  bottom: calc(var(--bottom) + 60px);
  left: var(--inset);
  pointer-events: none;
}
.eyebrow {
  color: #f3e7ff;
  text-shadow: 0 1px 5px #090615;
}
.eyebrow svg {
  width: 15px;
  height: 15px;
}
/* The eyebrow and controls must stay still for every title and during font swap. */
h1 {
  position: relative;
  height: 1.07em;
  width: 100%;
  font: 500 clamp(42px, 15cqw, 76px)/1.07 var(--serif);
  margin: 7px 0 0;
  letter-spacing: -0.045em;
  text-shadow: 0 2px 20px #140b2e44;
}
h1 span {
  position: absolute;
  inset: 0 auto 0 0;
  display: flex;
  align-items: center;
  white-space: nowrap;
}
h1 .long {
  font-size: min(12.4cqw, 66px);
}
h1 .extended {
  letter-spacing: -0.02em;
  max-width: 100%;
  font-size: min(8.3cqw, 60px);
  white-space: normal;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.title-enter-active,
.title-leave-active {
  transition: opacity var(--motion);
}
.title-enter-from,
.title-leave-to {
  opacity: 0;
}
.actions,
.controls,
.position {
  display: flex;
  align-items: center;
}
.actions,
.controls {
  position: absolute;
  bottom: var(--bottom);
  height: 46px;
}
.actions {
  left: var(--inset);
  gap: 10px;
}
.controls {
  right: var(--inset);
  gap: 6px;
}
.controls button:first-child {
  position: relative;
}
.controls .icon:first-child svg:not(.ring) {
  width: 16px;
  fill: currentColor;
}
.position {
  display: none;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  gap: 12px;
}
.position span {
  display: block;
  width: 2ch;
  min-width: 19px;
  text-align: center;
}
.position span:last-child {
  color: #d7cde2;
}
.track {
  width: 76px;
  height: 2px;
  background: #fff3;
}
.track div {
  height: 100%;
  background: var(--accent);
  transform-origin: left;
  transform: scaleX(var(--remaining, 1));
}
.controls .icon .ring {
  display: none;
  pointer-events: none;
  position: absolute;
  inset: 0;
  width: 42px;
  height: 42px;
  transform: rotate(-90deg);
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-dasharray: 1;
  stroke-dashoffset: calc(1 - var(--remaining, 1));
}
@media (max-width: 699px) {
  .controls .icon .ring {
    display: block;
  }
}
@media (max-width: 699px) {
  .feature {
    --inset: clamp(12px, 4vw, 22px);
  }
  .controls {
    display: contents;
  }
  .controls .icon {
    position: absolute;
    right: var(--inset);
    bottom: calc(var(--bottom) + 2px);
  }
  .controls .icon:nth-last-child(2) {
    right: calc(var(--inset) + 48px);
  }
  .controls .icon:first-child {
    position: absolute;
    top: var(--inset);
    bottom: auto;
    background: #10091d88;
    backdrop-filter: blur(10px);
  }
}
@container (max-width:355px) {
  .actions {
    gap: 6px;
  }
  .primary {
    padding: 0 12px;
    gap: 6px;
  }
  .controls .icon:nth-last-child(2) {
    right: calc(var(--inset) + 46px);
  }
}
@media (min-width: 700px) {
  .feature {
    --inset: 5%;
    --bottom: 14%;
    height: clamp(340px, 31vw, 468px);
  }
  .slide {
    background: linear-gradient(115deg, #100d1c 0%, var(--tint) 75%);
  }
  .slide img {
    left: auto;
    width: 78%;
    object-position: var(--landscape);
    mask-image: linear-gradient(90deg, transparent 1%, black 46%);
  }
  .shade {
    background:
      linear-gradient(0deg, #10081f99, transparent 40%),
      linear-gradient(90deg, #13102144, transparent 70%);
  }
  .feature-title {
    bottom: calc(var(--bottom) + 72px);
  }
  h1 {
    font-size: clamp(62px, 8.5cqw, 106px);
    margin-top: 16px;
  }
  h1 .long {
    font-size: 7.1cqw;
  }
  .multiline h1 {
    height: min(11.6cqw, 124px);
    margin-top: 8px;
  }
  h1 .extended {
    max-width: 53%;
    font-size: min(5.8cqw, 62px);
    line-height: 1;
  }
  .actions {
    gap: 14px;
  }
  .position {
    display: flex;
    margin-right: 14px;
  }
  .controls {
    bottom: 7%;
    right: 3.5%;
    gap: 9px;
  }
}
</style>
