<script setup lang="ts">
import { nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { Smartphone } from '@lucide/vue'
import LandingDownload from '../components/LandingDownload.vue'
import FavoriteNotice from '../components/FavoriteNotice.vue'
import { useEventListener } from '@vueuse/core'
import type { Wallpaper } from '../catalog'
import type { Volume } from '../collections'
import { collectionPath, wallpaperPath } from '../publicLinks'
import { atmosphere } from '../atmosphere'
import { useLibraryStore } from '../stores/library'
import FavoriteButton from '../components/FavoriteButton.vue'
import WallpaperPreview from '../components/WallpaperPreview.vue'
import CollectionCover from '../components/CollectionCover.vue'
import PublicShare from '../components/PublicShare.vue'
import GalleryHeading from '../components/GalleryHeading.vue'
const props = defineProps<{ work?: Wallpaper; parents: Volume[]; path: string }>()
const volume = props.parents[0]
const items = [...new Set(props.parents.flatMap((v) => v.works))]
const more = items.filter((w) => w !== props.work)
const related = volume.related.filter((w) => !items.includes(w))
const library = useLibraryStore()
const ready = ref(false)
const selected = shallowRef<Wallpaper>()
const viewer = ref<InstanceType<typeof WallpaperPreview>>()
const trigger = ref<HTMLButtonElement>()
const main = ref<HTMLElement>()
const failed = ref(new Set<HTMLImageElement>())
function mediaError(event: Event) {
  const image = event.target
  if (image instanceof HTMLImageElement && !image.closest('dialog')) failed.value.add(image)
}
function retry() {
  for (const image of failed.value) {
    const url = new URL(image.src)
    url.searchParams.set('retry', String(Date.now()))
    image.src = url.href
  }
  failed.value.clear()
}
watch(selected, async (item, previous) => {
  if (!item && previous) {
    await nextTick()
    trigger.value?.focus({ preventScroll: true })
  }
})
function show(w: Wallpaper) {
  selected.value = w
  library.visit(w.id)
}
function restore() {
  const w = items.find((w) => w.slug === history.state?.preview)
  if (w) show(w)
  else selected.value = undefined
}
onMounted(() => {
  ready.value = true
  for (const img of main.value!.querySelectorAll('img')) {
    if (img.complete && !img.naturalWidth) failed.value.add(img)
  }
  restore()
})
useEventListener('popstate', restore)
function preview(w: Wallpaper) {
  if (selected.value) history.replaceState({ preview: w.slug }, '')
  else history.pushState({ preview: w.slug }, '')
  show(w)
}
function close() {
  history.back()
}
</script>
<template>
  <main ref="main" class="landing" @error.capture="mediaError">
    <header>
      <a href="./"><img :src="'./logo.svg'" alt="" width="31" height="31" />NeuroDreamsVerse</a
      ><a href="./#/collections">Collections</a>
    </header>
    <FavoriteNotice v-if="ready" landing :dialog="viewer?.modal" />
    <div v-if="failed.size" role="status" class="storage-note">
      Image unavailable. <button @click="retry">Retry</button>
    </div>
    <article v-if="work" :style="{ '--tone': atmosphere(work) }">
      <img
        class="portrait"
        :src="work.src"
        :alt="work.alt"
        fetchpriority="high"
        :width="work.variants.preview.width"
        :height="work.variants.preview.height"
      />
      <div class="details">
        <a
          v-for="parent in parents"
          :key="parent.id"
          class="eyebrow"
          :href="collectionPath(parent.slug)"
          >{{ parent.name }}</a
        >
        <h1>{{ work.name }}</h1>
        <div class="actions">
          <button ref="trigger" class="primary" @click="preview(work)">
            <Smartphone /> Preview
          </button>
          <FavoriteButton
            :name="work.name"
            :saved="ready && library.saved.includes(work.id)"
            @toggle="library.toggle(work.id)"
          />
        </div>
        <LandingDownload :work="work" />
        <p>{{ work.alt }}</p>
        <PublicShare :title="work.name" :path="path" />
      </div>
    </article>
    <template v-else>
      <CollectionCover
        detail
        :volume="volume"
        :saved="ready && library.bookmarks.includes(volume.id)"
        @save="library.bookmark(volume.id)"
      />
      <PublicShare :title="volume.name" :path="path" />
    </template>
    <template v-if="more.length">
      <GalleryHeading
        secondary
        :title="work ? 'More in this collection' : 'Wallpapers'"
        :count="more.length"
      />
      <div class="grid">
        <a v-for="item in more" :key="item.id" :href="wallpaperPath(item.slug)"
          ><img loading="lazy" :src="item.variants.thumb.url" :alt="item.alt" />{{ item.name }}</a
        >
      </div>
    </template>
    <template v-if="related.length">
      <h2>You may also like</h2>
      <div class="grid">
        <a v-for="item in related" :key="item.id" :href="wallpaperPath(item.slug)"
          ><img loading="lazy" :src="item.variants.thumb.url" :alt="item.alt" />{{ item.name }}</a
        >
      </div>
    </template>
    <WallpaperPreview
      v-if="selected"
      ref="viewer"
      :item="selected"
      :items="items"
      :saved="library.saved.includes(selected.id)"
      @close="close"
      @toggle="library.toggle(selected.id)"
      @open="preview"
      @request="(format, size) => selected && library.request(selected.id, format, size)"
    />
  </main>
</template>
<style scoped>
.landing {
  max-width: 1220px;
  overflow-wrap: anywhere;
  padding-top: env(safe-area-inset-top);
  padding-inline: max(var(--gutter), env(safe-area-inset-left))
    max(var(--gutter), env(safe-area-inset-right));
}
header,
header a,
.actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
header {
  height: 66px;
  justify-content: space-between;
  font-size: 13px;
  color: var(--accent);
}
header a:first-child {
  font: 600 clamp(17px, 4.6vw, 24px) var(--serif);
  color: var(--text);
  gap: 5px;
}
article {
  animation: none;
  border-radius: var(--radius-xl);
  overflow: hidden;
  background: radial-gradient(ellipse at 40% 15%, var(--tone), var(--surface) 80%);
  display: grid;
  align-items: center;
}
.portrait {
  width: 100%;
  height: 48svh;
  object-fit: contain;
}
.details {
  padding: 20px clamp(16px, 4vw, 48px);
}
.details .eyebrow {
  display: block;
}
h1 {
  font: 500 clamp(36px, 9vw, 66px)/0.99 var(--serif);
  margin: 10px 0 20px;
  text-wrap: balance;
  letter-spacing: -0.03em;
}
.primary {
  min-width: 60%;
}
.actions .favorite {
  position: static;
}
p {
  color: #d1cbdc;
  max-width: 44ch;
  margin: 12px 0;
  line-height: 1.55;
}
.grid a {
  font: 600 clamp(20px, 2.4vw, 29px)/1.1 var(--serif);
}
.grid img {
  width: 100%;
  aspect-ratio: 2/3;
  object-fit: cover;
  border-radius: var(--radius);
  margin-bottom: 12px;
}
a:hover {
  color: var(--accent);
  text-decoration: underline;
}
.landing :deep(.heading) {
  margin-top: 32px;
}
@media (min-width: 740px) {
  article {
    grid-template-columns: minmax(0, 49%) minmax(0, 1fr);
  }
  .portrait {
    height: min(78svh, 810px);
    min-height: 490px;
  }
  h1 {
    font-size: clamp(44px, 5.6vw, 76px);
  }
  header {
    height: 82px;
  }
}
</style>
