<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { SliderRange, SliderRoot, SliderThumb, SliderTrack, SwitchRoot, SwitchThumb } from 'reka-ui'
import { Clock3, Download, MoveHorizontal, Link2, X } from '@lucide/vue'
import {slug} from '../navigation'
import type { Wallpaper } from '../catalog'

const props = defineProps<{ item: Wallpaper, shareable?:boolean }>()
const shared = ref('')
async function share(){
  const url = new URL(location.pathname,location.origin)
  url.hash = '/wallpapers?art='+slug(props.item.name)
  try {
    await navigator.clipboard.writeText(url.href)
    shared.value = 'Link copied'
  } catch {
    shared.value = url.href
  }
}
const emit = defineEmits<{ close: [] }>()
const modal = ref<HTMLDialogElement>()
const image = ref<HTMLImageElement>()
const clock = ref(true)
const position = ref([50])
const size = ref({ width: 0, height: 0 })
const error = ref('')
const fraction = computed(() => (position.value[0] ?? 50) / 100)
const aspect = 9 / 19.5

onMounted(() => modal.value?.showModal())

function loaded() {
  const img = image.value
  if (!img) return
  const height = Math.min(img.naturalHeight, Math.round(img.naturalWidth / aspect))
  size.value = { width: Math.round(height * aspect), height }
}

function download() {
  const img = image.value
  if (!img || !size.value.height) return
  error.value = ''
  try {
    const canvas = document.createElement('canvas')
    canvas.width = size.value.width
    canvas.height = size.value.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    const left = Math.round((img.naturalWidth - canvas.width) * fraction.value)
    const top = Math.round((img.naturalHeight - canvas.height) / 2)
    context.drawImage(img, -left, -top)
    const link = document.createElement('a')
    link.download = props.item.name + '.jpg'
    link.href = canvas.toDataURL('image/jpeg', 0.96)
    link.click()
  } catch {
    error.value = 'Could not create the JPG. Please try again.'
  }
}
</script>

