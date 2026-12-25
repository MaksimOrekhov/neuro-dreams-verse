<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, Heart, SearchX, History, Folder, Download, ImageOff } from '@lucide/vue'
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
const missing = computed(() =>
  downloads.value ? library.requests.filter((r) => !byId.value.has(r.id)).length : 0,
)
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
      :count="downloads ? log.length + (query.trim() ? 0 : missing) : visible.length"
    />
    <LibraryTools
      v-model:picked="picked"
      v-model:selecting="selecting"
      :temporary="library.temporary"
      :account="!!library.viewer?.sync"
      :scope="view"
      :folders="library.folders"
      :ids="visible.map((item) => item.id)"
      :has-history="!!ids.length && (downloads || !unavailable)"
      @command="library.send"
      @change="switchScope"
      @remove="library.remove"
      @edit="library.edit"
      @clear="
        downloads && unavailable
          ? library.clearUnavailableDownloads()
          : library.clearHistory(downloads ? 'downloads' : 'recent')
      "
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
    <div v-if="downloads && missing" :class="unavailable ? 'empty' : 'missing'" role="status">
      <ImageOff />
      <strong>{{ missing }} unavailable {{ missing === 1 ? 'request' : 'requests' }}</strong>
      <span v-if="unavailable"
        >History stays here until cleared. Unavailable wallpapers can reappear if republished.</span
      >
      <template v-else>
        <span>Clear history keeps unavailable requests.</span>
        <button @click="library.clearUnavailableDownloads">Clear unavailable</button>
      </template>
    </div>
    <div v-if="unavailable && !downloads" class="empty" role="status">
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
      <div v-if="!log.length && !unavailable" class="empty" role="status">
        <template v-if="ids.length">
          <SearchX /> <strong>No matching requests.</strong>
          <button class="primary" @click="query = ''">Show all</button>
        </template>
        <template v-else>
          <Download /> <strong>No downloads yet</strong>
          <span>Your next JPG or WebP download request will appear here.</span>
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
        <History v-if="view === 'recent'" /><Folder v-else-if="folder" /><Heart v-else />
        <strong>{{
          view === 'recent' ? 'No recent views' : folder ? folder.name : 'No saved wallpapers yet'
        }}</strong>
        <span>{{ emptyMessage }}</span>
        <button v-if="folder" class="primary" @click="switchScope('')">All saved</button>
        <button v-else class="primary" @click="navigate('Wallpapers')">Browse wallpapers</button>
      </template>
    </WallpaperGrid>
  </section>
</template>
<style scoped>
.empty {
  gap: 12px;
  padding: 22px 0;
}
.empty > svg,
.missing > svg {
  color: var(--accent);
}
.empty strong {
  font: 500 clamp(26px, 5vw, 36px)/1.1 var(--serif);
  color: var(--text);
  overflow-wrap: anywhere;
}
.empty span {
  max-width: 36ch;
  line-height: 1.55;
  font-size: 14px;
  text-wrap: balance;
}
.empty .primary {
  margin-top: 8px;
}
.missing button {
  color: var(--accent);
  min-height: 44px;
}
.missing {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--muted);
  margin-bottom: 16px;
}
</style>
