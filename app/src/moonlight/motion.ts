import type { Router } from 'vue-router'
import { reduce } from './art'

const ease = 'cubic-bezier(.22,.74,.22,1)'
type Pose = {
  x: number
  y: number
  w: number
  h: number
  radii: number[]
  left: number
  top: number
  width: number
  aspect: number
  src: string
}

// Only the matching portrait needs geometry, even in a very large grid.
function locate(slug: string, previous?: Pose) {
  const matches = document.querySelectorAll<HTMLElement>('[data-shared="' + CSS.escape(slug) + '"]')
  for (const el of matches) {
    const phone = el.hasAttribute('data-crop')
    const image = phone
      ? el.querySelector<HTMLImageElement>('img.current, img:not([fetchpriority])')
      : (el as HTMLImageElement)
    if (!image || (!previous && !image.naturalWidth)) continue
    if (phone && el.ariaBusy === 'true' && image.classList.contains('current')) continue
    const frame = phone ? el : el.parentElement!
    const { x, y, width: w, height: h } = frame.getBoundingClientRect()
    if (!w || !h || x + w <= 0 || y + h <= 0 || x >= innerWidth || y >= innerHeight) continue
    const mask = getComputedStyle(frame)
    const radii = [
      mask.borderTopLeftRadius,
      mask.borderTopRightRadius,
      mask.borderBottomRightRadius,
      mask.borderBottomLeftRadius,
    ].flatMap((value) => {
      const [rx, ry = rx] = value.split(' ')
      return [
        parseFloat(rx) * (rx.endsWith('%') ? w / 100 : 1),
        parseFloat(ry) * (ry.endsWith('%') ? h / 100 : 1),
      ]
    })
    const rect = image.getBoundingClientRect()
    const aspect = previous?.aspect ?? image.naturalWidth / image.naturalHeight
    let { left, top, width } = rect
    // The phone has explicit crop offsets. Other views use object-fit and
    // object-position, including the grid's small hover magnification.
    if (!phone) {
      const style = getComputedStyle(image)
      const [px, py] = style.objectPosition.split(' ').map((v) => parseFloat(v) / 100)
      const fit = style.objectFit === 'cover' ? Math.max : Math.min
      width = fit(rect.width, rect.height * aspect)
      left += (rect.width - width) * px
      top += (rect.height - width / aspect) * py
    }
    const pose: Pose = {
      x,
      y,
      w,
      h,
      radii,
      left: left - x,
      top: top - y,
      width,
      aspect,
      src: image.currentSrc || image.src,
    }
    return { frame: frame.closest<HTMLElement>('.portrait') || frame, pose }
  }
}

