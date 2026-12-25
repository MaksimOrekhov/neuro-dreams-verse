<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { snapshot, retry, refreshing, degraded, mediaPending, epoch } from './snapshot'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { Sparkle } from '@lucide/vue'
import { provideGallery } from './composables/gallery'
import { rememberPosition } from './composables/position'
import { useViewer } from './composables/viewer'
import FavoriteNotice from './components/FavoriteNotice.vue'
import NavigationRail from './components/NavigationRail.vue'
import SearchField from './components/SearchField.vue'
import WallpaperPreview from './components/WallpaperPreview.vue'

const route = useRoute()
const router = useRouter()
const gallery = provideGallery()
const previewGeneration = ref(0)
watch([epoch, gallery.selected], ([generation, item], [previous, old]) => {
  if (
    generation !== previous &&
    (item?.src !== old?.src ||
      item?.variants.download.url !== old?.variants.download.url ||
      item?.variants.thumb.url !== old?.variants.thumb.url)
  )
    previewGeneration.value++
})
const restored = ref(false)
const retryButton = ref<HTMLButtonElement>()
watch(
  [epoch, degraded, mediaPending],
  async ([, offline, pending], [, wasOffline, wasPending], onCleanup) => {
    if (offline) {
      restored.value = false
      return
    }
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    const focus = retryButton.value === document.activeElement
    const missingCollection = route.name === 'CollectionDetails' && !gallery.volume.value
    const missingArt = route.query.art !== undefined && !gallery.selected.value
    if (missingCollection || missingArt)
      await router.replace({
        path: missingCollection ? '/collections' : route.path,
        query: { ...route.query, art: missingArt ? undefined : route.query.art },
      })
    await nextTick()
    if (cancelled || pending || !(wasOffline || wasPending)) return
    restored.value = true
    if (focus && !gallery.selected.value)
      document.querySelector('main')?.focus({ preventScroll: true })
  },
)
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
    :viewer="library.viewer"
    @search="search"
    @navigate="navigate"
  />
  <main tabindex="-1">
    <div class="top" :class="{ searching }">
      <span class="eyebrow"><Sparkle /> {{ page === 'Home' ? 'The gallery' : page }}</span>
      <SearchField
        ref="field"
        v-model="query"
        :placeholder="placeholder"
        @keydown.esc="dismissSearch"
      />
    </div>
    <div
      v-if="
        library.viewer?.sync?.message ||
        library.viewer?.sync?.problem ||
        library.viewer?.sync?.blocked ||
        library.viewer?.error
      "
      class="account-note"
      role="status"
    >
      {{
        library.viewer.sync?.blocked
          ? 'Review pending changes in your account.'
          : library.viewer.sync?.problem || library.viewer.sync?.message || library.viewer.error
      }}
      <button v-if="library.viewer.sync?.problem" @click="library.viewer.retry">Retry</button>
      <button
        v-else-if="!library.viewer.sync?.blocked"
        @click="
          () => {
            if (!library.viewer) return
            library.viewer.error = ''
            if (library.viewer.sync) library.viewer.sync.message = ''
          }
        "
      >
        Dismiss
      </button>
    </div>
    <p v-if="library.temporary || library.recovered" class="storage-note" role="status">
      {{
        library.temporary
          ? 'Storage unavailable or incompatible. Changes are temporary and will be lost on reload.'
          : 'Library repaired. Original data is backed up in this browser.'
      }}
    </p>
    <div v-if="degraded || mediaPending" class="catalog-note" role="status">
      <span v-if="refreshing">Checking the gallery…</span>
      <span
        v-else-if="
          (route.query.art && !selected) || (route.name === 'CollectionDetails' && !collection)
        "
        >This link is temporarily unavailable.</span
      >
      <span v-else-if="snapshot.mode === 'api' && !mediaPending"
        >You're browsing a saved version of the gallery.</span
      >
      <span v-else>Some wallpapers are temporarily unavailable.</span>
      <button ref="retryButton" :aria-disabled="refreshing" @click="!refreshing && retry?.()">
        Retry
      </button>
    </div>
    <span role="status" class="catalog-announcement">{{
      restored ? 'Gallery restored.' : ''
    }}</span>
    <RouterView :key="epoch + '-' + library.scopeKey" />
  </main>
  <FavoriteNotice :key="library.scopeKey" ref="notice" />
  <WallpaperPreview
    v-if="selected"
    :key="previewGeneration"
    :item="selected"
    :items="viewerItems"
    :saved="library.saved.includes(selected.id)"
    @request="(format, size) => library.request(selected!.id, format, size)"
    @toggle="library.toggle(selected.id)"
    @open="open"
    @close="close"
  />
</template>
