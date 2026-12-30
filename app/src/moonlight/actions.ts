import { track, transferEvent } from '../analytics/events'
import type { Router } from 'vue-router'
import { originalFile, saveFile } from '../export'
import { canonical, homePath, collectionPath, wallpaperPath } from '../publicLinks'
import { announce, addDownload, failed, transfer, manualLink, undo } from './state'
import type { Work } from './catalog'
import { publicDocument } from './library'
let router: Router
export function bindRouter(r: Router) {
  router = r
}
function fromPublicPage() {
  if (!publicDocument || !document.referrer || history.length < 2) return false
  const previous = new URL(document.referrer)
  const base = new URL(document.baseURI)
  if (previous.origin !== base.origin || !previous.pathname.startsWith(base.pathname)) return false
  const path = previous.pathname.slice(base.pathname.length)
  return /^(collections|wallpapers)\/[a-z0-9-]+\/$/.test(path)
}
export function back(fallback: string = homePath) {
  if (history.state?.back || fromPublicPage()) router.back()
  else void router.replace(fallback)
}

function publicURL(route = router.currentRoute.value.fullPath) {
  const work = route.match(/^\/(?:work|preview)\/([a-z0-9-]+)$/)
  const group = route.match(/^\/collections\/([a-z0-9-]+)$/)
  if (work) return canonical(wallpaperPath(work[1]))
  if (group) return canonical(collectionPath(group[1]))
  return new URL(router.resolve(route).href, document.baseURI).href
}
export async function copyLink(path?: string) {
  const page = router.currentRoute.value.path
  const url = publicURL(path)
  try {
    await navigator.clipboard.writeText(url)
    track({ event: 'link_copied' })
    announce('Link copied')
  } catch {
    if (page === router.currentRoute.value.path) manualLink.value = url
  }
}
export async function share(title: string, path?: string) {
  const page = router.currentRoute.value.path
  if (navigator.share) {
    try {
      await navigator.share({ title, url: publicURL(path) })
      track({ event: 'link_shared' })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  if (page === router.currentRoute.value.path) await copyLink(path)
}
let controller: AbortController | undefined
export function cancelOriginal() {
  controller?.abort()
  controller = undefined
  transfer.value = ''
  failed.value = undefined
}
export async function downloadOriginal(w: Work) {
  cancelOriginal()
  const task = new AbortController()
  controller = task
  transfer.value = w.title
  const finish = transferEvent(w.id, 'WebP')
  try {
    const blob = await originalFile(w.variants.download, task.signal)
    if (task.signal.aborted) return
    saveFile(blob, w.name + '.webp')
    finish('download_handoff')
    addDownload(w.id, 'WebP', w)
    if (!undo.value) announce('Original WebP requested')
  } catch {
    finish(task.signal.aborted ? 'download_cancelled' : 'download_failed')
    if (!task.signal.aborted) failed.value = w
  } finally {
    if (task.signal.aborted) finish('download_cancelled')
    if (controller === task) {
      transfer.value = ''
      controller = undefined
    }
  }
}
