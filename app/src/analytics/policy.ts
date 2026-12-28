export const consentKey = 'ndv.measurement.v1'
export const sessionKey = consentKey + '.visit'
export const duration = 180 * 86400000
export const idle = 30 * 60000
export const endpoint = 'https://eu.i.posthog.com/i/v0/e/'
export type Choice = 'allow' | 'decline' | 'exclude'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function eligible(mode: string, url: URL, key: string) {
  if (
    mode === 'regression' &&
    url.hostname === '127.0.0.1' &&
    url.searchParams.get('measurement') === 'test'
  )
    return 'fixture'
  if (
    mode === 'production' &&
    url.origin === 'https://maksimorekhov.github.io' &&
    url.pathname.startsWith('/neuro-dreams-verse/') &&
    /^phc_[a-zA-Z0-9]{20,100}$/.test(key)
  )
    return 'eu'
}
export function readChoice(raw: string | null, now: number) {
  if (!raw) return
  try {
    const { choice, id, time } = JSON.parse(raw)
    if (choice === 'exclude') return { choice: 'exclude' as const }
    if (!Number.isSafeInteger(time) || time > now || now - time >= duration) return
    if (choice === 'decline') return { choice: 'decline' as const }
    if (choice === 'allow' && typeof id === 'string' && uuid.test(id))
      return { choice: 'allow' as const, id }
  } catch {
    /* fail closed */
  }
}
const sources = [
  'x',
  'patreon',
  'deviantart',
  'google',
  'bing',
  'instagram',
  'reddit',
  'pinterest',
  'direct',
  'other',
]
export function attribution(url: URL, referrer: string, publicSlugs: Set<string>) {
  const tag = url.searchParams.get('utm_source')?.toLowerCase()
  let source = 'direct'
  if (tag && sources.includes(tag)) source = tag
  else if (tag === 'twitter') source = 'x'
  else if (referrer) {
    try {
      const domain = new URL(referrer).hostname.replace(/^www\./, '')
      source = ['x.com', 'twitter.com', 't.co', 'mobile.twitter.com'].includes(domain)
        ? 'x'
        : (sources.find((s) => domain === s + '.com') ?? 'other')
    } catch {
      source = 'other'
    }
  }
  const slug = url.searchParams.get('utm_campaign') || ''
  return { source, campaign: publicSlugs.has(slug) ? slug : 'none' }
}
export function visit(
  raw: string | null,
  owner: string,
  now: number,
  entry: ReturnType<typeof attribution>,
  random: () => string,
  slugs: Set<string>,
) {
  try {
    const last = JSON.parse(raw || 'null')
    if (
      last?.owner === owner &&
      typeof last.id === 'string' &&
      uuid.test(last.id) &&
      Number.isSafeInteger(last.at) &&
      now >= last.at &&
      now - last.at < idle &&
      sources.includes(last.source) &&
      (last.campaign === 'none' || slugs.has(last.campaign))
    ) {
      return {
        owner,
        id: last.id as string,
        at: now,
        source: last.source as string,
        campaign: last.campaign as string,
        fresh: false,
      }
    }
  } catch {
    /* discard invalid session */
  }
  return { owner, id: random(), at: now, ...entry, fresh: true }
}
