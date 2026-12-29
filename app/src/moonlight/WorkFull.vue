<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { Sparkles, X, ZoomIn, ZoomOut } from '@lucide/vue'
import type { avatarLink } from './avatarNavigation'
import type { Work } from './catalog'
import { usePanel } from './browsePanel'
import GalleryImage from './GalleryImage.vue'

const props = defineProps<{ work: Work; avatar?: ReturnType<typeof avatarLink> }>()
// Replace the modal's history entry, keeping the underlying Artwork page.
const panelEntry = () => history.state?.galleryPanel === 'full'
const zoom = ref(false)
const { dialog, close, open, opened } = usePanel(
  'full',
  () => {
    zoom.value = false
  },
  () => props.avatar?.state,
)
defineExpose({ open })

async function toggle(event?: MouseEvent) {
  if (!dialog.value) return
  const area = dialog.value
  const image = area.querySelector('img')
  const rect = image?.getBoundingClientRect()
  const x = event?.detail && rect ? (event.clientX - rect.x) / rect.width : 0.5
  const y = event?.detail && rect ? (event.clientY - rect.y) / rect.height : 0.5
  zoom.value = !zoom.value
  await nextTick()
  area.scrollLeft = zoom.value ? area.scrollWidth * x - area.clientWidth / 2 : 0
  area.scrollTop = zoom.value ? area.scrollHeight * y - area.clientHeight / 2 : 0
}
</script>

<template>
  <dialog ref="dialog" class="fullscreen" aria-label="Full artwork" @cancel.prevent="close">
    <div v-if="opened" class="zoom" :class="{ active: zoom }">
      <div class="actions">
        <RouterLink
          v-if="avatar"
          id="full-avatar"
          :to="avatar"
          :replace="panelEntry()"
          class="button"
          data-act="avatar"
        >
          <Sparkles />Create avatar
        </RouterLink>
        <button class="round" :aria-label="zoom ? 'Fit image' : 'Zoom in'" @click="toggle()">
          <component :is="zoom ? ZoomOut : ZoomIn" />
        </button>
        <button class="round" aria-label="Close full artwork" @click="close"><X /></button>
      </div>
      <div class="viewer" :style="{ '--ratio': props.work.width / props.work.height }">
        <GalleryImage :work="work" eager full />
        <button tabindex="-1" :aria-label="zoom ? 'Fit image' : 'Zoom in'" @click="toggle" />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  padding: 0;
  width: 100%;
  height: 100dvh;
  max-height: 100dvh;
  max-width: 100%;
  border: 0;
  border-radius: 0;
}
.zoom {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 100dvh;
  align-items: center;
}
.actions {
  position: fixed;
  top: max(15px, env(safe-area-inset-top));
  right: max(15px, env(safe-area-inset-right));
  z-index: 5;
}
.viewer {
  position: relative;
  width: min(100%, 100dvh * var(--ratio));
  margin: auto;
  aspect-ratio: var(--ratio);
}
.actions .button {
  color: var(--ink);
  background-color: var(--surface);
  padding-inline: var(--gap-actions);
}
.viewer button,
.picture {
  position: absolute;
  inset: 0;
  cursor: zoom-in;
}
.viewer button {
  touch-action: pan-x pan-y pinch-zoom;
}
.active .viewer {
  width: max(155vw, 155dvh * var(--ratio));
}
.active button {
  cursor: zoom-out;
}
</style>
