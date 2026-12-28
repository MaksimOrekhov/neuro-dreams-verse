import { track, transferEvent } from '../analytics/events'
import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { Work } from './catalog'
import { picture as fitPicture, type Frame, type Picture } from './crop'
import { addDownload, announce } from './state'
import { exportJpeg as renderJpeg, saveFile } from '../export'

export function usePreviewJpeg(work: () => Work, picture: Ref<Picture | Frame>) {
  const canSend =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  const busy = ref(false)
  const sharing = ref(false)
  const shareNow = ref(false)
  let task: AbortController | undefined
  let prepared: File | undefined

  function cancel() {
    task?.abort()
    task = undefined
    prepared = undefined
    busy.value = shareNow.value = false
  }

  // On the second tap call share synchronously, with a fresh user activation.
  async function send(file: File) {
    const retry = shareNow.value
    shareNow.value = false
    sharing.value = true
    try {
      const data = { files: [file] }
      if (!navigator.canShare(data)) throw Error('File sharing unavailable')
      if (!retry && navigator.userActivation?.isActive === false) {
        shareNow.value = true
        return
      }
      await navigator.share(data)
      track({ event: 'jpg_shared' })
      if (prepared === file) prepared = undefined
    } catch (error) {
      if (file !== prepared) return
      const name = (error as Error).name
      if (!retry && name === 'NotAllowedError') shareNow.value = true
      else if (name !== 'AbortError') announce('Sharing unavailable. Try Download JPG.')
    } finally {
      sharing.value = false
    }
  }

  async function exportJpeg(share = false) {
    if (task || sharing.value) return
    const item = work()
    const finish = share ? undefined : transferEvent(item.id, 'JPG')
    const source = picture.value
    const snapshot = 'output' in source ? source : fitPicture(source)
    if (!prepared) {
      const job = new AbortController()
      task = job
      busy.value = true
      try {
        const blob = await renderJpeg(
          item.variants.download,
          snapshot.crop,
          job.signal,
          snapshot.output,
        )
        if (job !== task || item.id !== work().id) return finish?.('download_cancelled')
        prepared = new File([blob], item.name + '.jpg', { type: blob.type })
      } catch {
        finish?.(task === job ? 'download_failed' : 'download_cancelled')
        if (task === job) announce('Could not create the JPG. Try again or download the original.')
        return
      } finally {
        if (task === job) {
          task = undefined
          busy.value = false
        }
      }
    }
    if (share) return send(prepared)
    try {
      saveFile(prepared, prepared.name)
      finish?.('download_handoff')
      addDownload(item.id, 'JPG', snapshot.output)
    } catch {
      finish?.('download_failed')
      announce('Could not save the JPG. Please try again.')
    } finally {
      cancel()
    }
  }

  watch([work, picture], cancel, { flush: 'sync' })
  onMounted(() => window.addEventListener('pagehide', cancel))
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', cancel)
    cancel()
  })
  return { busy, sharing, canSend, shareNow, exportJpeg, cancel }
}
