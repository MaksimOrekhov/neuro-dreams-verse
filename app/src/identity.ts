import type { operations, paths } from './generated/api'

export type Credentials = operations['login']['requestBody']['content']['application/json']
type Viewer = { owner?: string } & operations['me']['responses'][200]['content']['application/json']
type Action = 'register' | 'login' | 'logout' | 'logoutAll'
const urls = {
  me: '/api/v1/me',
  login: '/api/v1/auth/login',
  register: '/api/v1/auth/register',
  logout: '/api/v1/auth/logout',
  logoutAll: '/api/v1/auth/logout-all',
} satisfies Record<Action | 'me', keyof paths>
export type Status =
  | 'Checking'
  | 'Signed out'
  | 'Signed in'
  | 'Service unavailable'
  | 'Network error'
  | 'Rate limited'
  | 'Unexpected response'
export type Session = { viewer?: Viewer; status: Status }
// A cached name is display-only until a current /me confirms it.
export function activeViewer(session: Session) {
  return session.status === 'Signed in' ? session.viewer : undefined
}

type Signal = 'changed' | 'recheck'
type Outcome = 'accepted' | 'rejected' | 'unknown'
function outcome(action: Action, status: number): Outcome {
  const success = action === 'login' ? 200 : action === 'register' ? 202 : 204
  if (status === success) return 'accepted'
  return [400, 401, 403, 404, 409, 413, 415, 429].includes(status) ? 'rejected' : 'unknown'
}
const failure = (status: number): Status =>
  status === 503 ? 'Service unavailable' : status === 429 ? 'Rate limited' : 'Unexpected response'

export function identity(update: (session: Session) => void, request = fetch) {
  let session: Session = { status: 'Checking' }
  let version = 0
  function publish(next: Session) {
    session = next
    update(next)
  }
  const send = (url: string, body?: Credentials | Record<string, never>, owner?: string) =>
    request(url, {
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      ...(body && {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-NDV-Request': '1',
          ...(owner && { 'X-NDV-Owner': owner }),
        },
        body: JSON.stringify(body),
      }),
    })
  function invalidate(signal: Signal = 'changed') {
    version++
    publish({ status: 'Checking', viewer: signal === 'recheck' ? session.viewer : undefined })
  }
  async function refresh() {
    const current = ++version
    let viewer = session.viewer
    let status: Status
    try {
      const response = await send(urls.me)
      if (current !== version) return
      if (response.status === 401) {
        viewer = undefined
        status = 'Signed out'
      } else if (response.status === 200) {
        const data = await response.json().catch(() => null)
        if (current !== version) return
        if (typeof data?.username === 'string' && /^[a-z0-9_]{3,32}$/.test(data.username)) {
          const owner = response.headers?.get('X-NDV-Owner')
          viewer = { username: data.username, ...(owner && { owner }) }
          status = 'Signed in'
        } else status = 'Unexpected response'
      } else status = failure(response.status)
    } catch {
      status = 'Network error'
    }
    if (current === version) {
      publish({ status, viewer })
      return current
    }
  }
  async function change(
    input:
      | { action: 'login' | 'register'; body: Credentials }
      | { action: 'logout' | 'logoutAll'; body?: never },
    notify: (signal: Signal) => void,
  ) {
    const { action, body } = input
    const expected = activeViewer(session)
    return navigator.locks.request('ndv-session', async () => {
      // A queued revocation must not act on a different account after a switch.
      if (!body) {
        if (!expected) return 'Check the current account and try again.'
        const checked = await refresh()
        if (
          checked !== version ||
          expected.username !== activeViewer(session)?.username ||
          expected.owner !== activeViewer(session)?.owner
        )
          return 'Check the current account and try again.'
      }
      if (action !== 'register') version++
      let message: string
      let result: Outcome = 'unknown'
      try {
        const r = await send(urls[action], body ?? {}, body ? undefined : expected?.owner)
        result = outcome(action, r.status)
        if (r.status === 401)
          message = action === 'login' ? 'Invalid credentials' : 'Session expired'
        else if (r.status === 400) message = 'Check username and password'
        else if (action === 'register' && r.status === 202)
          message = 'Request accepted. Try signing in.'
        else if (r.status === (action === 'login' ? 200 : 204)) message = ''
        else message = failure(r.status)
      } catch {
        message = 'Network error'
      }
      if (action !== 'register') {
        // A refusal leaves the cookie alone. Only revalidate this tab.
        // On transport/5xx failures the server might already have committed.
        if (result !== 'rejected') {
          const signal = result === 'accepted' ? 'changed' : 'recheck'
          invalidate(signal)
          notify(signal)
        }
        await refresh()
      }
      return message
    })
  }
  return { invalidate, refresh, change }
}
