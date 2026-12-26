<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { Download, RotateCw, LoaderCircle } from '@lucide/vue'
import type { Wallpaper } from '../catalog'
import { useOriginal } from '../composables/original'
import { useLibraryStore } from '../stores/library'

const props = defineProps<{ work: Wallpaper }>()
const library = useLibraryStore()
const ready = ref(false)
const action = ref<HTMLButtonElement>()
const { pending, error, cancel, downloadOriginal } = useOriginal(
  () => props.work,
  () => library.request(props.work.id, 'WebP', props.work.size),
)
useEventListener('pagehide', cancel)
onMounted(() => {
  ready.value = true
})
function stop() {
  cancel()
  action.value?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="original">
    <a
      v-if="!ready"
      class="download"
      :href="work.variants.download.url"
      :download="work.name + '.webp'"
      ><Download :size="18" />Download</a
    >
    <button
      v-else
      ref="action"
      class="download"
      :aria-disabled="pending"
      :aria-busy="pending"
      @click="downloadOriginal"
    >
      <LoaderCircle v-if="pending" :size="18" /><RotateCw v-else-if="error" :size="18" /><Download
        v-else
        :size="18"
      />
      {{ pending ? 'Loading…' : error ? 'Retry' : 'Download' }}
    </button>
    <span role="status">{{
      error
        ? 'Original unavailable'
        : pending
          ? 'Getting WebP'
          : work.size.width + ' × ' + work.size.height + ' · WebP'
    }}</span>
    <button v-if="pending" class="cancel" @click="stop">Cancel</button>
  </div>
</template>
<style scoped>
.original {
  display: flex;
  align-items: center;
  margin-top: 8px;
  min-height: 46px;
  font-size: 14px;
  gap: 6px;
}
.download,
.cancel {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 46px;
}
.download {
  width: 102px;
  flex-shrink: 0;
}
.cancel,
.download:hover {
  color: var(--accent);
}
span {
  font-size: 12px;
  color: #d1cbdc;
}
.cancel {
  margin-left: 4px;
}
@media (max-width: 400px) {
  .download[aria-busy='true'] + span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}
</style>
