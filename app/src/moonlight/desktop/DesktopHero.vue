<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch, shallowRef } from 'vue'
import { useDocumentVisibility, useElementSize, useMediaQuery, useSwipe } from '@vueuse/core'
import { ArrowLeft, ArrowRight, ArrowUpRight, Monitor, Pause, Play } from '@lucide/vue'
import { pad } from '../art'
import { type Artwork, placement } from './collection'
import { lighting, previews } from './channel'

const props = defineProps<{ slides: Artwork[]; suspended: boolean }>()
const emit = defineEmits<{ open: [art: Artwork] }>()
const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
const visibility = useDocumentVisibility()
const stage = ref<HTMLElement>()
const { width, height } = useElementSize(stage)
const header = ref<HTMLElement>()
onMounted(() => {
  header.value = document.querySelector<HTMLElement>('.mast') ?? undefined
})
const nav = useElementSize(header)
const index = ref(0)
const current = computed(() => props.slides[index.value])
const multiple = computed(() => props.slides.length > 1)
const paused = ref(reduced.value)
const failed = ref(false)
const playing = computed(
  () => multiple.value && !props.suspended && !paused.value && visibility.value === 'visible',
)
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let requested = 0
const displayed = shallowRef<Artwork>()
function schedule() {
  clearTimeout(timer)
  if (playing.value) timer = setTimeout(() => void show(index.value + 1), 7000)
}
async function show(next: number) {
  clearTimeout(timer)
  const ticket = ++generation
  requested = (next + props.slides.length) % props.slides.length
  const item = props.slides[requested]
  failed.value = false
  try {
    const image = new Image()
    image.src = item.image
    await image.decode()
    if (ticket !== generation) return
    index.value = requested
    displayed.value = item
    if (!props.suspended) lighting.value = item.lighting
    schedule()
  } catch {
    if (ticket !== generation) return
    failed.value = true
    paused.value = true
  }
}
function step(by: number) {
  if (!multiple.value) return
  paused.value = true
  void show(requested + by)
}
function view() {
  paused.value = true
  emit('open', current.value)
}
function toggle() {
  if (!paused.value && displayed.value) {
    ++generation
    requested = index.value
  }
  paused.value = !paused.value
}
watch(reduced, (value) => {
  if (value) paused.value = true
})
watch(playing, schedule)
watch(
  () => props.suspended,
  (value) => {
    if (!value && displayed.value) lighting.value = displayed.value.lighting
    if (value && displayed.value) {
      ++generation
      requested = index.value
    }
  },
)
watch(
  () => props.slides,
  () => {
    index.value = 0
    displayed.value = undefined
    void show(0)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  ++generation
  clearTimeout(timer)
  lighting.value = {}
})
const { direction } = useSwipe(stage, {
  threshold: 48,
  onSwipeEnd() {
    if (direction.value === 'left') step(1)
    if (direction.value === 'right') step(-1)
  },
})
const layout = computed(() => placement(current.value, width.value, height.value, nav.height.value))
const words = computed(() => current.value.title.trim().split(/\s+/))
</script>
<template>
  <section
    ref="stage"
    class="cinema"
    aria-label="Featured desktop wallpapers"
    aria-roledescription="carousel"
    tabindex="0"
    @keydown.left.prevent="step(-1)"
    @keydown.right.prevent="step(1)"
    @keydown.space.self.prevent="multiple && toggle()"
  >
    <Transition name="dissolve" :css="!reduced">
      <div v-if="displayed" :key="displayed.id" class="scene" :class="layout.side">
        <img
          :src="displayed.image"
          :alt="displayed.alt"
          :style="{ objectPosition: layout.position }"
        />
      </div>
    </Transition>
    <div
      class="caption"
      :class="layout.side"
      :aria-live="playing ? 'off' : 'polite'"
      aria-atomic="true"
    >
      <div :key="current.id" class="copy">
        <h1>{{ previews.length ? 'Desktop previews' : 'Desktop wallpapers' }}</h1>
        <div>
          <h2 :title="current.title" :class="{ small: current.title.length > 23 }">
            {{ words.slice(0, -1).join(' ') }} <em>{{ words.at(-1) }}</em>
          </h2>
          <p><Monitor />{{ current.dimensions }} <span>·</span> {{ current.theme }}</p>
        </div>
      </div>
    </div>
    <div class="command">
      <button v-if="failed" class="button" @click="show(requested)">Retry preview</button>
      <button v-else class="button primary" :disabled="!displayed" @click="view">
        View artwork <ArrowUpRight />
      </button>
    </div>
    <div v-if="multiple" class="transport">
      <button class="round" aria-label="Previous artwork" @click="step(-1)"><ArrowLeft /></button>
      <span>{{ pad(index + 1) }}</span>
      <div class="ticks" aria-hidden="true">
        <i v-for="(_, i) in slides" :key="i" :class="{ lit: i === index }" />
      </div>
      <span>{{ pad(slides.length) }}</span>
      <button
        class="plain"
        :aria-label="paused ? 'Play slideshow' : 'Pause slideshow'"
        @click="toggle"
      >
        <component :is="paused ? Play : Pause" />
      </button>
      <button class="round" aria-label="Next artwork" @click="step(1)"><ArrowRight /></button>
    </div>
  </section>
