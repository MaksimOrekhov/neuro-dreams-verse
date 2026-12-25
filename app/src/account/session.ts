import { computed, ref, shallowRef, reactive, watch } from 'vue'
import { identity, activeViewer, type Session } from '../identity.ts'
import { snapshot } from '../snapshot.ts'
import { fingerprint } from './journal.ts'
import { connect } from './sync.ts'
import { batch, empty, preview, type Guest, type Command } from './model.ts'

export function account(guest: () => Guest, reset: () => void, reload: () => void) {
  const channel = new BroadcastChannel('ndv-session')
  const changes = new BroadcastChannel('ndv-library')
  const session = shallowRef<Session>({ status: 'Checking' })
  const current = shallowRef<ReturnType<typeof connect>>()
  const expired = ref(false),
    guestMode = ref(false),
    error = ref(''),
    working = ref(false)
  const previewData = shallowRef<ReturnType<typeof preview>>()
  const offer = ref(false)
  let hidden = '',
    leaving = false
  function clear() {
    current.value?.close()
    current.value = undefined
    previewData.value = undefined
    offer.value = false
    hidden = ''
    reset()
  }
  let deniedOwner = ''
  function invalidate() {
    deniedOwner = current.value?.owner ?? ''
    client.invalidate()
    void client.refresh()
  }
  const client = identity((next) => {
    const previous = current.value
    const viewer = activeViewer(next)
    session.value = next
    if (next.status === 'Signed out' || (next.status === 'Checking' && !next.viewer)) {
      if (previous && !leaving) expired.value = true
      if (previous || guestMode.value !== (next.status === 'Signed out')) clear()
      guestMode.value = next.status === 'Signed out'
      return
    }
    if (!viewer) {
      previous?.pause()
      return
    }
    if (!viewer.owner || !/^([a-f0-9]{8})-([a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(viewer.owner)) {
      clear()
      guestMode.value = false
      error.value = 'Cannot verify this account. Retry after updating the local server.'
      return
    }
    expired.value = false
    guestMode.value = false
    if (previous?.owner !== viewer.owner) {
      clear()
      current.value = connect(viewer.owner, invalidate, retry, (kind = 'refresh') =>
        changes.postMessage(kind),
      )
    }
    const repeated = deniedOwner === viewer.owner
    deniedOwner = ''
    if (repeated && current.value) {
      current.value.pause()
      current.value.problem.value =
        'Could not verify access to this library. Retry or sign in again.'
    } else if (!leaving) current.value?.resume()
  })
  function retry() {
    if (!working.value) void client.refresh()
  }
  function offline() {
    current.value?.pause()
  }
  channel.onmessage = ({ data }) => {
    if (data !== 'changed' && data !== 'recheck') return
    client.invalidate(data)
    if (data === 'recheck') current.value?.pause()
    void client.refresh()
  }
  changes.onmessage = ({ data }) => {
    if (data === 'queue') void current.value?.observe()
    else retry()
  }
  for (const event of ['focus', 'online', 'pageshow']) window.addEventListener(event, retry)
  window.addEventListener('offline', offline)
  function dispose() {
    clear()
    channel.close()
    changes.close()
    for (const event of ['focus', 'online', 'pageshow']) window.removeEventListener(event, retry)
    window.removeEventListener('offline', offline)
  }
  async function change(input: Parameters<typeof client.change>[0]) {
    if (working.value) return
    working.value = true
    leaving = input.action === 'logout' || input.action === 'logoutAll'
    if (leaving) current.value?.pause()
    try {
      error.value = await client.change(input, (signal) => channel.postMessage(signal))
    } catch {
      error.value = 'This browser cannot coordinate account changes. Try a supported browser.'
    } finally {
      if (leaving && current.value && activeViewer(session.value)) current.value.resume()
      leaving = false
      working.value = false
    }
  }
  function inspect(data: Guest) {
    return preview(
      data,
      current.value!.base.value,
      new Set(snapshot.value.byId.keys()),
      new Set(snapshot.value.volumes.map((v) => v.id)),
    )
  }
  let shown = '',
    shownRevision = ''
  async function review(force = false) {
    const sync = current.value
    if (!sync?.ready.value || !sync.confirmed.value || sync.queue.value.length) return
    const data = guest()
    if (!data.saved.length && !data.bookmarks.length && !data.folders.length) return
    const hash = await fingerprint(data)
    if (sync.journal.value.merged === hash) {
      if (force) sync.message.value = 'This device library has already been merged.'
      return
    }
    if (
      sync !== current.value ||
      sync.queue.value.length ||
      !sync.confirmed.value ||
      (!force && (hash === sync.journal.value.decision || hash === hidden))
    )
      return
    shown = hash
    shownRevision = sync.base.value.revision
    previewData.value = inspect(data)
    offer.value = true
  }
  watch(
    () => [
      current.value,
      current.value?.ready.value,
      current.value?.busy.value,
      current.value?.confirmed.value,
    ],
    () => {
      if (!current.value?.busy.value && !offer.value) void review()
    },
  )
  function cancel() {
    hidden = shown
    offer.value = false
  }
  async function decide(merge: boolean) {
    const sync = current.value
    if (!sync?.ready.value || !sync.confirmed.value || working.value || !previewData.value) return
    working.value = true
    try {
      reload()
      const backup = guest()
      const hash = await fingerprint(backup)
      if (sync !== current.value) return
      if (
        shown !== hash ||
        sync.queue.value.length ||
        shownRevision !== sync.base.value.revision ||
        JSON.stringify(previewData.value) !== JSON.stringify(inspect(backup))
      ) {
        offer.value = false
        error.value = 'Your library changed. Review the updated counts before continuing.'
        await review(true)
        return
      }
      const commands = merge ? batch(previewData.value) : []
      if (commands.length) sync.submit(commands, { backup, fingerprint: hash })
      else await sync.separate(hash)
      cancel()
    } finally {
      working.value = false
    }
  }
  const status = computed(() => {
    const s = current.value
    if (!s)
      return expired.value
        ? 'Session expired'
        : session.value.status === 'Signed out'
          ? 'Guest'
          : session.value.status
    if (s.blocked.value) return 'Action required'
    if (!s.confirmed.value)
      return !navigator.onLine ||
        session.value.status === 'Network error' ||
        s.problem.value.startsWith('Connection')
        ? 'Offline'
        : 'Sync failed'
    if (s.problem.value) return 'Sync failed'
    if (s.busy.value) return 'Syncing…'
    if (s.queue.value.length) return 'Changes pending'
    return s.ready.value ? 'Synced' : 'Checking'
  })
  const blank = empty()
  function send(command: Command) {
    if (!current.value) {
      error.value = 'Check your session or continue as a guest before saving.'
      return
    }
    if ('ids' in command && command.ids && command.ids.length > 1000) {
      const parts: Command[] = []
      for (let i = 0; i < command.ids.length; i += 1000) {
        const ids = command.ids.slice(i, i + 1000)
        parts.push(
          command.type === 'createFolder' && i > 0
            ? { type: 'add', folderId: command.folderId!, ids }
            : { ...command, ids },
        )
      }
      return current.value.submit(parts)
    }
    return current.value.submit([command])
  }
  void client.refresh()
  return reactive({
    session,
    sync: computed(() => current.value && reactive(current.value)),
    status,
    offer,
    preview: previewData,
    guest: computed(guest),
    expired,
    error,
    working,
    guestMode,
    data: computed(() => current.value?.library.value ?? blank),
    send,
    change,
    dispose,
    retry,
    review,
    decide,
    cancel,
  })
}
export type Account = ReturnType<typeof account>
