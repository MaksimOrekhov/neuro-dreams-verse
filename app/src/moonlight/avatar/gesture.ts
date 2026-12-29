import type { Wallpaper } from '../../catalog'
import { gesture, type Point } from '../../fit.ts'
import { pan, zoom, type History } from './model.ts'

export function bind(canvas: HTMLCanvasElement, work: Wallpaper, history: History) {
  const events = new AbortController()
  const { signal } = events
  const pointers = new Map<number, Point>()
  let bounds: DOMRect
  let anchor: ReturnType<typeof gesture>
  let start = history.current.crop
  let wheel: number | undefined
  let center: Point
  let keyHeld: string | undefined

  function position(event: MouseEvent) {
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    }
  }

  function rebase() {
    start = history.current.crop
    anchor = gesture([...pointers.values()])
  }

  function stop() {
    if (!pointers.size && wheel === undefined && !keyHeld) return
    keyHeld = undefined
    window.clearTimeout(wheel)
    wheel = undefined
    for (const id of pointers.keys()) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    pointers.clear()
    canvas.classList.remove('moving')
    history.end()
  }

  function press(event: PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2) return
    if (!pointers.size) {
      bounds = canvas.getBoundingClientRect()
      history.begin()
      canvas.classList.add('moving')
    }
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, position(event))
    // Switching between drag and pinch changes the anchor, not the undo boundary.
    rebase()
  }

  function drag(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, position(event))
    const point = gesture([...pointers.values()])
    const percent = anchor.span > 0 ? (start.zoom * point.span) / anchor.span : start.zoom
    history.update({ ...history.current, crop: zoom(work, start, percent, anchor, point) })
  }

  function release(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return
    if (pointers.size === 1) return stop()
    pointers.delete(event.pointerId)
    rebase()
  }

  function scroll(event: WheelEvent) {
    if (event.ctrlKey || event.metaKey || pointers.size || !event.deltaY) return
    event.preventDefault()
    bounds = canvas.getBoundingClientRect()
    if (keyHeld) stop()
    const point = position(event)
    if (wheel === undefined || point.x !== center.x || point.y !== center.y) {
      history.begin()
      start = history.current.crop
      center = point
    }
    const percent = history.current.crop.zoom - Math.sign(event.deltaY) * 5
    history.update({ ...history.current, crop: zoom(work, start, percent, center) })
    window.clearTimeout(wheel)
    wheel = window.setTimeout(stop, 220)
  }

  function keydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
    const { key } = event
    const step = event.shiftKey ? 10 : 1
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
    const delta = key === '-' ? -5 : key === '+' || key === '=' ? 5 : 0
    if (!dx && !dy && !delta) return
    event.preventDefault()
    keyHeld = event.key
    history.begin()
    const { crop } = history.current
    const next = delta
      ? zoom(work, history.gestureCrop, crop.zoom + delta)
      : pan(work, crop, dx, dy)
    history.update({ ...history.current, crop: next })
  }

  // Commit wheel bursts before another input starts, including toolbar actions.
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target !== canvas || wheel !== undefined || keyHeld) stop()
    },
    { capture: true, signal },
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.repeat || e.key !== keyHeld) stop()
    },
    { capture: true, signal },
  )
  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === keyHeld) stop()
    },
    { signal },
  )
  window.addEventListener('blur', stop, { signal })
  canvas.addEventListener('pointerdown', press, { signal })
  canvas.addEventListener('pointermove', drag, { signal })
  canvas.addEventListener('pointerup', release, { signal })
  canvas.addEventListener('pointercancel', release, { signal })
  canvas.addEventListener('lostpointercapture', release, { signal })
  canvas.addEventListener('wheel', scroll, { passive: false, signal })
  canvas.addEventListener('keydown', keydown, { signal })

  const observer = new ResizeObserver(() => {
    if (!pointers.size) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width !== bounds.width || rect.height !== bounds.height) stop()
  })
  observer.observe(canvas)
  return () => {
    events.abort()
    observer.disconnect()
    stop()
  }
}
