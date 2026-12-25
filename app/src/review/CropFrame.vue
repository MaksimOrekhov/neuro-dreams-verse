<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { ImageOff, LoaderCircle } from '@lucide/vue'
import type { Preview } from './previews'
import ScreenOverlay from '../components/ScreenOverlay.vue'
import { drawCrop } from '../export'
import { displaySize, type Frame } from '../fit'
import type { Variant } from '../content/schema'

export type Crop = Frame & { ratio: string; clockRisk: boolean; undersized: boolean }
const props = defineProps<{ file: Variant; preview: Preview; mode: string; enlarged: boolean }>()
const emit = defineEmits<{ paint: [result: 'ready' | 'error'] }>()
const ratio = 9 / Number(props.preview.crop.ratio.slice(2))
const canvas = ref<HTMLCanvasElement>()
let mounted = false
function paint() {
  const el = canvas.value
  const { image: img, state } = props.preview
  if (!mounted || !el || !img || state === 'error' || !el.clientWidth || !el.clientHeight) return
  try {
    drawCrop(
      el,
      img,
      props.preview.crop,
      props.file,
      displaySize(el.getBoundingClientRect(), window.devicePixelRatio),
    )
    emit('paint', 'ready')
  } catch {
    emit('paint', 'error')
  }
}
const resize = new ResizeObserver(paint)
watch(() => props.preview.image, paint, { flush: 'post' })
onMounted(() => {
  mounted = true
  resize.observe(canvas.value!)
  paint()
})
onBeforeUnmount(() => {
  mounted = false
  resize.disconnect()
})
</script>
<template>
  <div class="slot-frame" :style="{ aspectRatio: String(ratio) }">
    <Teleport defer to="#zoom-frame" :disabled="!enlarged">
      <span
        :data-state="preview.state"
        class="device"
        :style="{ aspectRatio: String(ratio), '--clock': 9.5 / ratio + 'cqw', '--ratio': ratio }"
      >
        <canvas
          ref="canvas"
          aria-hidden="true"
          @contextlost="preview.image && emit('paint', 'error')"
        />
        <ScreenOverlay v-if="preview.state === 'ready'" :mode="mode" />
        <span v-else-if="preview.state === 'error'" class="placeholder"
          ><ImageOff :size="22" />Preview unavailable</span
        >
        <span v-else class="placeholder"><LoaderCircle :size="22" />Preparing preview</span>
      </span></Teleport
    >
  </div>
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
.placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 8px;
  background: var(--raised);
  font-size: clamp(12px, 7cqw, 15px);
  color: var(--muted);
  padding: 6px;
  text-align: center;
}
[data-state='error'] .placeholder {
  background: #301b2b;
  color: var(--danger);
}
@media (prefers-reduced-motion: no-preference) {
  [data-state='loading'] .placeholder svg {
    animation: spin 1.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(1turn);
    }
  }
}
</style>
