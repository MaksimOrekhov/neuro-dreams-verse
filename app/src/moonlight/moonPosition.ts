import { onMounted, onBeforeUnmount, ref, type Ref } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

export function useMoonPosition(
  anchor: HTMLButtonElement,
  panel: Ref<HTMLElement | undefined>,
  searchable: boolean,
  sheet: boolean,
  close: (restore: boolean) => void,
) {
  const floating = ref(true)
  const viewport = window.visualViewport
  const dialog = anchor.closest('dialog')
  const theme = getComputedStyle(anchor)

  function layout() {
    const menu = panel.value
    if (!menu) return
    const box = anchor.getBoundingClientRect()
    const inset = 10
    const x = viewport?.offsetLeft ?? 0
    const y = viewport?.offsetTop ?? 0
    // Chromium can include the reserved scrollbar gutter in clientWidth and visualViewport.
    const w = Math.min(viewport?.width ?? innerWidth, menu.parentElement!.clientWidth)
    const h = viewport?.height ?? innerHeight
    const bottom = y + h
    if (!box.width || box.bottom < y || box.top > bottom) {
      if (floating.value) return close(false)
    }
    const below = bottom - box.bottom - inset - 8
    const above = box.top - y - inset - 8
    const up = below < (searchable ? 464 : 360) && above > below
    floating.value = !sheet || !matchMedia('(max-width: 740px), (max-height: 500px)').matches
    const width = Math.min(
      floating.value ? Math.max(box.width, searchable ? 370 : 210) : 540,
      w - (floating.value ? 2 * inset : 0),
    )
    const height = floating.value
      ? Math.min(Math.max(above, below), searchable ? 500 : 456)
      : Math.min(h - inset, Math.max(h * 0.88, 448))
    const left = floating.value
      ? clamp(box.left, x + inset, x + w - width - inset)
      : x + (w - width) / 2
    const style = menu.style
    style.setProperty('--ink', theme.getPropertyValue('--ink'))
    style.setProperty('--light', theme.getPropertyValue('--light'))
    style.width = width + 'px'
    style.maxHeight = height + 'px'
    style.height = searchable ? height + 'px' : 'auto'
    style.left = left + 'px'
    style.top = floating.value && !up ? box.bottom + 8 + 'px' : 'auto'
    style.bottom =
      floating.value && !up ? 'auto' : innerHeight - (floating.value ? box.top - 8 : bottom) + 'px'
    menu.dataset.side = floating.value ? (up ? 'top' : 'bottom') : 'sheet'
    menu.toggleAttribute('data-short', searchable && height < 200)
  }
  function outside(e: Event) {
    const node = e.target as Node
    if (node instanceof Element && node.classList.contains('moon-overlay')) return
    if (!panel.value?.contains(node) && !anchor.contains(node)) close(false)
  }
  let frame = 0
  function schedule(e: Event) {
    if (frame || (e.target instanceof Node && panel.value?.contains(e.target))) return
    frame = requestAnimationFrame(() => {
      frame = 0
      layout()
    })
  }

  onMounted(layout)
  useResizeObserver(anchor, layout)
  useEventListener(window, 'resize', layout)
  useEventListener(window, 'scroll', schedule, true)
  if (viewport) {
    useEventListener(viewport, 'resize', layout)
    useEventListener(viewport, 'scroll', layout)
  }
  if (dialog) useEventListener(dialog, 'close', () => close(false))
  useEventListener(document, 'pointerdown', outside, true)
  useEventListener(document, 'focusin', outside, true)
  onBeforeUnmount(() => cancelAnimationFrame(frame))
  return floating
}
