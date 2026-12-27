import type { Router } from 'vue-router'
import { originalFile, saveFile } from '../export'
import { canonical, collectionPath, wallpaperPath } from '../publicLinks'
import { announce, addDownload, failed, transfer, manualLink } from './state'
import type { Work } from './catalog'
let router: Router
export function bindRouter(r: Router) {
  router = r
}
export function back(fallback = '/home') {
  if (history.state?.back) router.back()
  else void router.replace(fallback)
}

function publicURL(path = location.hash) {
  const route = path.replace(/^#/, '')
  const work = route.match(/^\/(?:work|preview)\/([a-z0-9-]+)$/)
  const group = route.match(/^\/collections\/([a-z0-9-]+)$/)
  if (work) return canonical(wallpaperPath(work[1]))
  if (group) return canonical(collectionPath(group[1]))
  return new URL(path, location.href).href
}
export async function copyLink(path?: string) {
  const url = publicURL(path)
  try {
    await navigator.clipboard.writeText(url)
    announce('Link copied')
  } catch {
    manualLink.value = url
  }
}
export async function share(title: string, path?: string) {
  if (navigator.share) {
    try {
      await navigator.share({ title, url: publicURL(path) })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  await copyLink(path)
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
  try {
    const blob = await originalFile(w.variants.download, task.signal)
    if (task.signal.aborted) return
    saveFile(blob, w.name + '.webp')
    addDownload(w.id, 'WebP', w)
    announce('Original WebP requested')
  } catch {
    if (!task.signal.aborted) failed.value = w
  } finally {
    if (controller === task) {
      transfer.value = ''
      controller = undefined
    }
  }
}
