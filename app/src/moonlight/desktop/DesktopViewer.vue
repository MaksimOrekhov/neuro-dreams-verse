<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useEventListener, useSwipe } from '@vueuse/core'
import { ArrowLeft, ArrowRight, Download, Heart, Maximize, Monitor, Share2 } from '@lucide/vue'
import { announce, share } from '../state'
import { pad } from '../art'
import { saveFile } from '../../export'
import MoonSelect from '../MoonSelect.vue'
import Title from '../Title.vue'
import { desktop, refreshDesktop, lighting } from './channel'
import { useDesktopFavorites } from './favorites'
import { desktopFile } from './desktopFiles'
import type { Artwork } from './collection'
import DesktopZoom from './DesktopZoom.vue'
import ScreenLayers from './ScreenLayers.vue'

const props = defineProps<{ work: Artwork; position: number; total: number; fromSaved: boolean }>()
const emit = defineEmits<{ close: []; step: [by: number] }>()
const { slugs, toggle, canSave } = useDesktopFavorites()
const saved = computed(() => slugs.value.includes(props.work.slug))
const backButton = ref<HTMLButtonElement>()
const previewButton = ref<HTMLButtonElement>()
const zoom = ref<InstanceType<typeof DesktopZoom>>()
const surface = ref<HTMLElement>()
const modes = ['Clean', 'Windows 11', 'macOS'] as const
const sides = ['Left', 'Right', 'Off'] as const
const fitting = ref(false)
const mode = ref<(typeof modes)[number]>('Clean')
const side = ref<(typeof sides)[number]>('Left')
const bar = ref(true)
function choose(next: (typeof modes)[number]) {
  if (mode.value === next) return
  mode.value = next
  if (next !== 'Clean') side.value = next === 'macOS' ? 'Right' : 'Left'
}
function preview() {
  choose('Clean')
  bar.value = true
  fitting.value = true
  void nextTick(() => backButton.value?.focus({ preventScroll: true }))
}
function back() {
  if (!fitting.value) return emit('close')
  fitting.value = false
  choose('Clean')
  void nextTick(() => previewButton.value?.focus({ preventScroll: true }))
}
const previousLighting = lighting.value
watch(
  () => props.work.lighting,
  (value) => {
    lighting.value = value
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  lighting.value = previousLighting
})
onMounted(() => backButton.value?.focus({ preventScroll: true }))
useEventListener('keydown', (event) => {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    document.querySelector('dialog[open]') ||
    (event.target as Element)?.closest?.('select,input,textarea,[contenteditable]')
  )
    return
  if (event.key === 'Escape') back()
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    emit('step', event.key === 'ArrowLeft' ? -1 : 1)
  else return
  event.preventDefault()
})
let swiped = false
const { direction } = useSwipe(surface, {
  threshold: 44,
  onSwipeStart() {
    swiped = false
  },
  onSwipeEnd() {
    swiped = true
    if (direction.value === 'left' || direction.value === 'right')
      emit('step', direction.value === 'left' ? 1 : -1)
  },
})
function enlarge(event: MouseEvent) {
  if (!swiped || !event.detail) zoom.value?.open()
  swiped = false
}
const broken = ref(false)
const attempt = ref(0)
function retryImage() {
  attempt.value++
  broken.value = false
}
const choice = ref('0')
const resolutions = computed(() =>
  props.work.files.map(({ label }, index) => ({ label, value: String(index) })),
)
const file = computed(() => props.work.files[Number(choice.value)])
const pending = ref(false)
const failed = ref(false)
let task: AbortController | undefined
function cancel() {
  task?.abort()
  task = undefined
  pending.value = false
  failed.value = false
}
watch(
  () => props.work.slug,
  () => {
    broken.value = false
    choice.value = '0'
    cancel()
  },
)
watch(() => file.value?.sha256, cancel)
onBeforeUnmount(cancel)
async function download() {
  const selected = file.value
  if (!selected || pending.value) return
  const slug = props.work.slug
  const controller = new AbortController()
  task = controller
  pending.value = true
  failed.value = false
  const timer = setTimeout(() => controller.abort(), 45000)
  try {
    // Recheck the catalog before fetching a file from an older tab.
    await refreshDesktop(true)
    await nextTick()
    if (!desktop.value || desktop.value.stale || selected.sha256 !== file.value?.sha256)
      throw Error('File no longer available')
    controller.signal.throwIfAborted()
    const blob = await desktopFile(selected, controller.signal)
    controller.signal.throwIfAborted()
    saveFile(blob, slug + '-' + selected.width + 'x' + selected.height + '.' + selected.format)
    announce('Download requested')
  } catch {
    if (task === controller) failed.value = true
  } finally {
    clearTimeout(timer)
    if (task === controller) {
      pending.value = false
      task = undefined
    }
  }
}
</script>

