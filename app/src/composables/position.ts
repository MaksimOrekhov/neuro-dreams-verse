import type { Wallpaper } from '../catalog'

export function restoreFocus(previous?: Wallpaper) {
  const selector = window.history.state?.ndvFocus
  const controls = Array.from(
    document.querySelectorAll<HTMLElement>('main a, main button, main input'),
  )
  const opener = selector && controls.find((el) => focusKey(el) === selector)
  const card =
    previous && controls.find((el) => focusKey(el) === previous.theme + ' ' + previous.name)
  const target = opener || card
  if (target && !target.matches(':disabled')) {
    target.focus({ preventScroll: true })
  } else if (previous) {
    // Shared previews and removed favorites may have no focusable opener.
    const heading = document.querySelector<HTMLElement>('main h1')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }
}

function focusKey(el: Element) {
  return el.getAttribute('href') || el.getAttribute('aria-label') || el.textContent?.trim()
}

export function rememberPosition() {
  const active = document.activeElement
  const ndvFocus = active?.closest('main') ? focusKey(active) : undefined
  window.history.replaceState({ ...window.history.state, ndvY: window.scrollY, ndvFocus }, '')
}
