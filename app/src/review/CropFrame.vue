<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import ScreenOverlay from '../components/ScreenOverlay.vue'
import { drawCrop } from '../export'
import { displaySize, type Frame } from '../fit'
import type { Variant } from '../content/schema'

export type Crop = Frame & { ratio: string; clockRisk: boolean; undersized: boolean }
const props = defineProps<{ file: Variant; crop: Crop; mode: string }>()
const ratio = 9 / Number(props.crop.ratio.slice(2))
const image = ref<HTMLImageElement>()
const canvas = ref<HTMLCanvasElement>()
const failed = ref(false)
function paint() {
  const el = canvas.value,
    img = image.value
  if (!el || !img?.naturalWidth || !el.clientWidth) return
  try {
    drawCrop(
      el,
      img,
      props.crop,
      props.file,
      displaySize(el.getBoundingClientRect(), window.devicePixelRatio),
    )
    failed.value = false
  } catch {
    failed.value = true
  }
}
const resize = new ResizeObserver(paint)
onMounted(() => resize.observe(canvas.value!))
onBeforeUnmount(() => resize.disconnect())
</script>
<template>
  <span
    class="device"
    :style="{ aspectRatio: String(ratio), '--clock': 9.5 / ratio + 'cqw', '--ratio': ratio }"
  >
    <img ref="image" alt="" :src="file.url" @load="paint" @error="failed = true" />
    <canvas ref="canvas" aria-hidden="true" />
    <span v-if="failed">Preview unavailable</span>
    <ScreenOverlay v-else :mode="mode" />
  </span>
</template>
<style scoped>
.device {
  display: block;
  position: relative;
  container-type: inline-size;
  border-radius: 12% / 6%;
  overflow: hidden;
  box-shadow:
    0 0 0 1px #ffffff42,
    0 8px 18px #0004;
  background: var(--canvas);
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
}
img {
  display: none;
}
</style>
