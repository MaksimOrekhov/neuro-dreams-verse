import { validateKey } from './storage'

export const mediaPath = '/media/v1/'
export const pattern =
  '^(0|[1-9][0-9]{0,15})-(thumb|preview|download)-([1-9][0-9]{0,9})-([a-f0-9]{64})[.]webp$'
const format = new RegExp(pattern)
export function parseName(name: string) {
  const match = format.exec(name)
  if (!match || !Number.isSafeInteger(Number(match[1])) || Number(match[3]) > 2147483647) return
  const [, work, role, version, sha256] = match
  return { work, role, version, sha256 }
}

export function mediaUrl(work: number, role: string, version: number, sha256: string) {
  validateKey(sha256)
  const name = [work, role, version, sha256].join('-') + '.webp'
  if (!parseName(name)) throw Error('Invalid public variant')
  return mediaPath + name
}
