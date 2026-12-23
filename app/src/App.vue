<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { RouterView } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { Sparkle } from '@lucide/vue'
import { provideGallery } from './composables/gallery'
import { rememberPosition } from './composables/position'
import { useViewer } from './composables/viewer'
import FavoriteNotice from './components/FavoriteNotice.vue'
import NavigationRail from './components/NavigationRail.vue'
import SearchField from './components/SearchField.vue'
import WallpaperPreview from './components/WallpaperPreview.vue'

const gallery = provideGallery()
const { library, page, collection, scope, query, placeholder, selected, open, close, navigate } =
  gallery
const viewerItems = useViewer(gallery)
const field = ref<InstanceType<typeof SearchField>>()
const rail = ref<InstanceType<typeof NavigationRail>>()
const notice = ref<InstanceType<typeof FavoriteNotice>>()
const searching = ref(!!query.value)

watch(
  () => library.notice,
  (value) => {
    if (value) notice.value?.announce(value.title, value.added, library.undo)
  },
)
watch([page, collection, scope], () => {
  searching.value = !!query.value
})
watch(query, (value) => {
  if (value) searching.value = true
})
useEventListener(window, 'beforeunload', () => {
  if (!selected.value) rememberPosition()
})

async function dismissSearch() {
  searching.value = false
  await nextTick()
  if (window.matchMedia('(max-width:799px)').matches) rail.value?.focusSearch()
}

async function search() {
  searching.value = !searching.value
  if (query.value) query.value = ''
  if (searching.value) {
    window.scrollTo(0, 0)
    await nextTick()
    field.value?.focus()
  }
}
</script>

<template>
  <NavigationRail
    ref="rail"
    v-model:compact="library.compact"
    :page="page"
    :searching="searching"
    :count="library.saved.length"
    @search="search"
    @navigate="navigate"
  />
  <main>
    <div class="top" :class="{ searching }">
      <span class="eyebrow"><Sparkle /> {{ page === 'Home' ? 'The gallery' : page }}</span>
      <SearchField
        ref="field"
        v-model="query"
        :placeholder="placeholder"
        @keydown.esc="dismissSearch"
      />
    </div>
    <p v-if="library.temporary || library.recovered" class="storage-note" role="status">
      {{
        library.temporary
          ? 'Storage unavailable or incompatible. Changes are temporary and will be lost on reload.'
          : 'Library repaired. Original data is backed up in this browser.'
      }}
    </p>
    <RouterView />
  </main>
  <FavoriteNotice ref="notice" />
  <WallpaperPreview
    v-if="selected"
    :item="selected"
    :items="viewerItems"
    :saved="library.saved.includes(selected.id)"
    @request="(format, size) => library.request(selected!.id, format, size)"
    @toggle="library.toggle(selected.id)"
    @open="open"
    @close="close"
  />
</template>
