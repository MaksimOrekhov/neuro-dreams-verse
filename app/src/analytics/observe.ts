import { track } from './events'

const controls = new Set(
  'apply-device autoplay back clock colors copy custom-device device device-ratios download filter icons jpg more move next prev preview reset reset-device save send share sort undo webp'.split(
    ' ',
  ),
)
function click(e: MouseEvent) {
  const button = e.target instanceof Element ? e.target.closest<HTMLElement>('a,button') : null
  if (!button || button.matches('[disabled],[aria-disabled=true]')) return
  if (
    button instanceof HTMLAnchorElement &&
    ['x.com', 'twitter.com', 'www.x.com'].includes(button.hostname)
  ) {
    track({ event: 'outbound_x' })
    return
  }
  if (button instanceof HTMLAnchorElement && button.hostname === 'www.patreon.com') {
    track({ event: 'outbound_patreon' })
    return
  }
  const tile = button.closest<HTMLElement>('[data-work],[data-card]')
  const id = Number(tile?.dataset.work || tile?.dataset.card || button.dataset.save)
  const action = button.dataset.act
  const control =
    action && controls.has(action)
      ? action
      : button.matches('.search-nav')
        ? 'search'
        : button.matches('.dock a')
          ? 'navigation'
          : button.matches('[id^=preview-]')
            ? 'preview'
            : button.matches('[data-card][data-current=false]')
              ? 'turn'
              : button.matches('.file')
                ? 'download'
                : tile && button.matches('a')
                  ? 'open'
                  : undefined
  if (control) track({ event: 'control_clicked', control, id: id || undefined })
}

export function observe() {
  const controller = new AbortController()
  const { signal } = controller
  document.addEventListener('click', click, { capture: true, signal })
  const visible = new Set<HTMLElement>()
  const timers = new Map<HTMLElement, number>()
  const selector = 'article[data-work],[data-card]'
  function clear(el: HTMLElement) {
    window.clearTimeout(timers.get(el))
    timers.delete(el)
  }
  function queue(el: HTMLElement) {
    clear(el)
    if (document.hidden || !visible.has(el) || el.dataset.current === 'false') return
    timers.set(
      el,
      window.setTimeout(() => {
        timers.delete(el)
        const img = el.querySelector('img')
        if (
          document.hidden ||
          !el.isConnected ||
          !img?.naturalWidth ||
          el.dataset.current === 'false'
        )
          return
        const id = Number(el.dataset.work || el.dataset.card)
        if (el.dataset.card) {
          const motion = el.closest<HTMLElement>('[data-motion-source]')?.dataset.motionSource
          track({
            event: 'artwork_impression',
            id,
            surface: 'deck',
            motion: motion === 'manual' || motion === 'auto' ? motion : 'initial',
          })
        } else track({ event: 'artwork_impression', id, surface: 'grid' })
      }, 750),
    )
  }
  const view = new IntersectionObserver(
    (entries) => {
      for (const item of entries) {
        const el = item.target as HTMLElement
        if (item.isIntersecting && item.intersectionRatio >= 0.5) visible.add(el)
        else visible.delete(el)
        queue(el)
      }
    },
    { threshold: [0, 0.5] },
  )
  function scan(node: Node, add: boolean) {
    if (!(node instanceof HTMLElement)) return
    const update = (el: HTMLElement) => {
      if (add) view.observe(el)
      else {
        view.unobserve(el)
        visible.delete(el)
        clear(el)
      }
    }
    if (node.matches(selector)) update(node)
    node.querySelectorAll<HTMLElement>(selector).forEach(update)
  }
  const changes = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        queue(record.target as HTMLElement)
        continue
      }
      record.removedNodes.forEach((n) => scan(n, false))
      record.addedNodes.forEach((n) => scan(n, true))
    }
  })
  const root = document.querySelector('main')!
  changes.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-current'],
  })
  scan(root, true)
  document.addEventListener('visibilitychange', () => visible.forEach(queue), { signal })
  root.addEventListener(
    'load',
    (e) => {
      const el = e.target instanceof HTMLImageElement && e.target.closest<HTMLElement>(selector)
      if (el) queue(el)
    },
    { capture: true, signal },
  )
  return () => {
    controller.abort()
    changes.disconnect()
    view.disconnect()
    timers.forEach((t) => clearTimeout(t))
    visible.clear()
  }
}

// Sample post-consent entries only. These are diagnostics, not CrUX percentiles.
export function diagnostics() {
  const active: PerformanceObserver[] = []
  const start = performance.now()
  let lcp = 0,
    shift = 0,
    max = 0
  function watch(
    type: string,
    read: (
      entry: PerformanceEntry & {
        hadRecentInput?: boolean
        value?: number
        interactionId?: number
      },
    ) => void,
  ) {
    if (!window.PerformanceObserver?.supportedEntryTypes.includes(type)) return
    const observer = new PerformanceObserver((list) =>
      list.getEntries().forEach((e) => {
        if (e.startTime >= start) read(e)
      }),
    )
    observer.observe({ type })
    active.push(observer)
  }
  watch('largest-contentful-paint', (e) => {
    lcp = e.startTime
  })
  watch('layout-shift', (e) => {
    if (!e.hadRecentInput) shift += e.value || 0
  })
  watch('event', (e) => {
    if (e.interactionId) max = Math.max(max, e.duration)
  })
  function report() {
    if (!document.hidden) return
    if (lcp) track({ event: 'experience_sample', metric: 'lcp_ms', value: Math.round(lcp) })
    if (shift)
      track({ event: 'experience_sample', metric: 'layout_shift', value: Number(shift.toFixed(4)) })
    if (max)
      track({ event: 'experience_sample', metric: 'max_interaction_ms', value: Math.round(max) })
    stop()
  }
  function stop() {
    active.forEach((o) => o.disconnect())
    document.removeEventListener('visibilitychange', report)
  }
  document.addEventListener('visibilitychange', report)
  return stop
}