function fly(first: Pose, last: Pose, frame: HTMLElement, duration: number) {
  const holder = document.createElement('div')
  holder.className = 'motion-portrait'
  holder.setAttribute('aria-hidden', 'true')
  const image = new Image()
  image.alt = ''
  image.src = first.src
  const w = Math.max(first.w, last.w)
  const h = Math.max(first.h, last.h)
  const imageWidth = Math.max(first.width, last.width)
  holder.style.width = w + 'px'
  holder.style.height = h + 'px'
  image.style.width = imageWidth + 'px'
  image.style.height = imageWidth / first.aspect + 'px'
  holder.append(image)
  document.body.append(holder)

  // Two independent transforms. The opening changes aspect, the art never
  // stretches. Every interpolated edge stays inside the same source bitmap.
  const options = { duration, easing: ease, fill: 'both' } as const
  const path = [first, last]
  const aperture = holder.animate(
    path.map((p) => {
      const axis = (i: number) => p.radii.filter((_, n) => n % 2 === i).join('px ') + 'px'
      const clipPath =
        'inset(0 ' + (w - p.w) + 'px ' + (h - p.h) + 'px 0 round ' + axis(0) + ' / ' + axis(1) + ')'
      return { transform: 'translate3d(' + p.x + 'px,' + p.y + 'px,0)', clipPath }
    }),
    options,
  )
  const art = image.animate(
    path.map((p) => ({
      transform:
        'translate3d(' + p.left + 'px,' + p.top + 'px,0) scale(' + p.width / imageWidth + ')',
    })),
    options,
  )
  // Keep the moving portrait opaque until the new surface has taken over.
  const reveal = frame.animate({ opacity: [0, 0, 1], offset: [0, 0.62, 0.8] }, duration)
  const fade = holder.animate(
    { opacity: [1, 1, 0], offset: [0, 0.8, 1] },
    { duration, fill: 'both' },
  )
  return {
    fade,
    // A rapid Back starts at the in-flight location, before cancelling the
    // old animations. No frame-by-frame layout reads or retained old pages.
    current(): Pose {
      const t = aperture.effect?.getComputedTiming().progress ?? 1
      const mix = (a: number, b: number) => a + (b - a) * t
      return {
        ...first,
        x: mix(first.x, last.x),
        y: mix(first.y, last.y),
        w: mix(first.w, last.w),
        h: mix(first.h, last.h),
        radii: first.radii.map((r, i) => mix(r, last.radii[i])),
        left: mix(first.left, last.left),
        top: mix(first.top, last.top),
        width: mix(first.width, last.width),
      }
    },
    stop() {
      fade.onfinish = null
      for (const animation of [fade, reveal, art, aperture]) animation.cancel()
      holder.remove()
    },
  }
}

export function installMotion(router: Router) {
  if (!Element.prototype.animate) return
  let pending = 0
  let active: ReturnType<typeof fly> | undefined
  let subject = ''
  let page: Animation | undefined
  let position = 0
  function stop() {
    cancelAnimationFrame(pending)
    active?.stop()
    active = undefined
    if (page) {
      page.onfinish = null
      page.cancel()
      page = undefined
    }
  }
  router.afterEach((to, from, failure) => {
    if (failure || !from.name || to.path === from.path) return
    const destination = to.name === 'work' || to.name === 'preview'
    const origin = from.name === 'work' || from.name === 'preview'
    const slug = String(destination ? to.params.slug : origin ? from.params.slug : '')
    const current = subject === slug && active?.current()
    stop()
    if (reduce.matches || document.hidden || (to.name === 'preview' && from.name === 'preview'))
      return
    subject = slug
    const first = slug && (current || locate(slug)?.pose)
    // afterEach sees the old DOM. Vue and scrollBehavior finish in microtasks
    // before the next paint, including restoration of a scrolled gallery.
    pending = requestAnimationFrame(() => {
      const main = document.getElementById('content')
      if (!main || document.hidden || reduce.matches || router.currentRoute.value !== to) return
      const target = first && locate(slug, first)
      position = window.scrollY
      if (first && target) {
        const returning = origin && (!destination || from.name === 'preview')
        active = fly(first, target.pose, target.frame, returning ? 270 : 320)
        active.fade.onfinish = stop
      }
      page = main.animate({ opacity: [active ? 0.24 : 0.54, 1] }, { duration: 190, easing: ease })
      if (!active) page.onfinish = stop
    })
  })
  // One fixed set of listeners for the app lifetime. Real gestures take
  // precedence over a projection. Route buttons can redirect it instead.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (!(
        e.target instanceof Element && e.target.closest('a, [data-act="back"], .navigation button')
      ))
        stop()
    },
    { capture: true, passive: true },
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (!['Escape', 'Enter', 'Backspace'].includes(e.key)) stop()
    },
    true,
  )
  window.addEventListener(
    'scroll',
    () => {
      if (active && position !== window.scrollY) stop()
    },
    { passive: true },
  )
  window.addEventListener('resize', stop)
  window.addEventListener('pagehide', stop)
  document.addEventListener('visibilitychange', stop)
  reduce.addEventListener('change', stop)
}
