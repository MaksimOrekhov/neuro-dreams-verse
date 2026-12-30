import type { Router } from 'vue-router'
import { collections, works } from '../moonlight/catalog'
import { connect, track, type Intent } from './events'
import { endpoint, attribution, visit, readChoice, consentKey, sessionKey } from './policy'
import { projectToken } from './config'
import { diagnostics, observe } from './observe'

export function start(
  router: Router,
  owner: string,
  fixture: boolean,
  feedback: (id: number) => void,
) {
  const random = () => crypto.randomUUID()
  const slugs = new Set([...works, ...collections].map((w) => w.slug))
  const entry = attribution(new URL(location.href), document.referrer, slugs)
  const seen = new Set<string>()
  let previous = ''
  const abort = new AbortController()
  const device = matchMedia('(pointer:coarse)').matches
    ? innerWidth < 768
      ? 'phone'
      : 'tablet'
    : 'desktop'
  const browser = /Firefox|FxiOS/.test(navigator.userAgent)
    ? 'Firefox'
    : /Chrome|CriOS/.test(navigator.userAgent)
      ? 'Chromium'
      : /Safari/.test(navigator.userAgent)
        ? 'Safari'
        : 'other'
  function emit(intent: Intent) {
    // Pointer movement can call this on every frame. Avoid synchronous
    // storage and catalog reads for repeated edits in the same view.
    const edit = intent.event === 'zoom_changed' || intent.event === 'crop_changed'
    if (edit && seen.has(intent.event)) return
    const now = Date.now()
    if (readChoice(localStorage.getItem(consentKey), now)?.id !== owner) return
    const route = router.currentRoute.value
    const page = String(route.name)
    if (
      ![
        'home',
        'gallery',
        'work',
        'collection',
        'collections',
        'saved',
        'desktop',
        'avatar',
        'preview',
        'missing',
      ].includes(page)
    )
      return
    // Only count page views in the new editors. Do not send editor state or inputs.
    if ((page === 'desktop' || page === 'avatar') && intent.event !== 'page_view') return
    const id = 'id' in intent ? intent.id : undefined
    const work = id
      ? works.find((w) => w.id === id)
      : ['work', 'preview'].includes(page)
        ? works.find((w) => w.slug === route.params.slug)
        : undefined
    if (id !== undefined && !work) return
    const release =
      'release' in intent
        ? collections.find((c) => c.id === intent.release)
        : work
          ? collections.find((c) => c.members.includes(work.id))
          : page === 'collection'
            ? collections.find((c) => c.slug === route.params.slug)
            : undefined
    const { event, ...data } = intent
    if ('id' in data) delete (data as { id?: number }).id
    if ('release' in data) delete (data as { release?: string }).release
    const session = visit(localStorage.getItem(sessionKey), owner, now, entry, random, slugs)
    if (session.fresh) seen.clear()
    if (
      event === 'artwork_impression' ||
      event === 'search_used' ||
      event === 'experience_sample'
    ) {
      const key = JSON.stringify([
        event,
        work?.slug,
        'surface' in intent ? intent.surface : 'metric' in intent ? intent.metric : '',
      ])
      if (seen.has(key)) return
      seen.add(key)
    }
    if (edit) seen.add(event)
    localStorage.setItem(sessionKey, JSON.stringify(session))
    const common = {
      $process_person_profile: false,
      $geoip_disable: true,
      $session_id: session.id,
      source: session.source,
      campaign: session.campaign,
      device,
      browser,
      page,
      schema: 1,
    }
    function send(name: string, properties: object) {
      void fetch(fixture ? '/__measurement' : endpoint, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        keepalive: true,
        signal: abort.signal,
        body: JSON.stringify({
          api_key: fixture ? 'fixture' : projectToken,
          distinct_id: owner,
          uuid: random(),
          timestamp: new Date(now).toISOString(),
          event: 'ndv_' + name,
          properties: { ...common, ...properties },
        }),
      }).catch(() => {})
    }
    if (session.fresh) {
      const returning = localStorage.getItem(sessionKey + '.seen') === owner
      localStorage.setItem(sessionKey + '.seen', owner)
      send('visit', { returning })
    }
    send(event, {
      ...data,
      artwork: work?.slug,
      collection: release?.slug,
      theme: work?.theme ?? release?.theme,
      lighting: work?.light,
      hair: work?.hair,
    })
    if (event === 'download_handoff' && work) feedback(work.id)
  }
  function view() {
    const route = router.currentRoute.value
    if (previous === route.path) return
    previous = route.path
    seen.clear()
    track({ event: 'page_view' })
    if (route.name === 'work') track({ event: 'artwork_view' })
    if (route.name === 'preview') track({ event: 'preview_view' })
    if (route.name === 'collection') track({ event: 'collection_view' })
  }
  const release = router.afterEach((_to, _from, failure) => {
    if (!failure) view()
  })
  const stopObservers = observe()
  const stopMetrics = diagnostics()
  connect(emit)
  view()
  return () => {
    connect()
    release()
    abort.abort()
    stopMetrics()
    stopObservers()
  }
}
