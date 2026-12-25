<script setup lang="ts">
import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue'
import {
  ImageOff,
  LoaderCircle,
  RotateCw,
  LockKeyhole,
  TriangleAlert,
  ArrowUp,
  Maximize2,
  X,
  Image as ImageIcon,
  ChevronDown,
  CheckCircle2,
  ArrowDown,
} from '@lucide/vue'
import type { Edition } from '../content/live'
import { usePreviews } from './previews'
import { colors } from '../filters'
import CropFrame, { type Crop } from './CropFrame.vue'
import ReviewMode from './ReviewMode.vue'
import CropWarnings from './CropWarnings.vue'

const props = defineProps<{
  entry: Edition
  frames: { id: number; crops: Crop[] }[]
  unique: number
  total: number
}>()
const { release: r, works } = props.entry
const { groups, ready, count, failed, errors, retry, retrying } = usePreviews(works, props.frames)
const summary = ref<HTMLElement>()
const minHeight = ref<string>()
function clearAnchor() {
  minHeight.value = undefined
}
function retryFailed() {
  const el = summary.value!
  // Keep the bottom of the document anchored when the list of failures shrinks.
  minHeight.value = Math.ceil(window.scrollY + innerHeight) + 'px'
  el.focus({ preventScroll: true })
  retry()
}
const cover = works.find((w) => w.id === r.cover)!
const counts = props.frames.map(({ crops }) =>
  crops.reduce((sum, c) => sum + Number(c.clockRisk) + Number(c.undersized), 0),
)
const warnings = counts.reduce((a, b) => a + b, 0)
const labels = { thumb: 'Thumbnail', preview: 'Preview', download: 'Download' }
const bytes = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? (n / 1024).toFixed(1) + ' KB'
      : (n / 1048576).toFixed(2) + ' MB'
