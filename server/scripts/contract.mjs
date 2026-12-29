import {
  libraryPath,
  operationsPath,
  library,
  operation,
  result,
  conflict,
} from '../dist/library/contract.js'
import {
  paths as account,
  credentials,
  empty,
  viewer,
  csrfHeader,
  cookieName,
} from '../dist/identity/contract.js'
import { paths, responses, slug } from '../dist/catalog/contract.js'
import { desktopPath, desktopName, desktopCatalog } from '../dist/catalog/desktop.js'
import { mediaPath, pattern } from '../dist/media/url.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import openapiTS, { astToString } from 'openapi-typescript'
import { format, resolveConfig } from 'prettier'
import { z } from 'zod'
import { publicOperations } from '../dist/public/contract.js'
import { failures, errorSchema } from '../dist/http/errors.js'

// An explicit allowlist keeps operational and test controllers out of the contract.
const schema = (value) => z.toJSONSchema(value, { target: 'openapi-3.0' })
const document = {
  openapi: '3.0.3',
  info: { title: 'NeuroDreamsVerse API', version: '1' },
  paths: {},
  components: { schemas: { ApiError: schema(errorSchema) } },
}
const headers = { 'X-Request-Id': { required: true, schema: { type: 'string', format: 'uuid' } } }
const errors = Object.fromEntries(
  Object.entries(failures).map(([status, description]) => [
    status,
    {
      description,
      headers,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } },
    },
  ]),
)
const ids = new Set()
for (const { path, method, operationId, description, query, response } of publicOperations) {
  if (!path.startsWith('/api/v1/') || document.paths[path]?.[method] || ids.has(operationId))
    throw Error('Invalid public operation ' + operationId)
  ids.add(operationId)
  const params = schema(query)
  document.paths[path] ??= {}
  document.paths[path][method] = {
    operationId,
    parameters: Object.entries(params.properties).map(([name, value]) => ({
      name,
      in: 'query',
      required: params.required?.includes(name) ?? false,
      schema: value,
    })),
    responses: {
      200: { description, headers, content: { 'application/json': { schema: schema(response) } } },
      ...errors,
    },
  }
}
const validators = {
  ...headers,
  ETag: { schema: { type: 'string' } },
  'Cache-Control': { schema: { type: 'string' } },
  'X-Content-Type-Options': { schema: { type: 'string', enum: ['nosniff'] } },
}
for (const [resource, path] of Object.entries(paths)) {
  const params = [{ name: 'If-None-Match', in: 'header', schema: { type: 'string' } }]
  if (resource !== 'catalog')
    params.unshift({ name: 'slug', in: 'path', required: true, schema: schema(slug) })
  document.paths[path.replace(':slug', '{slug}')] = {
    get: {
      operationId: 'get' + resource[0].toUpperCase() + resource.slice(1),
      description:
        'One complete verified publication. Revision is a decimal string. Revalidate on every use. Unavailable publications return 503 before slug lookup.',
      parameters: params,
      responses: {
        ...errors,
        200: {
          description: 'Verified ' + resource,
          headers: validators,
          content: { 'application/json': { schema: schema(responses[resource]) } },
        },
        304: { description: 'Ready and unchanged', headers: validators },
      },
    },
  }
}
const media = {}
document.paths[mediaPath + '{name}'] = media
for (const method of ['get', 'head']) {
  const head = method === 'head'
  media[method] = {
    operationId: method + 'Media',
    parameters: [
      { name: 'name', in: 'path', required: true, schema: { type: 'string', pattern } },
      { name: 'If-None-Match', in: 'header', schema: { type: 'string' } },
    ],
    responses: {
      ...Object.fromEntries(
        Object.entries(errors).map(([status, value]) => [
          status,
          head ? { description: value.description, headers } : value,
        ]),
      ),
      200: {
        description: 'Verified immutable WebP',
        headers: {
          ...validators,
          'Content-Length': { schema: { type: 'integer' } },
          'Content-Type': { schema: { type: 'string', enum: ['image/webp'] } },
        },
        ...(!head && {
          content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
        }),
      },
      304: { description: 'Verified variant unchanged', headers: validators },
    },
  }
}
document.components.schemas.DesktopCatalog = schema(desktopCatalog)
document.paths[desktopPath + 'catalog'] = {
  get: {
    operationId: 'getDesktopCatalog',
    description:
      'Complete Desktop Edition v1 snapshot. Resolve media paths relative to this URL. A missing publication returns 404. Always revalidate.',
    parameters: [{ name: 'If-None-Match', in: 'header', schema: { type: 'string' } }],
    responses: {
      ...errors,
      200: {
        description: 'Verified desktop catalog',
        headers: validators,
        content: {
          'application/json': { schema: { $ref: '#/components/schemas/DesktopCatalog' } },
        },
      },
      304: { description: 'Verified snapshot unchanged', headers: validators },
    },
  },
}
const desktopMedia = structuredClone(media)
document.paths[desktopPath + 'media/{name}'] = desktopMedia
for (const [method, operation] of Object.entries(desktopMedia)) {
  operation.operationId = method + 'DesktopMedia'
  operation.parameters[0].schema.pattern = desktopName.source
  const ok = operation.responses[200]
  ok.description = 'Verified content-addressed PNG or WebP'
  ok.headers['Content-Type'].schema.enum.push('image/png')
  if (ok.content) ok.content['image/png'] = ok.content['image/webp']
}
document.components.securitySchemes = {
  viewerCookie: {
    type: 'apiKey',
    in: 'cookie',
    name: cookieName,
    description: 'HTTP loopback only',
  },
  secureViewerCookie: {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-' + cookieName,
    description: 'HTTPS only',
  },
}
const ownerHeader = {
  name: 'X-NDV-Owner',
  in: 'header',
  required: false,
  description: 'Expected UUID from /me. Mismatches fail with 401 before access.',
  schema: { type: 'string', format: 'uuid' },
}
const jsonBody = (value) => ({ 'application/json': { schema: schema(value) } })
for (const [operationId, path] of Object.entries(account)) {
  const read = operationId === 'me'
  const acceptsPassword = operationId === 'register' || operationId === 'login'
  const status = read || operationId === 'login' ? 200 : operationId === 'register' ? 202 : 204
  const auth = [{ viewerCookie: [] }, { secureViewerCookie: [] }]
  document.paths[path] = {
    [read ? 'get' : 'post']: {
      operationId,
      description:
        'Optional loopback identity. Same origin only. Registration never signs in or discloses duplicates.',
      security: read || operationId === 'logoutAll' ? auth : [{}, ...auth],
      ...(!read && {
        parameters: [
          ...(!acceptsPassword ? [ownerHeader] : []),
          { name: 'Origin', in: 'header', required: true, schema: { type: 'string' } },
          {
            name: csrfHeader,
            in: 'header',
            required: true,
            schema: { type: 'string', enum: ['1'] },
          },
        ],
        requestBody: { required: true, content: jsonBody(acceptsPassword ? credentials : empty) },
      }),
      responses: {
        ...errors,
        [status]: {
          description:
            status === 202 ? 'Accepted' : status === 204 ? 'Signed out' : 'Current viewer',
          headers: {
            ...headers,
            ...(read && { 'X-NDV-Owner': { required: true, schema: ownerHeader.schema } }),
            'Cache-Control': { schema: { type: 'string', enum: ['private, no-store'] } },
          },
          ...(status === 200 && { content: jsonBody(viewer) }),
        },
      },
    },
  }
}
for (const [path, read] of [
  [libraryPath, true],
  [operationsPath, false],
]) {
  document.paths[path] = {
    [read ? 'get' : 'post']: {
      operationId: read ? 'getLibrary' : 'applyLibraryOperation',
      security: [{ viewerCookie: [] }, { secureViewerCookie: [] }],
      description: read
        ? 'Private library in stable append order. IDs can be unavailable in the current publication.'
        : 'One atomic command. Retry with the identical operation ID, expected revision and command. Rebase conflicts explicitly.',
      parameters: [ownerHeader, ...(read ? [] : document.paths[account.login].post.parameters)],
      ...(!read && {
        requestBody: { required: true, content: jsonBody(operation) },
      }),
      responses: {
        ...errors,
        ...(!read && { 409: { ...errors[409], content: jsonBody(conflict) } }),
        200: {
          description: read ? 'Library' : 'Committed receipt',
          headers: {
            ...headers,
            'Cache-Control': { schema: { type: 'string', enum: ['private, no-store'] } },
          },
          content: jsonBody(read ? library : result),
        },
      },
    },
  }
}
const types =
  '// Generated by npm run contract:generate in server. Do not edit.\n' +
  astToString(await openapiTS(document))
for (const [name, source] of [
  ['openapi.json', JSON.stringify(document)],
  ['../app/src/generated/api.d.ts', types],
]) {
  const filepath = resolve(name)
  const rendered = await format(source, { ...(await resolveConfig(filepath)), filepath })
  if (process.argv.includes('--check')) {
    const current = await readFile(filepath, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return ''
    })
    if (current.replaceAll('\r\n', '\n') !== rendered)
      throw Error('Contract drift in ' + name + '. Run npm run contract:generate.')
  } else {
    await mkdir(dirname(filepath), { recursive: true })
    await writeFile(filepath, rendered)
  }
}
