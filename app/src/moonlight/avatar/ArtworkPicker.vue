<script setup lang="ts">
import { usePanel } from '../browsePanel'
import { computed, ref, watch } from 'vue'
import { Heart, Images, X } from '@lucide/vue'
import { type Work, works } from '../catalog'
import { libraryIds } from '../library'

defineProps<{ current: Work }>()
const emit = defineEmits<{ choose: [work: Work] }>()
const { dialog, open, close, opened } = usePanel('avatar-art', () => {
  favorites.value = false
  if (dialog.value) dialog.value.scrollTop = 0
})
const favorites = ref(false)
const items = computed(() => {
  if (!favorites.value) return works
  const published = new Map(works.map((work) => [work.id, work]))
  return libraryIds('all').flatMap((id) => published.get(id) ?? [])
})
let selected: Work | undefined
function pick(work: Work) {
  selected = work
  close()
}
// Resolve Back from the picker before replacing the editor entry.
watch(
  opened,
  (visible) => {
    if (visible) {
      dialog.value
        ?.querySelector<HTMLButtonElement>('[aria-label=Close]')
        ?.focus({ preventScroll: true })
      return
    }
    if (selected && works.includes(selected)) emit('choose', selected)
    selected = undefined
  },
  { flush: 'post' },
)
function browse() {
  favorites.value = false
  gallery.value?.focus()
}
const gallery = ref<HTMLButtonElement>()
defineExpose({ open })
</script>
<template>
  <dialog ref="dialog" aria-labelledby="change-art" @cancel.prevent="close" @click.self="close">
    <section v-if="opened">
      <div class="spread">
        <h2 id="change-art">Change <em>artwork</em></h2>
        <button class="round" aria-label="Close" @click="close"><X /></button>
      </div>
      <div class="moon-segments" role="group" aria-label="Artwork source">
        <button ref="gallery" :aria-pressed="!favorites" @click="favorites = false">
          <Images /> Gallery
        </button>
        <button :aria-pressed="favorites" @click="favorites = true"><Heart /> Saved</button>
      </div>
      <div v-if="items.length" class="options">
        <button
          v-for="item in items"
          :key="item.id"
          :aria-current="item === current ? 'true' : undefined"
          @click="pick(item)"
        >
          <img :src="item.thumb" width="254" height="384" alt="" loading="lazy" />
          {{ item.title }}
        </button>
      </div>
      <div v-else>
        <p>Save a mobile wallpaper to use it here.</p>
        <button class="plain" @click="browse">Browse gallery</button>
      </div>
    </section>
  </dialog>
</template>
<style scoped>
dialog {
  padding: 0;
  width: min(720px, 94vw);
  max-height: 90dvh;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: var(--radius-dialog);
  background: var(--surface);
  color: var(--text);
}
dialog::backdrop {
  background: #030610dd;
}
section {
  padding: clamp(12px, 3vw, 24px);
}
h2 {
  font-size: clamp(27px, 4vw, 40px);
}
.moon-segments {
  margin-block: 20px;
}
.options {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(126px, 44%), 1fr));
  gap: 18px 14px;
}
.options button {
  display: flex;
  flex-direction: column;
  align-items: start;
  justify-content: flex-start;
  gap: 8px;
  font-size: 14px;
  text-align: left;
  overflow-wrap: anywhere;
}
img {
  width: 100%;
  height: auto;
  border-radius: var(--radius-art);
}
button[aria-current],
button:hover {
  color: var(--ink);
}
button[aria-current] img,
button:hover img {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
</style>
