import { computed, type Ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'

// Keep to the lower edge. Use a free corner before revealing a covered row.
export function useFeedback(
  rail: Ref<HTMLElement | undefined>,
  main: Ref<HTMLElement | undefined>,
) {
  function place() {
    const host = rail.value
    const content = main.value
    if (!host || !content) return
    const world = content.parentElement!
    host.style.removeProperty('justify-items')
    host.style.removeProperty('bottom')
    // The full-height avatar workspace reserves a row below the tools.
    if (world.classList.contains('on-avatar')) {
      world.style.setProperty('--feedback-room', host.offsetHeight + 'px')
      return
    }
    // Keep an active notice's space during measurements. Removing it even
    // briefly clamps the restored scroll position at the bottom of Saved.
    if (!host.offsetHeight || getComputedStyle(host).position !== 'fixed') {
      world.style.removeProperty('--feedback-room')
      return
    }
    const bounds = host.getBoundingClientRect()
    const width = Math.max(...Array.from(host.children, (el) => el.getBoundingClientRect().width))
    const lift = Math.min(110, innerHeight * 0.13)
    const room = bounds.height + 16
    const reveal = world.classList.contains('on-preview') ? 0 : 150
    world.style.setProperty('--feedback-room', room + 'px')
    const obstacles = Array.from(
      content.querySelectorAll(
        'h1,h2,button,a[href],input,.enlarge .round,.storage-note,.account-note',
      ),
    )
      .filter((el) => !host.contains(el) && !el.matches('.enlarge,.target'))
      .map((el) => el.getBoundingClientRect())
      .filter(
        (box) =>
          box.width && box.bottom > bounds.top - lift - 4 && box.top < bounds.bottom + reveal + 4,
      )
    let best = Infinity
    // A small vertical inset is preferable to scrolling a row into view.
    const cost = (delta: number) => (delta > 0 ? lift + delta : -delta)
    for (const [align, left] of [
      ['center', bounds.left + (bounds.width - width) / 2],
      ['end', bounds.right - width],
      ['start', bounds.left],
    ] as const) {
      const blocks = obstacles.filter((box) => box.left < left + width + 4 && box.right > left - 4)
      // Each free slot starts just above or below a protected control.
      const offsets = [
        0,
        ...blocks.flatMap((box) => [
          Math.floor(box.top - bounds.bottom - 4),
          Math.ceil(box.bottom - bounds.top + 4),
        ]),
      ]
      for (const delta of offsets) {
        if (delta < -lift || delta > reveal || cost(delta) >= cost(best)) continue
        if (
          blocks.some(
            (box) => box.top < bounds.bottom + delta + 4 && box.bottom > bounds.top + delta - 4,
          )
        )
          continue
        host.style.justifyItems = align
        best = delta
      }
    }
    if (!Number.isFinite(best)) return
    if (best < 0) host.style.bottom = innerHeight - bounds.bottom - best + 'px'
    else if (best > 0) window.scrollBy({ top: best, behavior: 'instant' })
  }
  const message = computed(() => rail.value?.querySelector<HTMLElement>('.notice'))
  useResizeObserver([rail, message], place)
}
