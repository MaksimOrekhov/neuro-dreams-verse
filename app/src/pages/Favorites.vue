<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, Heart, SearchX } from '@lucide/vue'
import { useGallery } from '../composables/gallery'
import { snapshot, useMediaEvents } from '../snapshot'
const mediaEvents = useMediaEvents()
const byId = computed(() => snapshot.value.byId)
import GalleryHeading from '../components/GalleryHeading.vue'
import LibraryTools from '../components/LibraryTools.vue'
import WallpaperGrid from '../components/WallpaperGrid.vue'

const {
  library,
  view,
  folder,
  matching,
  query,
  filter,
  criteria,
  visible,
  ids,
  log,
  navigate,
  switchScope,
  open,
} = useGallery()
const selecting = ref(false)
const picked = ref<number[]>([])
const pinned = computed(() =>
  matching.value.filter((volume) => library.bookmarks.includes(volume.id)),
)
const unavailable = computed(
  () => ids.value.length > 0 && ids.value.every((id) => !byId.value.has(id)),
)
const downloads = computed(() => view.value === 'downloads')
const emptyMessage = computed(() => {
  if (view.value === 'recent') return 'Open a wallpaper to see it here.'
  if (folder.value) return 'This folder is empty. Select wallpapers in All saved to add them here.'
  return 'Tap the heart on a wallpaper to save it here.'
})

watch([view, query, filter, criteria], () => {
  selecting.value = false
  picked.value = []
})
</script>

<template>
  <section class="library" aria-labelledby="heading">
    <GalleryHeading
      title="Favorites"
      :grid="!downloads"
      :count="downloads ? log.length : visible.length"
    />
    <LibraryTools
      v-model:picked="picked"
      v-model:selecting="selecting"
      :temporary="library.temporary"
      :account="!!library.viewer?.sync"
      :scope="view"
      :folders="library.folders"
      :ids="visible.map((item) => item.id)"
      :has-history="!!ids.length && !unavailable"
      @command="library.send"
      @change="switchScope"
      @remove="library.remove"
      @edit="library.edit"
      @clear="library.clearHistory(downloads ? 'downloads' : 'recent')"
    />
    <nav v-if="!view && pinned.length && !selecting" class="pins" aria-label="Saved collections">
      <a
        v-for="volume in pinned"
        :key="volume.id"
        :href="'#/collections/' + volume.slug"
        @click.exact.prevent="navigate('Collections', volume.id)"
      >
        <img :src="volume.cover.variants.thumb.url" alt="" v-bind="mediaEvents" />{{ volume.name }}
        <ArrowUpRight :size="16" />
      </a>
    </nav>
    <div v-if="unavailable" class="empty" role="status">
      These wallpapers are temporarily unavailable.
    </div>
    <template v-else-if="downloads">
      <div class="request-log">
        <button v-for="(r, i) in log" :key="r.time + '-' + i" @click="open(byId.get(r.id)!)">
          <img :src="byId.get(r.id)?.variants.thumb.url" alt="" v-bind="mediaEvents" />
          <span
            >{{ byId.get(r.id)?.name
            }}<small>{{ r.format }} · {{ r.width }} × {{ r.height }}</small></span
          >
          <time>{{
            new Date(r.time).toLocaleString('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          }}</time>
          <ArrowUpRight :size="16" />
        </button>
      </div>
      <div v-if="!log.length" class="empty" role="status">
        <template v-if="ids.length">
          <SearchX /> No matching requests.
          <button class="primary" @click="query = ''">Show all</button>
        </template>
        <template v-else>
          <Heart /> Your next JPG or WebP download request will appear here.
          <button class="primary" @click="navigate('Wallpapers')">Browse wallpapers</button>
        </template>
      </div>
    </template>
    <WallpaperGrid
      v-else
      v-model:picked="picked"
      :hide-tools="selecting || !ids.length"
      :selecting="selecting"
    >
      <template v-if="!ids.length" #empty>
        <Heart /> {{ emptyMessage }}
        <button v-if="folder" class="primary" @click="switchScope('')">All saved</button>
        <button v-else class="primary" @click="navigate('Wallpapers')">Browse wallpapers</button>
      </template>
    </WallpaperGrid>
  </section>
</template>
