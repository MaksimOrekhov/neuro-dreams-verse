import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { clamp, cycle, reduce } from './art'
import { deck } from './catalog'
import { read, write } from './library'
import { exposure, picked } from './state'
import { deckWindow } from './deckGeometry'

let unfolded = false
const interval = 5000
let paused = read<boolean>('slideshowPaused', false)

type Gesture = {
  pointer: number
  x: number
  y: number
  prev: number
  time: number
  speed: number
  origin: number
  step: number
  moved: boolean
}

export function useDeckMotion() {
  const fan = ref<HTMLElement>()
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
  let target = picked.value
  let frame = 0
  let timer = 0
  let observer: IntersectionObserver | undefined
  let dialogs: MutationObserver | undefined
  let gesture: Gesture | undefined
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
    interrupt()
    target = cycle(target)
    position(target)
  }

  // Retarget a single animation on every input, including a key held down.
  function settle(destination: number) {
    interrupt()
    target = destination
    const origin = exposure.value
    const distance = destination - origin
    if (reduce.matches || document.hidden || !distance) return finish()
    running.value = true
    const start = performance.now()
    const duration = Math.min(570, 225 + Math.abs(distance) * 260)
    function step(time: number) {
      const t = clamp((time - start) / duration, 0, 1)
      if (t >= 1) return finish()
      position(origin + distance * (1 - (1 - t) ** 3.55))
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  // A single deadline, reset on interaction. The progress bar is composited
  // by CSS and needs no JavaScript work between turns.
  function schedule() {
    window.clearTimeout(timer)
    if (autoplay.value !== 'running' || listeners.signal.aborted) return
    period.value++
    timer = window.setTimeout(() => {
      if (document.hidden || autoplay.value !== 'running') return
      settle(target + 1)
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
    if (gesture || deck.length < 2) return
    paused = playing.value
    stop.value = paused ? 'paused' : ''
    write('slideshowPaused', paused)
  }

  function turn(by: number) {
    if (deck.length < 2 || gesture) return
    settle(target + by)
    schedule()
  }

  function down(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0 || gesture || deck.length < 2) return
    dragging.value = true
    interrupt()
    target = Math.round(exposure.value)
    blockClick = false
    gesture = {
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      prev: e.clientX,
      time: e.timeStamp,
      speed: 0,
      origin: exposure.value,
      moved: false,
      step: Math.max(100, (fan.value!.clientHeight * 0.79) / 1.5),
    }
  }

  function move(e: PointerEvent) {
    const g = gesture
    if (!g || g.pointer !== e.pointerId) return
    const dx = g.x - e.clientX
    const dy = g.y - e.clientY
    if (!g.moved) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
      blockClick = true
      if (Math.abs(dy) > Math.abs(dx)) return cancel()
      g.moved = true
      running.value = true
      if (fan.value && e.isTrusted) fan.value.setPointerCapture(e.pointerId)
    }
    const speed = (g.prev - e.clientX) / Math.max(8, e.timeStamp - g.time)
    g.prev = e.clientX
    g.time = e.timeStamp
    g.speed = g.speed * 0.42 + speed * 0.58
    if (!reduce.matches) position(g.origin + clamp(dx / g.step, -1.1, 1.1))
  }

  function up(e: PointerEvent) {
    const g = gesture
    if (!g || g.pointer !== e.pointerId) return
    gesture = undefined
    dragging.value = false
    const dx = g.x - e.clientX
    const momentum = e.timeStamp - g.time < 105 ? g.speed * 88 : 0
    const crossed =
      Math.abs(dx) >= g.step * 0.25 || (Math.abs(dx) > 15 && Math.sign(dx) * (dx + momentum) > 44)
    settle(Math.round(g.origin) + (g.moved && crossed ? Math.sign(dx) : 0))
  }

  function cancel(e?: PointerEvent) {
    const g = gesture
    if (!g || (e && g.pointer !== e.pointerId)) return
    gesture = undefined
    dragging.value = false
    blockClick = true
    if (fan.value?.hasPointerCapture(g.pointer)) fan.value.releasePointerCapture(g.pointer)
    settle(Math.round(g.origin))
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
      settle(slot)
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
    if (gesture || !fan.value || !visible.value) return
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
    position(target)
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
    window.addEventListener('pointermove', move, { signal, passive: true })
    window.addEventListener('pointerup', up, { signal })
    window.addEventListener('pointercancel', cancel, { signal })
    window.addEventListener('blur', () => cancel(), { signal })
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
