// The app knows only the event vocabulary. No arbitrary property bags or DOM text.
export type Intent =
  | {
      event: 'download_requested' | 'download_handoff' | 'download_failed' | 'download_cancelled'
      id: number
      format: 'JPG' | 'WebP'
    }
  | {
      event: 'artwork_impression'
      id: number
      surface: 'grid' | 'deck'
      motion?: 'initial' | 'manual' | 'auto'
    }
  | { event: 'artwork_saved' | 'artwork_removed'; id: number }
  | { event: 'collection_saved' | 'collection_removed'; release: string }
  | {
      event:
        | 'link_copied'
        | 'link_shared'
        | 'jpg_shared'
        | 'search_used'
        | 'folder_used'
        | 'outbound_x'
        | 'outbound_patreon'
        | 'crop_changed'
        | 'zoom_changed'
    }
  | { event: 'profile_selected'; profile: string }
  | { event: 'mode_selected'; mode: 'Clean' | 'Lock' | 'Home' }
  | { event: 'filter_changed'; filter: 'theme' | 'palette' | 'hair' | 'light' | 'sort' }
  | { event: 'control_clicked'; control: string; id?: number }
  | { event: 'installation_feedback'; answer: 'yes' | 'no'; id: number }
  | {
      event: 'experience_sample'
      metric: 'lcp_ms' | 'max_interaction_ms' | 'layout_shift' | 'deck_fps'
      value: number
    }
  | { event: 'page_view' | 'preview_view' | 'artwork_view' | 'collection_view' }

let capture: ((intent: Intent) => void) | undefined
export function connect(handler?: typeof capture) {
  capture = handler
}
export function track(intent: Intent) {
  try {
    capture?.(intent)
  } catch {
    /* Measurement must never interrupt an action. */
  }
}
export function transferEvent(id: number, format: 'JPG' | 'WebP') {
  const initial = capture
  track({ event: 'download_requested', id, format })
  let pending = true
  return (event: 'download_handoff' | 'download_failed' | 'download_cancelled') => {
    if (pending && initial && capture === initial) track({ event, id, format })
    pending = false
  }
}
