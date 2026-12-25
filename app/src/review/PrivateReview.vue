<script setup lang="ts">
import { ref, nextTick, onMounted, onBeforeUnmount } from 'vue'
import {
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
  const i = cards.findIndex((el) => el.getBoundingClientRect().bottom > innerHeight * 0.28)
  if (cards[0].getBoundingClientRect().top <= innerHeight * 0.28)
    current.value = i < 0 ? works.length - 1 : i
}
onMounted(() => {
  cards.push(...document.querySelectorAll<HTMLElement>('.work'))
  window.addEventListener('scroll', track, { passive: true })
  track()
})
onBeforeUnmount(() => window.removeEventListener('scroll', track))
</script>
<template>
  <main>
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
        <figure v-for="crop in frames[i].crops" :key="crop.ratio">
          <div class="enlarge">
            <CropFrame :file="w.variants.download" :crop="crop" :mode="mode" />
            <button
              :aria-label="'Enlarge ' + crop.ratio + ' · ' + w.title"
              aria-haspopup="dialog"
              @click="enlarge($event, i, crop)"
            >
              <span>{{ crop.ratio }} <Maximize2 :size="14" /></span>
            </button>
          </div>
          <figcaption>
            JPG · {{ crop.width }} × {{ crop.height }}<CropWarnings :crop="crop" />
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
    <section id="summary" tabindex="-1">
      <div class="eyebrow"><CheckCircle2 /> Inspection complete</div>
      <h2>Review summary</h2>
      <dl>
        <div
          v-for="(value, label) in {
            Works: works.length,
            'Checked crops': frames.reduce((n, f) => n + f.crops.length, 0),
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
      <h3 v-if="warnings">Works with warnings</h3>
      <template v-for="(n, i) in counts" :key="i"
        ><a v-if="n" :href="'#work-' + i"
          ><TriangleAlert :size="16" />{{ works[i].title }} ({{ n }}) <ArrowUp :size="15" /></a
      ></template>
      <p>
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
      <template v-if="zoom">
        <div class="row">
          <ReviewMode v-model="mode" /><button
            class="icon"
            aria-label="Close enlarged crop"
            autofocus
            @click="dialog?.close()"
          >
            <X />
          </button>
        </div>
        <CropFrame :file="zoom.work.variants.download" :crop="zoom.crop" :mode="mode" />
        <b>{{ zoom.crop.ratio }} · JPG · {{ zoom.crop.width }} × {{ zoom.crop.height }}</b>
        <CropWarnings :crop="zoom.crop" />
      </template>
    </dialog>
  </main>
</template>
<style src="./review.css"></style>