<template>
  <dialog ref="modal" aria-labelledby="wallpaper-title" @close="emit('close')" @click.self="modal?.close()">
    <div class="preview-content">
      <button class="icon dismiss" aria-label="Close preview" autofocus @click="modal?.close()">
        <X :size="20" />
      </button>
      <div class="device">
        <img ref="image" :src="item.src" :alt="item.name" :style="{ objectPosition: fraction * 100 + '% center' }"
          @load="loaded" @error="error = 'Unable to load this wallpaper.'">
        <time :class="{ hidden: !clock }" aria-hidden="true">09:41</time>
      </div>
      <div class="tools">
        <p class="theme">{{ item.theme }}</p>
        <button v-if="shareable" class="icon share" aria-label="Copy wallpaper link" title="Copy wallpaper link" @click="share"><Link2 :size="19"/></button>
        <p v-if="shared" role="status" class="shared">{{shared}}</p>
        <h2 id="wallpaper-title">{{ item.name }}</h2>
        <div class="row">
          <label for="lock-clock"><Clock3 :size="17" /> Show clock</label>
          <SwitchRoot id="lock-clock" v-model="clock" class="switch" aria-label="Show clock">
            <SwitchThumb class="knob" />
          </SwitchRoot>
        </div>
        <div class="row">
          <span><MoveHorizontal :size="17" /> Position</span>
          <SliderRoot v-model="position" class="slider" :min="0" :max="100" :step="1">
            <SliderTrack class="track"><SliderRange class="range" /></SliderTrack>
            <SliderThumb class="thumb" aria-label="Position" />
          </SliderRoot>
        </div>
        <button class="primary" :disabled="!size.height" @click="download">
          <Download :size="17" /> Download JPG
        </button>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-else-if="size.height" class="note">{{ size.width }} × {{ size.height }} px · Clock excluded</p>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  position: fixed;
  inset: 0;
  margin: auto;
  padding: 0;
  width: min(94vw, 406px);
  max-width: 100vw;
  max-height: 94dvh;
  border: 1px solid var(--line);
  border-radius: 26px;
  color: var(--text);
  background: radial-gradient(ellipse at 30% 0%, #9974fa1c, transparent 70%), var(--surface);
  box-shadow: 0 34px 100px #0009;
  overscroll-behavior: contain;
}
dialog::backdrop { background: #07060ec9; backdrop-filter: blur(16px) }
.preview-content {
  display: grid;
  padding: 22px;
  align-items: center;
  gap: 18px;
}
.share {position:absolute;top:10px;left:10px}
.shared {font-size:13px;color:var(--accent);overflow-wrap:anywhere;user-select:all}
.dismiss { position: absolute; top: 10px; right: 10px; z-index: 1 }
.device {
  position: relative;
  height: min(46dvh, 105vw, 490px);
  aspect-ratio: 9 / 19.5;
  margin: auto;
  border-radius: 14% / 6.46%;
  container-type: inline-size;
  background: #090911;
  box-shadow: 0 0 0 3px #090910, 0 0 0 4px #c5b7dc66, 0 14px 28px #08071090;
  overflow: hidden;
}
.device img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover }
time {
  position: absolute;
  inset: 0 0 auto;
  padding: 15% 0 18%;
  text-align: center;
  background: linear-gradient(#08051170, transparent);
  font-size: 24cqw;
  font-weight: 600;
  color: white;
  line-height: 1;
  letter-spacing: -.05em;
  text-shadow: 0 1px 9px #08061655;
  transition: opacity var(--motion);
}
.hidden { opacity: 0 }
.tools { text-align: center; min-width: 0 }
.tools p { margin: 0 }
.theme { color: var(--accent); text-transform: uppercase; letter-spacing: .19em; font-size: 10px; font-weight: 600 }
.tools h2 { font: 500 34px/1.1 var(--serif); margin: 4px 0 12px; letter-spacing: -.025em }
.row, .row > label, .row > span { display: flex; align-items: center; gap: 9px }
.row { justify-content: space-between; font-size: 14px; min-height: 46px; border-top: 1px solid var(--line) }
.row svg { color: var(--muted) }
.row label { min-height: 44px; cursor: pointer }
.switch {
  width: 42px;
  height: 24px;
  min-height: 0;
  position: relative;
  padding: 3px;
  border-radius: 30px;
  background: #68637b;
  transition: background var(--motion);
}
.switch::after { content: ''; position: absolute; inset: -10px 0 }
.knob {
  display: block;
  width: 18px;
  height: 18px;
  background: white;
  border-radius: 50%;
  transition: transform var(--motion), background var(--motion);
}
.switch[data-state=checked] { background: var(--accent) }
.switch[data-state=checked] .knob { transform: translateX(18px); background: #241e34 }
.slider {
  position: relative;
  display: flex;
  align-items: center;
  width: 50%;
  height: 44px;
  touch-action: none;
  cursor: pointer;
  user-select: none;
}
.track { position: relative; flex: 1; background: #ffffff25; height: 4px; border-radius: 4px }
.range { position: absolute; height: 100%; background: var(--accent); border-radius: inherit }
.thumb { display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 4px #b795ff20 }
.thumb:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px }
.tools .primary { width: 100%; margin: 12px 0 10px }
.tools .primary:disabled { opacity: .5 }
.note, [role=alert] { font-size: 12px; color: var(--muted) }
@media (min-width: 660px) {
  dialog { width: min(95vw, 668px) }
  .preview-content { grid-template-columns: 1fr 1fr; gap: 36px; padding: 44px 40px }
  .device { height: min(72dvh, 558px) }
  .tools h2 { font-size: 42px; margin: 8px 0 24px }
  .row { min-height: 57px }
  .tools .primary { margin-top: 22px }
}
@media (prefers-reduced-motion: no-preference) {
  dialog[open] { animation: preview-in .28s ease-out }
  @keyframes preview-in { from { opacity: 0; transform: translateY(10px) scale(.98) } }
}
</style>
