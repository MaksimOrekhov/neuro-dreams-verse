import { onBeforeUnmount, ref, watch } from 'vue'
import type { Wallpaper } from '../catalog'
import { originalFile, saveFile } from '../export'

export function useOriginal(item: () => Wallpaper, onDispatch: () => void) {
  const pending = ref(false)
  const error = ref('')
  let job: AbortController | undefined
  function cancel() {
    job?.abort()
    job = undefined
    pending.value = false
    error.value = ''
  }
  watch(() => item().id, cancel, { flush: 'sync' })
  onBeforeUnmount(cancel)

  async function downloadOriginal() {
    if (job) return
    const task = new AbortController()
    job = task
    pending.value = true
    error.value = ''
    const work = item()
    try {
      const blob = await originalFile(work.variants.download, task.signal)
      if (task.signal.aborted || item().id !== work.id) return
      saveFile(blob, work.name + '.webp')
      onDispatch()
    } catch {
      if (!task.signal.aborted) error.value = 'Original unavailable. Try again.'
    } finally {
      if (job === task) {
        pending.value = false
        job = undefined
      }
    }
  }
  return { pending, error, downloadOriginal, cancel }
}
