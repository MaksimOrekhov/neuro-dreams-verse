import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type Router } from 'vue-router'
import { cleanUrls } from '../publicLinks'
import { publication, retry } from '../snapshot'
import type { Work } from './catalog'

// Pages and the static VPS use production mode. Origin and development stay opt-in.
const publicBuild =
  import.meta.env.PROD &&
  import.meta.env.MODE === 'production' &&
  (!import.meta.env.VITE_CATALOG_MODE || import.meta.env.VITE_CATALOG_MODE === 'static')

// Only the loopback regression fixture can toggle the feature via URL.
export const avatarEnabled =
  import.meta.env.MODE === 'regression'
    ? location.hostname === '127.0.0.1' &&
      new URLSearchParams(location.search).get('avatar') === 'true'
    : import.meta.env.VITE_AVATAR_STUDIO === undefined
      ? publicBuild
      : import.meta.env.VITE_AVATAR_STUDIO === 'true'

// The dev server's emergency demo manifest is not a public catalogue.
export const avatarAvailable = () =>
  avatarEnabled && !(import.meta.env.DEV && retry.value && !publication.value)

const sources = {
  gallery: 'Gallery',
  saved: 'Saved',
  collection: 'Collection',
  home: 'Home',
} as const

// Keep the list entry itself (including sort, filters, scroll and focused tile)
// in browser history. The URL of a shared avatar must not embed private filters.
export function avatarLink(router: Router, work: Work) {
  const { back, galleryPanel, avatarSource } = router.options.history.state
  const parent = typeof back === 'string' ? router.resolve(back) : undefined
  const route = router.currentRoute.value
  // The full-screen entry replaces itself with the editor. Its immediate
  // parent is Artwork, so a reload must recover the list captured on open.
  const fromPanel =
    galleryPanel === 'full' &&
    route.query.panel === 'full' &&
    parent?.name === 'work' &&
    parent.path === route.path &&
    typeof avatarSource === 'string'
  const source = fromPanel ? avatarSource : String(parent?.name)
  return {
    path: '/avatar/' + work.slug,
    state: { avatarSource: Object.hasOwn(sources, source) ? source : 'work' },
  }
}

// The generated artwork page and gallery are separate documents. Caddy
// suppresses referrers. A one-use tab marker lets us recognize our own link
// without trusting arbitrary URLs, storing an artwork ID or sending any query.
const handoffKey = 'ndv:avatar:entry'
export function artworkAvatarHref(href: string) {
  try {
    const token = crypto.randomUUID()
    sessionStorage.setItem(handoffKey, token)
    return href + (cleanUrls ? '#entry=' : '?entry=') + token
  } catch {
    return href
  }
}

export function consumeArtworkEntry() {
  const match = cleanUrls
    ? /^(\/avatar\/[a-z0-9-]+)#entry=([a-f0-9-]{36})$/.exec(
        location.pathname + location.search + location.hash,
      )
    : /^(#\/avatar\/[a-z0-9-]+)\?entry=([a-f0-9-]{36})$/.exec(location.hash)
  if (!match) return false
  window.history.replaceState(window.history.state, '', match[1])
  try {
    const token = sessionStorage.getItem(handoffKey)
    sessionStorage.removeItem(handoffKey)
    return token === match[2] && window.history.length > 1
  } catch {
    return false
  }
}

export function useAvatarNavigation() {
  const route = useRoute()
  const router = useRouter()
  const preview = computed(() => route.query.preview === '1')
  const state = () => router.options.history.state
  // On reload in a dialog, the editor's history entry becomes current only
  // once the dialog closes. Read the origin again on Back/Forward.
  const source = shallowRef(state().avatarSource)
  watch(
    () => route.fullPath,
    () => {
      if (!route.query.panel) source.value = state().avatarSource
    },
    { immediate: true },
  )
  const destination = computed(() =>
    typeof source.value === 'string' && Object.hasOwn(sources, source.value)
      ? sources[source.value as keyof typeof sources]
      : 'Artwork',
  )

  function showPreview() {
    void router.push({
      path: route.path,
      query: { preview: '1' },
      state: { avatarSource: source.value, avatarProof: true },
    })
  }
  function edit() {
    if (state().avatarProof) router.back()
    else void router.replace(route.path)
  }
  function change(work: Work) {
    // Swapping the source doesn't add another step on the way back to Artwork.
    void router.replace('/avatar/' + work.slug)
  }
  function exit(toList: boolean) {
    if (source.value) {
      const depth = toList && destination.value !== 'Artwork' ? 2 : 1
      router.go(-depth - (state().avatarProof ? 1 : 0))
    } else {
      // Direct entry has no in-app parent. Never leave the site on a guessed Back.
      void router.replace('/work/' + route.params.slug)
    }
  }
  return {
    preview,
    destination,
    change,
    showPreview,
    edit,
    leave: () => exit(false),
    finish: () => exit(true),
  }
}
