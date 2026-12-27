<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Download, X } from '@lucide/vue'
import type { Work } from './catalog'
import { dimensions, fileSize } from './browse'
import { usePanel } from './browsePanel'
import { usePreviewJpeg } from './previewJpeg'
import { downloadOriginal, transfer } from './state'
import { publicDocument } from './library'

const props = defineProps<{ work: Work }>()
const ready = ref(!publicDocument)
const trigger = ref<HTMLButtonElement>()
onMounted(() => {
  ready.value = true
})
watch(
  transfer,
  (active, previous) => {
    if (
      !active &&
      previous &&
      (document.activeElement?.closest('.notice') || document.activeElement === document.body)
    ) {
      trigger.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'sync' },
)
const frame = computed(() => ({
  x: 0,
  y: 0,
  width: props.work.width,
  height: props.work.height,
  zoom: 100,
}))
const { busy, exportJpeg, cancel } = usePreviewJpeg(() => props.work, frame)
const { dialog, open, close, opened, drag } = usePanel('download')
watch(opened, (visible) => {
  if (!visible) cancel()
})
let requested: Work | undefined

async function downloadJpg() {
  await exportJpeg()
  if (opened.value) close()
}
function downloadWebp() {
  requested = props.work
  close()
}
// Let Back finish first. A simultaneous blob navigation can cancel the history change in WebKit.
function dismissed() {
  if (requested) void downloadOriginal(requested)
  requested = undefined
}
</script>

<template>
  <a v-if="!ready" class="button" :href="work.variants.download.url" :download="work.name + '.webp'"
    ><Download />Download</a
  >
  <button
    v-else
    ref="trigger"
    class="button"
    aria-haspopup="dialog"
    data-act="download"
    :aria-disabled="!!transfer"
    :aria-busy="!!transfer"
    @click="!transfer && open()"
  >
    <Download />Download
  </button>
  <dialog ref="dialog" aria-label="Download artwork" @cancel.prevent="close" @close="dismissed">
    <div class="bar" v-on="drag">
      <h2>Download</h2>
      <button class="round" aria-label="Close download options" @click="close"><X /></button>
    </div>
    <p>{{ work.title }} · {{ dimensions(work) }}</p>
    <button class="button primary" :disabled="busy" data-act="webp" @click="downloadWebp">
      <Download />Original WebP <span v-if="work.bytes">{{ fileSize(work) }}</span>
    </button>
    <button class="button" data-act="jpg" :disabled="busy" @click="downloadJpg">
      <Download />{{ busy ? 'Preparing JPG…' : 'Download JPG' }}
    </button>
    <button v-if="busy" class="plain" @click="cancel">Cancel</button>
  </dialog>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  touch-action: none;
}
p {
  margin: 12px 0 18px;
  overflow-wrap: anywhere;
}
dialog > .button {
  width: 100%;
  margin-bottom: 12px;
  padding: 8px 12px;
  flex-wrap: wrap;
}
dialog > .button span {
  font-size: 13px;
  font-weight: 500;
}
@media (max-width: 740px) {
  dialog {
    width: 100%;
    max-width: none;
    margin: auto auto 0;
    border-radius: 22px 22px 0 0;
    padding-bottom: calc(16px + env(safe-area-inset-bottom));
  }
}
</style>
