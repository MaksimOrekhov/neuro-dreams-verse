import { track } from '../analytics/events'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import emblaCarouselVue from 'embla-carousel-vue'
import { clamp, cycle, reduce } from './art'
import { deck } from './catalog'
import { read, write } from './library'
import { exposure, picked } from './state'
import { deckWindow } from './deckGeometry'

let unfolded = false
const interval = 5000
let paused = read<boolean>('slideshowPaused', false)

export function useDeckMotion() {
  // Embla owns the gesture, loop and snap physics. Each empty slide measures
  // one turn. Render only the seven nearest portraits in the stationary fan.
  const [fan, api] = emblaCarouselVue({
    startIndex: picked.value,
    loop: deck.length > 1,
    align: 'start',
    duration: 21,
    watchFocus: false,
    watchSlides: false,
    watchDrag: () => !reduce.matches && deck.length > 1,
  })
  const motionSource = ref('initial')
  let frames = 0
  let sampleStart = 0
  const running = ref(false)
  // Only an explicit Pause/Play changes the stored preference. Other stops
  // either require Play on this visit or last only as long as their cause.
  const stop = ref(deck.length < 2 ? 'solo' : paused ? 'paused' : reduce.matches ? 'reduced' : '')
  const playing = computed(() => !stop.value)
  const visible = ref(false)
  const hidden = ref(document.hidden)
  const hovered = ref(false)
  const dragging = ref(false)
  const dialog = ref(false)
  const autoplay = computed(() => {
    if (stop.value) return stop.value
    if (hidden.value) return 'hidden'
    if (!visible.value) return 'offscreen'
    if (dialog.value) return 'dialog'
    if (dragging.value) return 'drag'
    if (hovered.value) return 'hover'
    return 'running'
  })
  const period = ref(0)
  const opening = ref(unfolded || reduce.matches ? 1 : 0)
  const cards = computed(() => deckWindow(exposure.value, opening.value))
  const listeners = new AbortController()
  let frame = 0
  let timer = 0
  let observer: IntersectionObserver | undefined
  let dialogs: MutationObserver | undefined
  let swipe: { pointer: number; x: number; y: number } | undefined
  let blockClick = false

  function position(cursor: number) {
    exposure.value = cursor
    const center = cycle(Math.round(cursor))
    if (center === picked.value) return
    const refocus = fan.value?.contains(document.activeElement)
    picked.value = center
    if (refocus)
      nextTick(() =>
        fan.value
          ?.querySelector<HTMLElement>('[data-current=true]')
          ?.focus({ preventScroll: true }),
      )
  }

  function interrupt() {
    cancelAnimationFrame(frame)
    opening.value = 1
    running.value = false
  }

  function finish() {
    const index = api.value?.selectedScrollSnap() ?? picked.value
    if (running.value || dragging.value) api.value?.reInit({ startIndex: index })
    interrupt()
    dragging.value = false
    swipe = undefined
    position(index)
  }

  function render() {
    const engine = api.value
    if (!engine || reduce.matches) return
    if (!frames) sampleStart = performance.now()
    frames++
    running.value = true
    position(engine.scrollProgress() * deck.length)
  }

  function settled() {
    if (!api.value) return
    running.value = false
    position(api.value.selectedScrollSnap())
    const elapsed = performance.now() - sampleStart
    if (frames > 5 && elapsed > 100 && !hidden.value)
      track({
        event: 'experience_sample',
        metric: 'deck_fps',
        value: Math.round(((frames - 1) * 1000) / elapsed),
      })
    frames = 0
  }

  function advance(by: number, source = 'manual') {
    motionSource.value = source
    frames = 0
    const engine = api.value
    if (!engine) return
    interrupt()
    const jump = reduce.matches || document.hidden
    if (by === 1) engine.scrollNext(jump)
    else if (by === -1) engine.scrollPrev(jump)
    else engine.scrollTo(cycle(Math.round(exposure.value) + by), jump)
    if (jump) settled()
    else running.value = true
  }

  // A single deadline, reset on interaction. The progress bar is composited
  // by CSS and needs no JavaScript work between turns.
  function schedule() {
    window.clearTimeout(timer)
    if (autoplay.value !== 'running' || listeners.signal.aborted) return
    period.value++
    timer = window.setTimeout(() => {
      if (document.hidden || autoplay.value !== 'running') return
      advance(1, 'auto')
      schedule()
    }, interval)
  }
  watch(autoplay, schedule)

  function warmNext() {
    if (deck.length < 2 || !visible.value || hidden.value || running.value) return
    const id = deck[cycle(picked.value + 1)].id
    const image = fan.value?.querySelector<HTMLImageElement>(`[data-card="${id}"] img`)
    // The adjacent seat already owns the full preview. Reuse its request.
    image?.decode().catch(() => {})
  }
  watch([picked, visible, hidden, running], warmNext, { flush: 'post' })

  function hover(e: PointerEvent) {
    if (e.pointerType === 'mouse') hovered.value = e.type === 'pointerenter'
  }

  function focus(e: FocusEvent) {
    if (playing.value && e.target instanceof Element && e.target.matches(':focus-visible'))
      stop.value = 'keyboard'
  }

  function toggle() {
    if (dragging.value || deck.length < 2) return
    paused = playing.value
    stop.value = paused ? 'paused' : ''
    write('slideshowPaused', paused)
  }

  function turn(by: number) {
    if (deck.length < 2 || dragging.value) return
    advance(by)
    schedule()
  }

  // With reduced motion there is no moving track under the finger.
  // Recognise a single horizontal swipe and jump directly to the snap.
  function down(e: PointerEvent) {
    blockClick = false
    if (!reduce.matches || !e.isPrimary || e.button !== 0 || deck.length < 2) return
    swipe = { pointer: e.pointerId, x: e.clientX, y: e.clientY }
    dragging.value = true
  }

  function up(e: PointerEvent) {
    if (swipe?.pointer !== e.pointerId) return
    const dx = swipe.x - e.clientX
    const dy = swipe.y - e.clientY
    cancel()
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy)) {
      blockClick = true
      turn(Math.sign(dx))
    }
  }

  function cancel(e?: PointerEvent) {
    if (!swipe || (e && swipe.pointer !== e.pointerId)) return
    swipe = undefined
    dragging.value = false
  }

  function click(e: MouseEvent, slot: number) {
    if (e.detail && blockClick) {
      e.preventDefault()
      blockClick = false
    } else if (
      cycle(slot) !== picked.value &&
      !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    ) {
      e.preventDefault()
      advance(slot - Math.round(exposure.value))
      schedule()
    }
  }

  function key(e: KeyboardEvent) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || deck.length < 2) return
    if (
      document.querySelector('dialog[open]') ||
      (e.target instanceof Element &&
        e.target.closest('input, textarea, select, [contenteditable=true], [role=slider]'))
    )
      return
    const within = fan.value?.parentElement?.contains(document.activeElement)
    if (e.key === 'Escape') {
      if (within && playing.value) stop.value = 'keyboard'
      cancel()
      return
    }
    if (dragging.value || !fan.value || !visible.value) return
    if (!within && e.target instanceof Element && !e.target.matches('body, html, #content')) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      if (playing.value && within) stop.value = 'keyboard'
      turn(e.key === 'ArrowRight' ? 1 : -1)
    } else if (
      e.key === 'Enter' &&
      running.value &&
      (fan.value.contains(document.activeElement) || document.activeElement?.id === 'feature-title')
    ) {
      e.preventDefault()
      finish()
      nextTick(() => fan.value?.querySelector<HTMLElement>('[data-current=true]')?.click())
    }
  }

  function suspend() {
    cancel()
    finish()
  }

  function visibility() {
    hidden.value = document.hidden
    if (hidden.value) suspend()
  }

  function preference() {
    if (reduce.matches && playing.value) stop.value = 'reduced'
    suspend()
  }

  onMounted(() => {
    if (!deck.length) return
    api.value
      ?.on('scroll', render)
      .on('settle', settled)
      .on('reInit', () => {
        dragging.value = false
        settled()
      })
      .on('pointerDown', () => {
        motionSource.value = 'manual'
        frames = 0
        interrupt()
        dragging.value = true
      })
      .on('pointerUp', () => {
        dragging.value = false
      })
    position(picked.value)
    unfolded = true
    if (!opening.value && !document.hidden) {
      const start = performance.now()
      function enter(time: number) {
        const t = clamp((time - start) / 660, 0, 1)
        opening.value = 1 - (1 - t) ** 3.15
        if (t < 1) frame = requestAnimationFrame(enter)
      }
      frame = requestAnimationFrame(enter)
    } else opening.value = 1
    if (deck.length < 2) return
    observer = new IntersectionObserver(
      ([entry]) => {
        visible.value = entry.isIntersecting && entry.intersectionRatio > 0
        if (!visible.value) suspend()
      },
      { threshold: [0, 0.001] },
    )
    observer.observe(fan.value!)
    const checkDialogs = () => {
      dialog.value = !!document.querySelector('dialog[open]')
    }
    checkDialogs()
    dialogs = new MutationObserver(checkDialogs)
    dialogs.observe(document.body, {
      attributes: true,
      attributeFilter: ['open'],
      subtree: true,
    })
    const { signal } = listeners
    window.addEventListener('keydown', key, { signal })
    window.addEventListener('pointerup', up, { signal })
    window.addEventListener('pointercancel', cancel, { signal })
    window.addEventListener('blur', suspend, { signal })
    document.addEventListener('visibilitychange', visibility, { signal })
    reduce.addEventListener('change', preference, { signal })
  })

  onBeforeUnmount(() => {
    listeners.abort()
    observer?.disconnect()
    dialogs?.disconnect()
    interrupt()
    window.clearTimeout(timer)
    exposure.value = picked.value
  })
  return {
    motionSource,
    fan,
    cards,
    running,
    playing,
    autoplay,
    period,
    interval,
    turn,
    down,
    cancel,
    click,
    hover,
    focus,
    toggle,
    schedule,
  }
}
