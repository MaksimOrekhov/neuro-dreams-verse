import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, type HistoryState } from 'vue-router'

// Put a modal in history so native Back and the close button dismiss the same layer.
export function usePanel(
  name: string,
  prepare?: () => void,
  entryState?: () => HistoryState | undefined,
) {
  const route = useRoute()
  const router = useRouter()
  const dialog = ref<HTMLDialogElement>()
  const opened = ref(false)

  function sync() {
    opened.value = route.query.panel === name
    if (opened.value && !dialog.value?.open) {
      prepare?.()
      dialog.value?.showModal()
    } else if (!opened.value) {
      dialog.value?.close()
    }
  }
  onMounted(sync)
  watch(() => route.query.panel, sync)

  function open() {
    void router.push({
      path: route.path,
      query: { ...route.query, panel: name },
      state: { ...entryState?.(), galleryPanel: name },
    })
  }
  function close() {
    if (!opened.value) return
    if (history.state?.galleryPanel === name) router.back()
    else void router.replace({ path: route.path, query: { ...route.query, panel: undefined } })
  }

  let startY: number | undefined
  function grab(e: PointerEvent) {
    if (!e.isPrimary || (e.target as Element).closest('button')) return
    startY = e.clientY
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function drop(e: PointerEvent) {
    if (startY !== undefined && e.clientY - startY >= 56) close()
    startY = undefined
  }
  const drag = {
    pointerdown: grab,
    pointerup: drop,
    pointercancel: () => {
      startY = undefined
    },
  }
  return { dialog, open, close, opened, drag }
}
