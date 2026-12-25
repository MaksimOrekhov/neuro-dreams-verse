import { request } from 'node:http'
import assert from 'node:assert/strict'
import { createApplication } from '../src/application.ts'

export async function identity(runtime, run) {
  const events = []
  const app = await createApplication({ ...runtime, identity: true }, (event) => events.push(event))
  try {
    await app.listen(0, '127.0.0.1')
    const call = (path, body, cookie, headers = {}) =>
      new Promise((resolve, reject) => {
        const req = request(
          'http://127.0.0.1:' + app.getHttpServer().address().port + '/api/v1/' + path,
          {
            method: body ? 'POST' : 'GET',
            headers: {
              host: new URL(runtime.origin).host,
              origin: runtime.origin,
              'x-ndv-request': '1',
              'content-type': 'application/json',
              ...(cookie && { cookie }),
              ...headers,
            },
          },
          (res) => {
            let data = ''
            res.setEncoding('utf8')
            res.on('data', (chunk) => {
              data += chunk
            })
            res.on('end', () => {
              const set = res.headers['set-cookie']?.[0]
              resolve({
                status: res.statusCode,
                set,
                cookie: set?.split(';')[0],
                data,
                owner: res.headers['x-ndv-owner'],
                cache: res.headers['cache-control'],
              })
            })
          },
        )
        req.on('error', reject)
        req.end(JSON.stringify(body))
      })
    const expect = async (status, ...args) => {
      const response = await call(...args)
      assert.equal(response.status, status)
      assert.match(response.cache, /no-store/)
      return response
    }
    await run({ app, events, call, expect })
  } finally {
    await app.close()
  }
}
