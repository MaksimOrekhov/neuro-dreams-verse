import { createHash } from 'node:crypto'
import { fields } from '../src/content/editorial.ts'
import { reject } from './identity.mjs'

export const capability = 'desktop.premiumQhd.v1'
export const premiumMethod = 'diffusion-premium'
const hash = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)

// This binds the Studio decision to one variant. It does not authenticate
// the operator or reconstruct either private graph.
export function decision(p) {
  const values = [
    capability,
    p.sourceKind,
    p.sourceSha256,
    p.sourceGraphSha256,
    p.retryOfSha256,
    p.profile,
    p.refineGraphSha256,
    p.resultSha256,
    p.cleanedSha256,
    p.pixelSha256,
  ]
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

function valid(p, qhd) {
  fields(
    p,
    'sourceKind sourceWidth sourceHeight sourceSha256 sourceGraphSha256 retryOfSha256 profile refineGraphSha256 resultSha256 cleanedSha256 pixelSha256 scale pipeline cropped expanded sourceVerified refineVerified ownerApproval',
  )
  const retry = p.sourceKind === 'retry'
  const hashes = [
    p.sourceSha256,
    p.sourceGraphSha256,
    p.refineGraphSha256,
    p.resultSha256,
    ...(retry ? [p.retryOfSha256] : []),
  ]
  return (
    (retry || (p.sourceKind === 'generated' && p.retryOfSha256 === null)) &&
    hashes.every(hash) &&
    new Set(hashes).size === hashes.length &&
    p.sourceWidth === 1280 &&
    p.sourceHeight === 720 &&
    p.scale === '2/1' &&
    p.pipeline === 'lanczos-vae-diffusion-v1' &&
    ['gentle', 'balanced'].includes(p.profile) &&
    p.cropped === false &&
    p.expanded === false &&
    p.sourceVerified === true &&
    p.refineVerified === true &&
    hash(p.pixelSha256) &&
    hash(p.cleanedSha256) &&
    p.cleanedSha256 === qhd.sha256 &&
    p.cleanedSha256 !== p.sourceSha256 &&
    p.ownerApproval === decision(p)
  )
}

// Strip evidence before any public projection. Unknown fields fail closed.
export function takeEvidence(input) {
  const pixels = new Map()
  if (!Array.isArray(input.works)) reject('INVALID_EDITION', 'works')
  for (const [i, work] of input.works.entries()) {
    const qhd = work?.downloads?.qhd
    if (qhd?.method !== premiumMethod) continue
    let ok = false
    try {
      ok = valid(work.proof, qhd)
    } catch {
      // Never echo private evidence.
    }
    if (!ok) reject('INVALID_PREMIUM_PROOF', 'proof', i + 1)
    pixels.set(i, work.proof.pixelSha256)
    delete work.proof
  }
  if (!pixels.size) reject('INVALID_PREMIUM_PROOF', 'works')
  return pixels
}