<template>
  <div class="detail" :style="work.lighting">
    <section class="wrap" role="dialog" aria-labelledby="desktop-caption">
      <div class="spread top">
        <button ref="backButton" class="plain" @click="back">
          <ArrowLeft />Back to {{ fitting ? 'artwork' : fromSaved ? 'Saved' : 'Desktop' }}
        </button>
        <div v-if="total > 1" class="pager">
          <button class="round" aria-label="Previous artwork" @click="emit('step', -1)">
            <ArrowLeft />
          </button>
          <span>{{ pad(position + 1) }} / {{ pad(total) }}</span>
          <button class="round" aria-label="Next artwork" @click="emit('step', 1)">
            <ArrowRight />
          </button>
        </div>
      </div>
      <div class="layout">
        <div class="media">
          <button
            v-if="broken"
            class="frame retry"
            :style="{ aspectRatio: work.aspect }"
            @click="retryImage"
          >
            Retry preview
          </button>
          <div
            v-else
            ref="surface"
            class="frame"
            :class="{ square: mode !== 'Clean' }"
            :style="{ aspectRatio: work.aspect }"
          >
            <img
              :key="work.slug + ':' + attempt"
              :src="work.image"
              :alt="work.alt"
              draggable="false"
              @error="broken = true"
            />
            <ScreenLayers v-if="mode !== 'Clean'" :mode="mode" :side="side" :bar="bar" />
            <button class="enlarge" :aria-label="'Enlarge ' + work.title" @click="enlarge" />
          </div>
          <div class="spread tools">
            <button class="plain" :disabled="broken" @click="zoom?.open()">
              <Maximize />Full screen
            </button>
            <button
              class="plain"
              @click="share(work.title, '/desktop?view=' + encodeURIComponent(work.slug))"
            >
              <Share2 /> Share
            </button>
          </div>
        </div>
        <div class="panel">
          <div class="kicker">Desktop {{ fitting || !file ? 'preview' : 'wallpaper' }}</div>
          <h1 id="desktop-caption" aria-live="polite"><Title :text="work.title" /></h1>
          <div v-if="!fitting && (work.description || work.topics.length)" class="release-info">
            <div v-if="work.topics.length" class="kicker">{{ work.topics.join(' · ') }}</div>
            <p v-if="work.description">{{ work.description }}</p>
          </div>
          <template v-if="fitting">
            <div class="segment moon-segments" role="group" aria-label="Preview mode">
              <button
                v-for="name in modes"
                :key="name"
                :aria-pressed="mode === name"
                @click="choose(name)"
              >
                {{ name }}
              </button>
            </div>
            <div class="system-settings" :inert="mode === 'Clean'">
              <div class="icons">
                <span>Icons</span>
                <div class="segment moon-segments" role="group" aria-label="Icon position">
                  <button
                    v-for="name in sides"
                    :key="name"
                    :aria-pressed="side === name"
                    @click="side = name"
                  >
                    {{ name }}
                  </button>
                </div>
              </div>
              <label class="bar"
                ><input v-model="bar" type="checkbox" />Show
                {{ mode === 'macOS' ? 'Dock' : 'taskbar' }}</label
              >
            </div>
          </template>
          <div v-if="file" class="resolution">
            <span>Resolution</span>
            <MoonSelect
              :key="work.slug"
              v-model="choice"
              label="Resolution"
              :options="resolutions"
              :disabled="pending"
              sheet
            />
          </div>
          <p v-else>{{ work.dimensions }} · Preview only</p>
          <div class="buttons">
            <button
              v-if="!fitting"
              ref="previewButton"
              class="button"
              :class="{ primary: !file }"
              @click="preview"
            >
              <Monitor />Preview
            </button>
            <button v-if="file" class="button primary" @click="pending ? cancel() : download()">
              <Download />{{ pending ? 'Cancel' : failed ? 'Retry' : 'Download' }}
            </button>
            <button
              :class="!file && fitting ? 'button primary' : 'round save'"
              :aria-label="saved ? 'Remove from Saved' : 'Save to favorites'"
              :aria-pressed="saved"
              :disabled="!canSave"
              @click="toggle(work.slug)"
            >
              <Heart :fill="saved ? 'currentColor' : 'none'" />
              <template v-if="!file && fitting">{{
                saved ? 'Remove from Saved' : 'Save to favorites'
              }}</template>
            </button>
          </div>
          <p v-if="failed" role="alert">
            This file is unavailable. Try again or choose another size.
          </p>
          <p v-else-if="pending" role="status">Checking the file…</p>
          <p v-else-if="fitting && file">Only the artwork is downloaded.</p>
        </div>
      </div>
    </section>
    <DesktopZoom
      ref="zoom"
      :work="work"
      :multiple="total > 1"
      :mode="mode"
      :side="side"
      :bar="bar"
      @step="emit('step', $event)"
    />
  </div>