const mode = ref('Lock')
const current = ref(0)
const zoom = ref<{ work: Edition['works'][number]; crop: Crop }>()
const dialog = ref<HTMLDialogElement>()
let trigger: HTMLElement
async function enlarge(event: MouseEvent, i: number, crop: Crop) {
  trigger = event.currentTarget as HTMLElement
  zoom.value = { work: works[i], crop }
  await nextTick()
  dialog.value!.showModal()
}
function restore() {
  zoom.value = undefined
  trigger.focus({ preventScroll: true })
}
const cards: HTMLElement[] = []
function track() {
  if (minHeight.value && summary.value!.getBoundingClientRect().top > innerHeight) clearAnchor()
  const i = cards.findIndex((el) => el.getBoundingClientRect().bottom > innerHeight * 0.28)
  if (i >= 0 && cards[0].getBoundingClientRect().top <= innerHeight * 0.28) current.value = i
}
onMounted(() => {
  cards.push(...document.querySelectorAll<HTMLElement>('.work'))
  window.addEventListener('scroll', track, { passive: true })
  window.addEventListener('resize', clearAnchor)
  track()
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', track)
  window.removeEventListener('resize', clearAnchor)
})
</script>
<template>
  <main :style="{ minHeight }">
    <header>
      <div class="brand">
        <img :src="'./logo.svg'" alt="" width="34" height="34" /><strong
          >NeuroDreams<span>Verse</span></strong
        >
      </div>
      <span class="private"><LockKeyhole :size="14" /> Private review</span>
    </header>
    <section class="hero">
      <img
        :src="cover.variants.preview.url"
        :style="{ objectPosition: cover.landscape }"
        :alt="cover.alt"
      />
      <div>
        <div class="eyebrow">Edition № {{ r.number }} · {{ r.theme }}</div>
        <h1>{{ r.title }}</h1>
        <p>{{ r.description }}</p>
        <div class="facts">
          <span>Unpublished</span><time :datetime="r.publishedAt">{{ r.publishedAt }}</time
          ><span>{{ works.length }} {{ works.length === 1 ? 'work' : 'works' }}</span>
          <a href="#summary"
            ><TriangleAlert v-if="warnings" :size="15" />{{ warnings }}
            {{ warnings === 1 ? 'warning' : 'warnings' }}</a
          >
        </div>
        <div class="cover"><ImageIcon :size="16" /> Cover · {{ cover.title }}</div>
      </div>
    </section>
    <nav id="order" aria-label="Edition works" tabindex="-1">
      <div class="row">
        <h2>Work order</h2>
        <a href="#summary">Review summary <ArrowDown :size="16" /></a>
      </div>
      <div class="tiles">
        <a
          v-for="(w, i) in works"
          :key="w.id"
          :href="'#work-' + i"
          :aria-current="current === i ? 'location' : undefined"
          @click="current = i"
        >
          <img alt="" :src="w.variants.thumb.url" :style="{ objectPosition: w.portrait }" />
          <span
            ><b>{{ i + 1 }} · {{ w.title }}</b>
            <span class="markers"
              ><span v-if="r.cover === w.id">Cover</span
              ><span v-if="counts[i]" class="warn"
                ><TriangleAlert :size="13" />{{ counts[i] }}
                {{ counts[i] === 1 ? 'warning' : 'warnings' }}</span
              ></span
            ></span
          >
        </a>
      </div>
    </nav>
    <article
      v-for="(w, i) in works"
      :id="'work-' + i"
      :key="w.id"
      class="work"
      tabindex="-1"
      :aria-labelledby="'title-' + i"
    >
      <div class="row">
        <span class="eyebrow">Work {{ i + 1 }} of {{ works.length }} · ID {{ w.id }}</span
        ><a href="#order">All works <ArrowUp :size="16" /></a>
      </div>
      <div class="row heading">
        <h2 :id="'title-' + i">{{ w.title }}</h2>
        <ReviewMode v-model="mode" />
      </div>
      <div class="phones">
        <figure v-for="frame in groups[i]" :key="frame.crop.ratio">
          <div class="enlarge">
            <CropFrame
              :key="frame.attempt"
              :file="w.variants.download"
              :preview="frame"
              :mode="mode"
              :enlarged="zoom?.work.id === w.id && zoom.crop.ratio === frame.crop.ratio"
              @paint="frame.state = $event"
            />
            <button
              :aria-label="'Enlarge ' + frame.crop.ratio + ' · ' + w.title"
              aria-haspopup="dialog"
              @click="enlarge($event, i, frame.crop)"
            >
              <span>{{ frame.crop.ratio }} <Maximize2 :size="14" /></span>
            </button>
          </div>
          <figcaption>
            JPG · {{ frame.crop.width }} × {{ frame.crop.height
            }}<CropWarnings :crop="frame.crop" />
          </figcaption>
        </figure>
      </div>
      <div class="assets">
        <div>
          <h3>Asset details</h3>
          <table>
            <thead>
              <tr>
                <th>Variant</th>
                <th>Resolution</th>
                <th>Size</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(file, key) in w.variants" :key="key">
                <th scope="row">{{ labels[key] }}</th>
                <td>{{ file.width }} × {{ file.height }}</td>
                <td>{{ bytes(file.bytes) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="info">
          <div class="focal">
            <span
              >Portrait <b>{{ w.portrait }}</b></span
            ><span
              >Landscape <b>{{ w.landscape }}</b></span
            >
          </div>
          <div class="palette">
            <span v-for="tone in w.palette" :key="tone"
              ><i :style="{ background: colors[tone] }" />{{ tone }}</span
            >
          </div>
          <div class="tags">
            <span v-for="tag in w.tags" :key="tag">{{ tag }}</span>
          </div>
          <p><b>Alt text</b> · {{ w.alt }}</p>
        </div>
      </div>
      <details>
        <summary>Public metadata <ChevronDown :size="16" /></summary>
        <pre>{{ JSON.stringify(w, null, 2) }}</pre>
      </details>
    </article>
    <section id="summary" ref="summary" tabindex="-1">
      <div aria-live="polite" aria-atomic="true" role="status">
        <div v-if="failed" class="eyebrow problem"><ImageOff />Inspection incomplete</div>
        <div v-else-if="ready < count" class="eyebrow"><LoaderCircle />Preparing previews</div>
        <div v-else class="eyebrow"><CheckCircle2 /> Inspection complete</div>
        <div class="progress">
          {{ ready }} of {{ count }} previews ready<span v-if="failed" class="problem">
            · {{ failed }}&nbsp;unavailable</span
          >
        </div>
      </div>
      <h2>Review summary</h2>
      <dl>
        <div
          v-for="(value, label) in {
            Works: works.length,
            'Checked crops': ready,
            'Unique files': unique,
            'Total size': bytes(total),
            Warnings: warnings,
          }"
          :key="label"
        >
          <dt>{{ label }}</dt>
          <dd>{{ value }}</dd>
        </div>
      </dl>
      <div v-if="failed || retrying" class="failures">
        <template v-if="failed">
          <h3>Unavailable previews</h3>
          <p>Some previews could not be displayed. Resolve these issues before confirming.</p>
          <template v-for="(n, i) in errors" :key="i">
            <a v-if="n" :href="'#work-' + i"
              ><ImageOff :size="16" />{{ works[i].title }} ({{ n }})<ArrowUp :size="15"
            /></a>
          </template>
        </template>
        <button class="primary" :disabled="retrying" @click="retryFailed">
          <RotateCw :size="16" />{{ retrying ? 'Retrying previews…' : 'Retry failed previews' }}
        </button>
      </div>
      <h3 v-if="warnings">Works with warnings</h3>
      <template v-for="(n, i) in counts" :key="i"
        ><a v-if="n" :href="'#work-' + i"
          ><TriangleAlert :size="16" />{{ works[i].title }} ({{ n }}) <ArrowUp :size="15" /></a
      ></template>
      <p v-if="ready === count">
        {{
          warnings
            ? 'Check the warnings before confirming in the terminal.'
            : 'Ready for confirmation in the terminal.'
        }}
        This preview cannot publish.
      </p>
      <details>
        <summary>Edition metadata <ChevronDown :size="16" /></summary>
        <pre>{{ JSON.stringify(r, null, 2) }}</pre>
      </details>
      <a href="#order">All works <ArrowUp :size="16" /></a>
    </section>
    <dialog ref="dialog" aria-label="Enlarged crop" @close="restore">
      <div v-if="zoom" class="row">
        <ReviewMode v-model="mode" /><button
          class="icon"
          aria-label="Close enlarged crop"
          autofocus
          @click="dialog?.close()"
        >
          <X />
        </button>
      </div>
      <div id="zoom-frame"></div>
      <template v-if="zoom">
        <b>{{ zoom.crop.ratio }} · JPG · {{ zoom.crop.width }} × {{ zoom.crop.height }}</b>
        <CropWarnings :crop="zoom.crop" />
      </template>
    </dialog>
  </main>
</template>
<style src="./review.css"></style>
