import { randomUUID } from 'node:crypto'
import { json, type RequestHandler } from 'express'
import { fail } from './errors'

export const maxJsonBytes = 64 * 1024
export type AccessLog = (event: {
  requestId: string
  method: string
  status: number
  durationMs: number
}) => void

export function transport(
  origin: string,
  log: AccessLog,
  publicationSandbox = false,
): RequestHandler {
  const parser = json({ limit: maxJsonBytes, strict: true, inflate: false })
  const identityParser = json({ limit: 2048, strict: true, inflate: false })
  return (req, res, next) => {
    const requestId = randomUUID()
    const started = performance.now()
    res.setHeader('X-Request-Id', requestId)
    res.once('finish', () =>
      log({
        requestId,
        method: req.method,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      }),
    )
    const safe = ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
    const hasBody =
      Boolean(req.headers['transfer-encoding']) || Number(req.headers['content-length']) > 0
    if (!safe && req.headers.origin !== origin) return fail(res, 403)
    if (!hasBody) return next()
    if (safe) return fail(res, 400)
    // The sandbox controller consumes one bounded binary upload after authentication.
    if (
      publicationSandbox &&
      req.method === 'POST' &&
      /^\/api\/v1\/author\/publications\/[0-9a-f-]{36}\/stage\/[0-9a-f]{64}$/.test(
        req.originalUrl,
      ) &&
      req.is('image/webp')
    )
      return next()
    if (!req.is('application/json')) return fail(res, 415)
    const parse = /^\/api\/v1\/(auth\/|me(?:\?|$))/i.test(req.originalUrl) ? identityParser : parser
    parse(req, res, (error?: { status?: number }) => {
      if (!error) return next()
      fail(res, error.status === 413 || error.status === 415 ? error.status : 400)
    })
  }
}
