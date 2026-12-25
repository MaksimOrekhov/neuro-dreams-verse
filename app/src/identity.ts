import type { operations, paths } from './generated/api'

export type Credentials = operations['login']['requestBody']['content']['application/json']
type Viewer = operations['me']['responses'][200]['content']['application/json']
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
const failure = (status: number): Status =>
  status === 503 ? 'Service unavailable' : status === 429 ? 'Rate limited' : 'Unexpected response'

export function identity(update: (session: Session) => void, request = fetch) {
  let confirmed = false
  let version = 0
  let viewer: Viewer | undefined
  const send = (url: string, body?: Credentials | Record<string, never>) =>
    request(url, {
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-NDV-Request': '1' },
        body: JSON.stringify(body),
      }),
    })
  function invalidate() {
    version++
    confirmed = false
    viewer = undefined
    update({ status: 'Checking' })
  }
  async function refresh() {
    const current = ++version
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
          viewer = { username: data.username }
          status = 'Signed in'
        } else status = 'Unexpected response'
      } else status = failure(response.status)
    } catch {
      status = 'Network error'
    }
    if (current === version) {
      confirmed = status === 'Signed in'
      update({ status, viewer })
    }
  }
  async function change(
    input:
      | { action: 'login' | 'register'; body: Credentials }
      | { action: 'logout' | 'logoutAll'; body?: never },
    notify: () => void,
  ) {
    const { action, body } = input
    const expected = viewer?.username
    return navigator.locks.request('ndv-session', async () => {
      // A queued revocation must not act on a different account after a switch.
      if (!body) {
        await refresh()
        if (!expected || expected !== viewer?.username || !confirmed)
          return 'Check the current account and try again.'
      }
      if (action !== 'register') version++
      let message: string
      try {
        const r = await send(urls[action], body ?? {})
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
        invalidate()
        notify()
        await refresh()
      }
      return message
    })
  }
  return { invalidate, refresh, change }
}
