import { computed, ref, shallowRef } from 'vue'
import {
  empty,
  project,
  type Library,
  type Command,
  type Receipt,
  type Conflict,
  type Guest,
} from './model.ts'
import {
  checkSize,
  enqueue,
  openJournal,
  records,
  replaceHead,
  storageError,
  type Entry,
  type Journal,
} from './journal.ts'

const path = '/api/v1/me/library'
const offline = 'Connection lost. Changes will stay on this device until you reconnect.'
export function connect(
  owner: string,
  expired: () => void,
  refresh: () => void,
  notify: (kind?: string) => void,
) {
  const base = shallowRef<Library>(empty())
  const journal = shallowRef<Journal>({ owner, queue: [], aliases: {} })
  const staged = shallowRef<Entry[]>([])
  const queue = computed(() => [...journal.value.queue, ...staged.value])
  const blocked = computed(() => journal.value.queue[0]?.reason)
  const library = computed(() =>
    blocked.value
      ? base.value
      : queue.value.reduce((s, item) => project(s, item.command), base.value),
  )
  const problem = ref(''),
    message = ref(''),
    busy = ref(false),
    ready = ref(false),
    confirmed = ref(true)
  let db: IDBDatabase | undefined
  let disk: ReturnType<typeof records>
  let stopped = false,
    attempt = 0,
    timer = 0
  const controller = new AbortController()
  const lock = 'ndv-library-' + owner
  function alive() {
    if (stopped) throw Error('Closed')
  }
  function pause() {
    confirmed.value = false
    clearTimeout(timer)
  }
  function close() {
    pause()
    stopped = true
    controller.abort()
    db?.close()
  }
  function failure(error: unknown) {
    if (stopped) return
    problem.value =
      error instanceof Error &&
      (error.message.startsWith('Queue full') || error.message.startsWith('Damaged account'))
        ? error.message
        : storageError
    ready.value = false
  }
  function retryLater(reason: string) {
    if (stopped) return
    pause()
    problem.value = reason
    if (attempt < 3 && navigator.onLine)
      timer = window.setTimeout(refresh, [1500, 4000, 10000][attempt++])
  }
  async function request(body?: Entry) {
    alive()
    if (!confirmed.value) return
    try {
      const response = await fetch(path + (body ? '/operations' : ''), {
        method: body ? 'POST' : 'GET',
        credentials: 'same-origin',
        mode: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
        headers: {
          'X-NDV-Owner': owner,
          ...(body && { 'X-NDV-Request': '1', 'Content-Type': 'application/json' }),
        },
        body:
          body &&
          JSON.stringify({
            command: body.command,
            operationId: body.operationId,
            expectedRevision: body.expectedRevision,
          }),
      })
      alive()
      if (response.status === 401) {
        expired()
        return
      }
      if (response.status !== 200 && response.status !== 409) {
        retryLater(
          response.status === 429
            ? 'Rate limited. Please try again later.'
            : response.status === 400
              ? 'The change was rejected. Check your library before retrying.'
              : 'Service unavailable. Your changes are still here.',
        )
        return
      }
      const data = await response.json()
      alive()
      return data
    } catch {
      retryLater(offline)
    }
  }
  // Never hold the journal lock over HTTP. Edits can reach disk during a slow request.
  function mutate<T>(fn: (d: Journal) => T, extra: { backup?: Guest; cache?: Library } = {}) {
    return navigator.locks.request(lock, async () => {
      alive()
      const d = await disk.log()
      const value = fn(d)
      checkSize(d)
      alive()
      await disk.write({ log: d, ...extra })
      alive()
      journal.value = d
      return value
    })
  }
  async function pull() {
    const data: Library | undefined = await request()
    if (!data) return false
    if (BigInt(data.revision) < BigInt(base.value.revision)) {
      retryLater('The server is behind this device. Retry later.')
      return false
    }
    await mutate(
      (d) => {
        d.last = Date.now()
      },
      { cache: data },
    )
    base.value = data
    ready.value = true
    return true
  }
  async function drain() {
    let changed = false,
      rebases = 0
    try {
      while (confirmed.value && ready.value && journal.value.queue.length && !blocked.value) {
        const item = await mutate((d) => {
          const head = d.queue[0]
          if (!head || head.reason) return
          head.state = 'sending'
          head.attempts++
          return head
        })
        if (!item) return
        const response: Receipt | Conflict | undefined = await request(item)
        if (!response) return
        if ('reason' in response) {
          if (!(await pull())) return
          if (
            response.independent &&
            response.currentRevision === base.value.revision &&
            ++rebases <= 3
          ) {
            await mutate((d) => {
              replaceHead(d, response.currentRevision, item.command)
              // A later queued edit must still be checked against its own original base.
              if (d.queue[1]) d.queue[1].after = undefined
            })
            continue
          }
          await mutate((d) => {
            d.queue[0].reason = response.reason
            d.queue[0].state = 'blocked'
          })
          changed = true
          return
        }
        if (response.operationId !== item.operationId) throw Error(storageError)
        changed = true
        // Replay can return a historical receipt. Never substitute it for a fresh read.
        const readBack =
          item.attempts > 1 || response.undo || item.expectedRevision !== base.value.revision
        if (readBack && !(await pull())) return
        if (!readBack)
          base.value = { ...project(base.value, item.command), revision: response.revision }
        if (response.undo) {
          const { restored, skipped } = response.undo
          message.value = skipped.length
            ? restored.length + ' restored · ' + skipped.length + ' kept newer changes.'
            : 'Change undone.'
        }
        await mutate((d) => {
          d.queue.shift()
          const next = d.queue[0]
          if (next?.after === item.operationId) next.expectedRevision = response.revision
          d.last = Date.now()
          if (d.importing && !d.queue.some((e) => e.importId === d.importing?.id)) {
            d.merged = d.decision = d.importing.fingerprint
            delete d.importing
            message.value = 'Libraries merged. Your device copy is unchanged.'
          }
          if (!next) d.aliases = Object.fromEntries(Object.entries(d.aliases).slice(-32))
        })
      }
      if (!journal.value.queue.length && confirmed.value) {
        problem.value = ''
        attempt = 0
      }
    } finally {
      if (changed && !stopped) notify()
    }
  }
  let pending = false,
    readRequested = false
  async function sync(read = false) {
    if (stopped || !confirmed.value) return
    readRequested ||= read
    if (busy.value) {
      pending = true
      return
    }
    busy.value = true
    try {
      do {
        pending = false
        await navigator.locks.request(lock + '-send', async () => {
          alive()
          const fetchLatest = readRequested
          readRequested = false
          if (!disk || !ready.value) {
            if (!db) db = await openJournal()
            if (stopped) {
              db.close()
              return
            }
            disk = records(db, owner)
            await navigator.locks.request(lock, async () => {
              journal.value = await disk.log()
              const cache = await disk.read('cache')
              if (cache && BigInt(cache.revision) >= BigInt(base.value.revision)) {
                base.value = cache
                ready.value = true
              }
            })
          }
          if (fetchLatest || !ready.value) {
            if (!(await pull())) return
          }
          await drain()
        })
      } while ((pending || readRequested) && confirmed.value && !stopped)
    } catch (e) {
      failure(e)
    } finally {
      busy.value = false
    }
  }
  async function observe() {
    if (!disk || stopped) return
    try {
      await navigator.locks.request(lock, async () => {
        alive()
        const d = await disk.log()
        alive()
        journal.value = d
      })
    } catch (e) {
      failure(e)
    }
  }
  function resume() {
    confirmed.value = true
    clearTimeout(timer)
    problem.value = ''
    void sync(true)
  }
  function submit(
    commands: Command[],
    migration?: { fingerprint: string; backup: Guest },
    undoTarget?: string,
  ) {
    if (!ready.value || blocked.value || stopped || !commands.length) {
      message.value = 'Open your account to review sync before editing.'
      return
    }
    const revision = base.value.revision
    const id = migration ? crypto.randomUUID() : undefined
    let entries: Entry[]
    try {
      entries = enqueue({ owner, queue: [...queue.value], aliases: {} }, commands, revision, id)
    } catch {
      problem.value = 'Queue full. Sync pending changes before adding more.'
      return
    }
    staged.value = [...staged.value, ...entries]
    message.value = ''
    void mutate(
      (d) => {
        if (
          d.queue[0]?.reason ||
          (migration && (d.importing || d.merged === migration.fingerprint || d.queue.length))
        )
          return
        const previous = d.queue.at(-1)
        if (undoTarget) {
          const target = d.aliases[undoTarget] ?? undoTarget
          if (previous?.operationId === target && previous.state === 'queued') {
            d.queue.pop()
            return
          }
          entries[0].command = { type: 'undo', target }
        }
        if (migration) d.importing = { id: id!, fingerprint: migration.fingerprint }
        entries[0].after = previous?.operationId
        d.queue.push(...entries)
      },
      migration ? { backup: migration.backup } : {},
    )
      .then(() => {
        if (!stopped) notify('queue')
        void sync()
      })
      .catch((e) => {
        failure(e)
        if (!stopped) problem.value = 'Change not saved. ' + problem.value
      })
      .finally(() => {
        staged.value = staged.value.filter((e) => !entries.includes(e))
      })
    return () => {
      for (const entry of [...entries].reverse()) {
        const target = entry.operationId
        submit([{ type: 'undo', target }], undefined, target)
      }
    }
  }
  async function resolve(useMine: boolean) {
    const item = journal.value.queue[0]
    if (!item?.reason || !confirmed.value) return
    try {
      await mutate((d) => {
        if (d.queue[0]?.operationId !== item.operationId || !d.queue[0]?.reason) return
        if (useMine) {
          replaceHead(d, base.value.revision, item.command)
          if (d.queue[1]) d.queue[1].after = undefined
        } else {
          d.queue.shift()
          if (d.queue[0]) d.queue[0].after = undefined
          if (d.importing && !d.queue.some((e) => e.importId === d.importing?.id)) {
            d.decision = d.importing.fingerprint
            delete d.importing
          }
        }
      })
      notify()
      await sync(true)
    } catch (e) {
      failure(e)
    }
  }
  async function separate(fingerprint: string) {
    try {
      await mutate((d) => {
        if (!d.importing) d.decision = fingerprint
      })
    } catch (e) {
      failure(e)
    }
  }
  return {
    owner,
    base,
    library,
    journal,
    queue,
    problem,
    blocked,
    message,
    busy,
    ready,
    confirmed,
    observe,
    resume,
    submit,
    resolve,
    separate,
    close,
    pause,
    sync,
  }
}
