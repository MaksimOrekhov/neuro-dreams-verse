<script lang="ts">
import { onScopeDispose, type ShallowRef } from 'vue'
import { createSharedComposable, useDevicePixelRatio } from '@vueuse/core'

type Box = { width: number; height: number }
// One observer and one resolution listener for the entire grid. The API retry
// contract needs the selected URL in src, including during partial recovery.
const useImageSizes = createSharedComposable(() => {
  const { pixelRatio } = useDevicePixelRatio()
  const slots = new WeakMap<Element, ShallowRef<Box | undefined>>()
  const observer =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver((entries) => {
          for (const entry of entries) {
            const current = slots.get(entry.target)
            if (current && entry.contentRect.width > 0) current.value = entry.contentRect
          }
        })
  onScopeDispose(() => observer?.disconnect())
  return { pixelRatio, slots, observer }
})
</script>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useMediaEvents } from '../snapshot'
import { RefreshCw } from '@lucide/vue'
import type { Work } from './catalog'
import { publicDocument } from './library'

const props = defineProps<{
  work: Work
  small?: boolean
  full?: boolean
  detail?: boolean
  eager?: boolean
  shared?: boolean
}>()
const mediaEvents = useMediaEvents()
const slot = ref<HTMLElement>()
const measured = shallowRef<Box>()
const { pixelRatio, slots, observer } = useImageSizes()
const api = computed(() => props.work.src.startsWith('/media/v1/'))
onMounted(() => {
  const element = slot.value
  if (!element || props.full) return
  // An SSR image can finish before Vue attaches its event listeners.
  const image = element.querySelector('img')
  if (image?.complete) {
    if (image.naturalWidth) ready()
    else failed.value = true
  }
  if (publicDocument && props.detail) return
  measured.value = { width: element.clientWidth, height: element.clientHeight }
  slots.set(element, measured)
  observer?.observe(element)
})
onBeforeUnmount(() => {
  if (slot.value) observer?.unobserve(slot.value)
})

const source = computed(() => {
  const { work, full } = props
  if (full) return work.full
  if (publicDocument && props.detail) return work.src
  const box = measured.value
  if (!box) return publicDocument ? work.thumb : undefined
  if (!box.width || !box.height) return work.src
  // Check both axes for object-fit: cover. Include headroom for hover zoom.
  const scale = pixelRatio.value * 1.06
  const { thumb, preview } = work.variants
  for (const asset of [thumb, preview])
    if (asset.width >= box.width * scale && asset.height >= box.height * scale) return asset.url
  // The download derivative is opt-in on public pages, even on Retina displays.
  return publicDocument ? work.src : work.full
})
const attempt = ref(0)
const failed = ref(false)
const loaded = ref(false)
function url(src: string) {
  return attempt.value && !api.value ? src + '?retry=' + attempt.value : src
}
function retry() {
  failed.value = false
  loaded.value = false
  attempt.value++
}
watch(source, () => {
  failed.value = false
  loaded.value = false
  attempt.value = 0
})
function ready() {
  failed.value = false
  loaded.value = true
}
</script>

<template>
  <div
    ref="slot"
    class="picture"
    :class="{ loading: !failed && !loaded, failed }"
    :aria-busy="!failed && !loaded"
  >
    <img
      v-if="source && (api || !failed)"
      :key="source + ':' + attempt"
      :src="url(source)"
      :data-shared="shared ? work.slug : undefined"
      :alt="work.alt"
      :loading="eager || attempt ? 'eager' : 'lazy'"
      :fetchpriority="eager && !small ? 'high' : 'auto'"
      :width="work.width"
      :height="work.height"
      v-bind="mediaEvents"
      @error="failed = true"
      @load="ready"
    />
    <button v-if="failed" class="plain" :aria-label="'Retry ' + work.title" @click.stop="retry">
      <RefreshCw /> Retry
    </button>
  </div>
</template>

<style scoped>
.picture {
  display: grid;
  place-items: center;
  position: relative;
  background: var(--night);
  overflow: hidden;
}
.picture.loading {
  background: color-mix(in srgb, var(--night) 85%, var(--light));
}
img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--pos);
  min-height: 0;
  min-width: 0;
}
.picture.failed {
  z-index: 3;
}
button {
  position: absolute;
  z-index: 3;
  gap: 4px;
  flex-wrap: wrap;
  min-width: min(100%, 80px);
  min-height: 44px;
  font-size: 14px;
}
</style>