</template>
<style scoped>
.detail {
  min-height: calc(100svh - var(--dock));
  background:
    radial-gradient(
      ellipse 75% 65% at 79% 24%,
      color-mix(in srgb, var(--light) 23%, transparent),
      transparent
    ),
    linear-gradient(#0b101e, var(--base));
  padding-top: var(--nav);
  margin-top: calc(-1 * var(--nav));
}
.wrap {
  max-width: 1800px;
  padding-top: clamp(16px, 5vh, 80px);
}
.top {
  margin-bottom: 22px;
  gap: 8px;
}
.top .plain,
.save,
.kicker {
  color: var(--ink);
}
.pager,
.tools,
.buttons,
.icons,
.bar {
  display: flex;
  align-items: center;
  gap: 12px;
}
.pager {
  font-size: var(--size-caption);
  font-variant-numeric: tabular-nums;
  color: var(--faint);
}
.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(350px, 27vw, 455px);
  gap: clamp(36px, 4vw, 82px);
  align-items: center;
}
.media,
.panel {
  min-width: 0;
}
.frame {
  position: relative;
  display: block;
  width: 100%;
  overflow: hidden;
  padding: 0;
  touch-action: pan-y pinch-zoom;
  border-radius: 12px 40px;
  cursor: zoom-in;
  background: var(--surface);
  box-shadow: 0 20px 48px #01030966;
}
.frame::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 1px solid var(--line);
  border-radius: inherit;
  pointer-events: none;
}
.enlarge {
  position: absolute;
  inset: 0;
  touch-action: pan-y pinch-zoom;
  cursor: zoom-in;
  border-radius: inherit;
}
.enlarge:focus-visible {
  outline-offset: -5px;
}
.frame.square {
  border-radius: 6px;
}
.frame.retry {
  cursor: pointer;
}
.frame img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
}
.tools {
  margin-top: 8px;
}
.kicker {
  font-weight: 700;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.15em;
}
.release-info {
  overflow-wrap: anywhere;
  line-height: 1.55;
  font-size: 0.9rem;
}
h1 {
  font-size: clamp(42px, 4.1vw, 76px);
  line-height: 1.04;
  margin: 14px 0 26px;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.buttons {
  margin-top: 14px;
  gap: 10px;
}
.buttons .button {
  flex: 1;
  padding-inline: 8px;
  gap: 7px;
}
.resolution {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 9px;
  font-size: var(--size-label);
}
.resolution .moon-select {
  width: 100%;
  --moon-inset: 10px;
  font-size: var(--size-label);
}
.panel {
  display: flex;
  flex-direction: column;
}
.icons .segment,
.segment > button {
  flex: 1;
}
.system-settings[inert] {
  display: none;
}
@media (min-width: 1001px) {
  /* Center the expanded panel once. Keep the spare space after the actions in Clean. */
  .system-settings[inert] {
    display: block;
    visibility: hidden;
    order: 1;
  }
}
.icons {
  margin-top: 12px;
  gap: 24px;
}
.bar {
  min-height: 44px;
  gap: 8px;
  cursor: pointer;
}
.bar input {
  margin: 0;
  width: 18px;
  height: 18px;
}
.system-settings + .resolution,
.system-settings + p {
  margin-top: 16px;
}
p {
  font-size: var(--size-caption);
  color: var(--faint);
  margin-top: 10px;
}
p[role='alert'] {
  color: var(--error);
}
@media (max-width: 1000px) {
  .wrap {
    max-width: 760px;
    padding-top: 10px;
  }
  .layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .top {
    margin-bottom: 14px;
  }
  h1 {
    margin: 8px 0 18px;
    font-size: clamp(34px, 8.6vw, 46px);
  }
  .frame {
    border-radius: 9px 28px;
  }
  .tools {
    margin-top: 2px;
  }
  .buttons {
    gap: 8px;
  }
}
@media (max-width: 500px) {
  .pager span {
    display: none;
  }
  .pager {
    gap: 6px;
  }
}
@media (max-width: 360px) {
  .buttons .button,
  .resolution .moon-select {
    font-size: 13px;
  }
  .buttons .button {
    gap: 4px;
    padding-inline: 4px;
  }
  .buttons svg.lucide {
    width: 17px;
  }
}
</style>