</template>
<style scoped>
.cinema {
  position: relative;
  isolation: isolate;
  height: clamp(510px, 44vw, 880px);
  margin-top: calc(-1 * var(--nav));
  touch-action: pan-y pinch-zoom;
  --edge: max(var(--pad), (100% - 1860px)/2);
  --bottom: clamp(24px, 2.25vw, 42px);
}
.cinema:focus-visible {
  outline-offset: -4px;
}
.scene,
.scene::after,
.scene img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.scene {
  z-index: -1;
  --direction: 90deg;
}
.scene.right {
  --direction: 270deg;
}
.scene img {
  object-fit: cover;
}
.scene::after {
  content: '';
  background:
    linear-gradient(180deg, #070910f5, #070910a8 7%, transparent 26%, transparent 62%, var(--base)),
    linear-gradient(var(--direction), #070910fa 1%, #070910bd 27%, transparent 56%);
}
.scene.outside {
  inset: var(--nav) var(--edge) 110px auto;
  width: min(54%, calc(100% - var(--edge) * 2 - min(38%, 760px) - 16px));
  height: auto;
}
.scene.outside img {
  object-fit: contain;
  object-position: center !important;
}
.scene.outside::after {
  display: none;
}
.copy {
  position: absolute;
  left: var(--edge);
  top: var(--nav);
  bottom: 110px;
  width: min(38%, 760px);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 14px;
  text-shadow: 0 2px 18px #000b;
}
.right .copy {
  left: auto;
  right: var(--edge);
  text-align: right;
}
h1 {
  font: 800 13px/1.3 var(--type-interface);
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--ink);
}
h2 {
  font-size: clamp(46px, 6.6vw, 124px);
  line-height: 0.98;
  text-wrap: balance;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  padding: 0.04em 0.03em 0.09em;
}
h2.small {
  font-size: clamp(36px, 4.35vw, 84px);
}
em,
.transport span:first-of-type,
.lit {
  color: var(--ink);
}
p {
  display: flex;
  gap: 9px;
  align-items: center;
  margin-top: 12px;
  font-size: 15px;
  font-weight: 650;
}
p svg {
  width: 16px;
}
.right p {
  justify-content: flex-end;
}
.command,
.transport {
  display: flex;
  gap: 12px;
  align-items: center;
  position: absolute;
  bottom: var(--bottom);
}
.command {
  left: var(--edge);
}
.transport {
  left: 50%;
  transform: translateX(-50%);
  font-size: 14px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
  gap: 10px;
}
.transport span {
  /* The absolutely positioned transport also needs a stable intrinsic width. */
  flex: none;
  width: 1.55em;
  text-align: center;
}
.transport .plain {
  min-width: 44px;
  margin-inline: -9px;
  color: white;
}
.transport .plain svg {
  width: 16px;
  stroke-width: 3;
}
.ticks {
  display: flex;
  gap: 4px;
}
i {
  width: clamp(9px, 1.2vw, 20px);
  height: 3px;
  background: #ffffff61;
  border-radius: 4px;
}
i.lit {
  background: currentColor;
}
@media (prefers-reduced-motion: reduce) {
  /* Override Moonlight's brief button tint when switching slides. */
  .cinema .command button {
    transition: none !important;
  }
}
@media (prefers-reduced-motion: no-preference) {
  h1,
  em,
  .transport span {
    transition: color 0.65s ease;
  }
  .dissolve-enter-active {
    transition: opacity 610ms ease;
  }
  .dissolve-leave-active {
    transition: opacity 610ms ease 90ms;
  }
  .dissolve-enter-from,
  .dissolve-leave-to {
    opacity: 0;
  }
  .copy {
    animation: appear 0.32s 0.26s both;
  }
  @keyframes appear {
    from {
      opacity: 0;
      transform: translateY(5px);
    }
  }
}
@media (min-width: 741px) and (max-width: 1000px) {
  .transport {
    left: auto;
    right: var(--edge);
    transform: none;
  }
  .copy {
    width: 37%;
  }
  p {
    gap: 6px;
    font-size: 13px;
  }
}
@media (max-width: 740px) {
  .cinema {
    margin: 0 var(--pad);
    height: auto;
    display: flex;
    flex-direction: column;
  }
  .cinema::before {
    content: '';
    aspect-ratio: 16/9;
  }
  .scene,
  .scene.outside {
    inset: 0;
    width: 100%;
    height: auto;
    aspect-ratio: 16/9;
    bottom: auto;
  }
  .scene img {
    object-fit: contain;
    object-position: center !important;
    border-radius: 12px 40px;
  }
  .scene::after {
    display: none;
  }
  .caption {
    order: 2;
    margin-top: 10px;
  }
  .copy,
  .right .copy {
    position: static;
    width: 100%;
    text-align: left;
    gap: 9px;
  }
  h1 {
    font-size: 11px;
  }
  h2,
  h2.small {
    font-size: clamp(28px, 9vw, 45px);
    white-space: nowrap;
    display: block;
    text-overflow: ellipsis;
  }
  p,
  .right p {
    justify-content: flex-start;
    font-size: 13px;
    margin-top: 4px;
    gap: 7px;
  }
  .transport,
  .command {
    position: static;
    transform: none;
  }
  .transport {
    order: 1;
    justify-content: center;
    gap: 7px;
    margin-top: 4px;
  }
  .transport .round {
    border: none;
    background: none;
  }
  .transport .round:first-child {
    margin-right: auto;
  }
  .transport .round:last-child {
    margin-left: auto;
  }
  .ticks {
    gap: 3px;
  }
  i {
    width: clamp(6px, 2.6vw, 15px);
  }
  .command {
    order: 3;
    margin-top: 12px;
    gap: 6px;
  }
  .command .button {
    padding-inline: 13px;
  }
}
</style>
