<script setup lang="ts">
import { creatorLinksEnabled } from './creatorLinksFlag'
import CreatorLinks from './CreatorLinks.vue'
import { defineAsyncComponent, computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import {
  available,
  showDesktop,
  searchRequest,
  refreshDesktop,
  lighting as desktopLighting,
} from './desktop/channel'
import { useMediaQuery, useMounted } from '@vueuse/core'
import { Monitor, House, Images, Layers3, Heart, Search, X, Copy } from '@lucide/vue'
import { works, deck, collections } from './catalog'
import { paint } from './art'
import {
  picked,
  saved,
  notice,
  feedbackHost,
  dismiss,
  undo,
  pauseNotice,
  resumeNotice,
  manualLink,
  closeFolders,
  transfer,
  failed,
  cancelOriginal,
  downloadOriginal,
} from './state'
import { temporary, recovered, library, publicDocument } from './library'
import { homePath } from '../publicLinks'
import Brand from './Brand.vue'
import { interrupted, resumePage, unavailable } from '../router'
import { degraded, epoch, mediaPending, retry, refreshing, snapshot } from '../snapshot'
import Missing from './Missing.vue'
import Sky from './Sky.vue'
import { useFavoriteSync } from './desktop/favorites'
import { useFeedback } from './feedback'
import FolderPicker from './FolderPicker.vue'
import { eligible } from '../analytics/policy'
import { projectToken } from '../analytics/config'
const measurement =
  typeof window === 'undefined'
    ? undefined
    : eligible(import.meta.env.MODE, new URL(location.href), projectToken)
const PrivacyChoices = measurement
  ? defineAsyncComponent(() => import('../analytics/PrivacyChoices.vue'))
  : undefined
const AccountKey =
  import.meta.env.DEV && import.meta.env.NDV_ACCOUNT_SYNC
    ? defineAsyncComponent(() => import('../account/views').then((m) => m.AccountKey))
    : undefined
const desktopSaved = useFavoriteSync()
const savedCount = computed(() => saved.value.length + (available.value ? desktopSaved.value : 0))
const offline = ref(typeof navigator !== 'undefined' && !navigator.onLine)
function connection() {
  offline.value = !navigator.onLine
  if (!offline.value) resumePage(router)
}
onMounted(() => {
  if (page.value !== 'desktop') void refreshDesktop()
  window.addEventListener('online', connection)
  window.addEventListener('offline', connection)
})
onUnmounted(() => {
  window.removeEventListener('online', connection)
  window.removeEventListener('offline', connection)
})
const restored = ref(false)
const retryButton = ref<HTMLButtonElement>()
watch(
  [epoch, degraded, mediaPending],
  async ([generation, down, pending], [previous, wasDown, wasPending]) => {
    if (generation !== previous) {
      picked.value = 0
      cancelOriginal()
    }
    restored.value = !down && !pending && (wasDown || wasPending)
    if (restored.value && unavailable(route)) {
      if (route.name === 'collection')
        await router.replace({ path: '/collections', query: route.query })
      else if (route.name === 'preview' && typeof history.state?.back === 'string') {
        const parent = router.resolve(history.state.back)
        if (['gallery', 'saved', 'collection', 'home'].includes(String(parent.name)))
          await router.replace(parent.fullPath)
      }
    }
    if (restored.value && retryButton.value === document.activeElement) {
      await nextTick()
      main.value?.focus({ preventScroll: true })
    }
  },
)
// Generated pages always start with four links. Match that HTML during hydration.
const mounted = useMounted()
const wideViewport = useMediaQuery('(min-width: 741px)')
const wide = computed(() => (!publicDocument || mounted.value) && wideViewport.value)
const menu = computed(
  () =>
    [
      ['home', 'Home', House],
      ['gallery', 'Gallery', Images],
      ...(wide.value && showDesktop.value ? [['desktop', 'Desktop', Monitor] as const] : []),
      ['collections', 'Collections', Layers3],
      ['saved', 'Saved', Heart],
    ] as const,
)
const route = useRoute(),
  router = useRouter()
const page = computed(() => (unavailable(route) ? 'missing' : String(route.name)))
const immersive = computed(() => page.value === 'preview' || page.value === 'avatar')
const active = computed(() =>
  page.value === 'desktop' && (!wide.value || !showDesktop.value)
    ? 'gallery'
    : page.value === 'collection'
      ? 'collections'
      : page.value === 'work'
        ? 'gallery'
        : page.value,
)
const hero = computed(() => page.value === 'home')
const lit = computed(() =>
  hero.value
    ? deck[picked.value]?.id
    : (works.find((w) => w.slug === route.params.slug)?.id ??
      collections.find((c) => c.slug === route.params.slug)?.cover ??
      deck[0]?.id),
)
const lighting = computed(() =>
  page.value === 'desktop' ? desktopLighting.value : paint(lit.value),
)
const manual = ref<HTMLDialogElement>()
const main = ref<HTMLElement>()
const feedback = ref<HTMLElement>()
useFeedback(feedback, main)
watch(page, () => {
  if (notice.value && !failed.value && !undo.value) dismiss()
})
watch(
  () => route.fullPath,
  () => closeFolders(),
)
// Mobile More closes its query panel before the clipboard fallback takes over.
watch(
  () => route.path,
  () => {
    manualLink.value = ''
    manual.value?.close()
  },
)
watch(manualLink, async (value) => {
  if (value) {
    await nextTick()
    if (value !== manualLink.value) return
    manual.value?.showModal()
    manual.value?.querySelector('input')?.select()
  }
})
async function search() {
  if (page.value === 'desktop' && available.value) {
    searchRequest.value++
    return
  }
  if (page.value !== 'gallery')
    await router.push(publicDocument ? '/gallery#search' : '/gallery').catch(() => undefined)
  await nextTick()
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  if (page.value !== 'gallery') return
  const input = document.querySelector<HTMLInputElement>('[data-act=search]')
  input?.focus()
  input?.select()
}
function dismissAccount() {
  const account = library.viewer
  if (!account) return
  account.error = ''
  if (account.sync) account.sync.message = ''
}
function key(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    document.querySelector('dialog[open]')
  )
    return
  if (
    e.key === '/' &&
    !immersive.value &&
    !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
  ) {
    e.preventDefault()
    void search()
  }
}
onMounted(() => window.addEventListener('keydown', key))
onUnmounted(() => window.removeEventListener('keydown', key))
</script>
<template>
  <div class="world" :class="'on-' + page" :style="lighting">
    <Sky v-if="deck.length && page !== 'desktop' && page !== 'avatar'" :id="lit" :hero="hero" />
    <a class="skip" href="#content" @click.prevent="main?.focus()">Skip to content</a>
    <header v-if="!immersive" class="mast">
      <RouterLink class="brand" :to="homePath" aria-label="NeuroDreams Verse"
        ><Brand decorative
      /></RouterLink>
      <nav class="dock" :class="{ extended: wide && available }" aria-label="Main">
        <RouterLink
          v-for="[slug, name, icon] in menu"
          :key="slug"
          v-slot="{ href, navigate }"
          :to="slug === 'home' ? homePath : '/' + slug"
          custom
          ><a :href="href" :aria-current="active === slug ? 'page' : undefined" @click="navigate">
            <component :is="icon" />{{ name
            }}<span v-if="slug === 'saved' && savedCount">{{ savedCount }}</span>
          </a></RouterLink
        >
      </nav>
      <div class="tools-top">
        <button class="search-nav" aria-label="Search artworks" @click="search">
          <Search /><span>Search</span><kbd>/</kbd>
        </button>
        <AccountKey v-if="AccountKey && library.viewer" :account="library.viewer" />
      </div>
    </header>
    <main id="content" ref="main" tabindex="-1">
      <div v-if="temporary || recovered" role="status" class="storage-note">
        {{
          temporary
            ? 'Your library is temporary in this tab.'
            : 'Library repaired. Original data is backed up in this browser.'
        }}
      </div>
      <span class="visually-hidden catalog-announcement" role="status">{{
        restored ? 'Gallery restored.' : ''
      }}</span>
      <div
        v-if="
          page !== 'account' &&
          library.viewer &&
          (library.viewer.sync?.message ||
            library.viewer.sync?.problem ||
            library.viewer.sync?.blocked ||
            library.viewer.error)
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
        <button v-else-if="!library.viewer.sync?.blocked" @click="dismissAccount">Dismiss</button>
      </div>
      <Missing v-if="unavailable(route)" />
      <RouterView v-else :key="page === 'account' ? 'account' : epoch + '-' + library.scopeKey" />
    </main>
    <CreatorLinks
      v-if="creatorLinksEnabled && ['work', 'collection', 'collections', 'gallery'].includes(page)"
      class="wrap"
    />
    <PrivacyChoices v-if="PrivacyChoices" :fixture="measurement === 'fixture'" />
    <FolderPicker />

    <Teleport :to="feedbackHost || 'body'" :disabled="!feedbackHost">
      <div ref="feedback" class="feedback">
        <div v-if="degraded || mediaPending" class="catalog-note" role="status">
          <span v-if="refreshing">Checking the gallery…</span>
          <span v-else-if="unavailable(route)">This link is temporarily unavailable.</span>
          <span v-else-if="snapshot.mode === 'api' && !mediaPending"
            >You're browsing a saved version of the gallery.</span
          >
          <span v-else>Some wallpapers are temporarily unavailable.</span>
          <button ref="retryButton" :aria-disabled="refreshing" @click="!refreshing && retry?.()">
            Retry
          </button>
        </div>
        <div
          class="notice undo"
          :class="{ show: interrupted || notice || transfer || failed }"
          role="status"
          @mouseenter="pauseNotice"
          @mouseleave="resumeNotice"
          @focusin="pauseNotice"
          @focusout="resumeNotice"
        >
          <template v-if="interrupted">
            <span>{{
              offline ? 'Offline. Waiting for connection.' : 'Couldn’t load the page.'
            }}</span>
            <button :disabled="offline" @click="resumePage(router)">Retry</button>
            <button aria-label="Dismiss" @click="interrupted = ''"><X /></button>
          </template>
          <template v-else-if="transfer"
            ><span>Preparing {{ transfer }}</span
            ><button @click="cancelOriginal">Cancel</button></template
          >
          <template v-else-if="failed"
            ><span>Original unavailable</span
            ><button @click="downloadOriginal(failed)">Retry</button
            ><button aria-label="Dismiss" @click="failed = undefined"><X /></button
          ></template>
          <template v-else-if="notice"
            ><span>{{ notice }}<template v-if="temporary"> · Temporary storage</template></span
            ><button v-if="undo" data-act="undo" @click="undo">Undo</button
            ><button aria-label="Dismiss" @click="dismiss"><X /></button
          ></template>
        </div>
      </div>
    </Teleport>
    <dialog ref="manual" aria-labelledby="share-title" @close="manualLink = ''">
      <div class="stack">
        <div class="spread">
          <h2 id="share-title">Copy link</h2>
          <button class="round" aria-label="Close" @click="manual?.close()"><X /></button>
        </div>
        <label class="stack"
          ><span class="inline"><Copy /> Select and copy the address</span
          ><input
            readonly
            :value="manualLink"
            @click="($event.target as HTMLInputElement).select()"
        /></label>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.world.on-avatar {
  --dock: 0px;
}
</style>
