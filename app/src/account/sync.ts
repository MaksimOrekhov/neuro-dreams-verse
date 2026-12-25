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
  affected,
  checkSize,
  enqueue,
  openJournal,
  records,
  replaceHead,
  storageError,
  type Entry,
  type Journal,
} from './journal.ts'

import {
  classify,
  delay,
  receiptValid,
  snapshotValid,
  conflictValid,
  type Refusal,
} from './outcome.ts'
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
    timer = 0,
    notBefore = 0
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
  function retryLater(reason: string, wait = 0) {
    if (stopped) return
    pause()
    problem.value = reason
    notBefore = Date.now() + wait
    if (attempt < 3 && navigator.onLine && wait < 2147483647)
      timer = window.setTimeout(refresh, Math.max(wait, [1500, 4000, 10000][attempt++]))
  }
  async function request(
    body?: Entry,
  ): Promise<Library | Receipt | Conflict | { refused: Refusal } | undefined> {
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
      const kind = classify(response.status, !!body)
      if (kind === 'recheck') {
        pause()
        expired()
        return
      }
      if (kind === 'limited' || kind === 'unknown' || kind === 'unavailable') {
        retryLater(
          kind === 'limited'
            ? 'Rate limited. Please try again later.'
            : body
              ? 'Waiting for confirmation. Your change is still here.'
              : 'Service unavailable. Your changes are still here.',
          delay(response.headers.get('Retry-After')),
        )
        return
      }
      if (kind !== 'library' && kind !== 'receipt' && kind !== 'conflict') return { refused: kind }
      const data = await response.json().catch(() => null)
      alive()
      if (
        (kind === 'library' && snapshotValid(data)) ||
        (kind === 'receipt' && body && receiptValid(data, body)) ||
        (kind === 'conflict' && conflictValid(data))
      )
        return data
      retryLater('Could not verify the server response. Retry to check your library.')
    } catch {
      retryLater(offline)
    }
  }
  // Never hold the journal lock over HTTP. Edits can reach disk during a slow request.
  function mutate<T>(fn: (d: Journal) => T, extra: { backup?: Guest; cache?: Library } = {}) {
    return navigator.locks.request(lock, async () => {
      alive()
      const [d, stored] = extra.cache ? await disk.snapshot() : [await disk.log(), undefined]
      const value = fn(d)
      checkSize(d)
      const cache = extra.cache
      if (cache) {
        if (stored && !snapshotValid(stored)) throw Error(storageError)
        if (stored && BigInt(stored.revision) > BigInt(cache.revision)) extra.cache = stored
        if (!d.queue.length && !staged.value.length && extra.cache === cache) d.last = Date.now()
      }
      alive()
      await disk.write({ log: d, ...extra })
      alive()
      if (extra.cache) base.value = extra.cache
      journal.value = d
      return value
    })
  }
  async function snapshot(min = '0') {
    const data = await request()
    if (!data || !('saved' in data)) return
    if (
      BigInt(data.revision) < BigInt(min) ||
      BigInt(data.revision) < BigInt(base.value.revision)
    ) {
      retryLater('The server is behind this device. Retry later.')
      return
    }
    return data
  }
  async function pull() {
    const data = await snapshot()
    if (!data) return false
    await mutate(() => undefined, { cache: data })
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
          if (head.retryAt && head.retryAt > Date.now()) {
            retryLater('Please wait before retrying.', head.retryAt - Date.now())
            return
          }
          delete head.retryAt
          head.state = 'sending'
          head.attempts++
          return head
        })
        if (!item) return
        const response = await request(item)
        if (!response || 'saved' in response) {
          if (!stopped && notBefore > Date.now())
            await mutate((d) => {
              if (d.queue[0]?.operationId === item.operationId) d.queue[0].retryAt = notBefore
            })
          return
        }
        if ('refused' in response) {
          await mutate((d) => {
            const head = d.queue[0]
            if (head?.operationId !== item.operationId) throw Error(storageError)
            head.reason = response.refused
            head.state = 'blocked'
          })
          changed = true
          return
        }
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
        // A replay may return a historical receipt. Read through without
        // committing an intermediate snapshot or dropping the durable head.
        const readBack =
          item.attempts > 1 || response.undo || item.expectedRevision !== base.value.revision
        const command =
          item.command.type === 'createFolder'
            ? { ...item.command, folderId: response.folderId }
            : item.command
        const cache = readBack
          ? await snapshot(response.revision)
          : {
              ...(response.changed ? project(base.value, command) : base.value),
              revision: response.revision,
            }
        if (!cache) return
        const merged = await mutate(
          (d) => {
            if (d.queue[0]?.operationId !== item.operationId) throw Error(storageError)
            d.queue.shift()
            const next = d.queue[0]
            if (next?.after === item.operationId) next.expectedRevision = response.revision
            if (!next) d.aliases = Object.fromEntries(Object.entries(d.aliases).slice(-32))
            if (d.importing && !d.queue.some((e) => e.importId === d.importing?.id)) {
              d.merged = d.decision = d.importing.fingerprint
              delete d.importing
              return true
            }
          },
          { cache },
        )
        changed = true
        if (merged) message.value = 'Libraries merged. Your device copy is unchanged.'
        if (response.undo) {
          const { restored, skipped } = response.undo
          message.value = skipped.length
            ? restored.length + ' restored · ' + skipped.length + ' kept newer changes.'
            : 'Change undone.'
        }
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
              const [log, cache] = await disk.snapshot()
              alive()
              journal.value = log
              if (cache && !snapshotValid(cache)) throw Error(storageError)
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
    if (Date.now() < notBefore) {
      clearTimeout(timer)
      if (attempt <= 3 && notBefore - Date.now() < 2147483647)
        timer = window.setTimeout(refresh, notBefore - Date.now())
      return
    }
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
    if (!ready.value || (migration && blocked.value) || stopped || !commands.length) {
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
        if (migration && (d.importing || d.merged === migration.fingerprint || d.queue.length))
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
  async function resolve(useMine: boolean, name?: string) {
    const item = journal.value.queue[0]
    if (!item?.reason || !confirmed.value) return
    const reviewed = affected(journal.value.queue).map((e) => e.operationId)
    const revision = base.value.revision
    try {
      await mutate((d) => {
        if (d.queue[0]?.operationId !== item.operationId || !d.queue[0]?.reason) return
        if (useMine) {
          let command = item.command
          if (name !== undefined && 'name' in command) command = { ...command, name }
          else if (item.reason !== 'STALE_REVISION') return
          replaceHead(d, revision, command)
          if (item.expectedRevision !== revision && d.queue[1]) d.queue[1].after = undefined
        } else {
          const discard = new Set(affected(d.queue).map((e) => e.operationId))
          if (discard.size !== reviewed.length || reviewed.some((id) => !discard.has(id))) {
            message.value = 'Pending changes have changed. Review them again.'
            return
          }
          if (d.importing && item.importId === d.importing.id) {
            d.decision = d.importing.fingerprint
            delete d.importing
          }
          // Bridge only known sequence links. Never advance past an unseen peer revision.
          const removed = new Map(
            d.queue.filter((e) => discard.has(e.operationId)).map((e) => [e.operationId, e]),
          )
          d.queue = d.queue.filter((e) => !discard.has(e.operationId))
          for (const e of d.queue) {
            while (e.after && removed.has(e.after)) {
              const predecessor = removed.get(e.after)!
              e.after = predecessor.after
              if (predecessor.operationId === item.operationId)
                e.expectedRevision = item.expectedRevision
            }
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
