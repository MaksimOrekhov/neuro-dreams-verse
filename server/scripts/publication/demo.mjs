import { createInterface } from 'node:readline/promises'
import { tmpdir } from 'node:os'
import { stack, origin } from '../account-stack.mjs'
import { enable, produce, stage, client } from './producer.mjs'
import { preview } from './review.mjs'

if (process.env.PGDATABASE !== 'ndv_test' || process.env.PGHOST !== '127.0.0.1')
  throw Error('Use an isolated local ndv_test cluster')
process.env.NDV_MEDIA_ROOT = tmpdir()
await stack(async ({ query, key, sweep }) => {
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  const send = client(key)
  const jobs = []
  let serial = 0,
    view,
    active
  const ask = async (prompt) => (await terminal.question(prompt + ' > ')).trim()
  async function inspect() {
    const report = await send(active.id + '/inspect')
    view?.close()
    view = await preview(report, active.draft.objects)
    console.log(
      'Open the private review locally. Do not copy this link into logs or chats.',
      view.info.url,
    )
    if (
      (await ask('After inspecting this edition type APPROVE TEST or press Enter to defer')) !==
      'APPROVE TEST'
    )
      return
    active.confirm = { confirm: 'APPROVE-TEST-' + report.reviewId }
    active.withdraw = { confirm: 'WITHDRAW-TEST-' + report.reviewId }
    await send(active.id + '/approve', active.confirm)
    await commit()
  }
  async function commit() {
    if (!active?.confirm) throw Error()
    const receipt = await send(active.id + '/commit', active.confirm)
    view?.close()
    console.log(
      'Original publication receipt',
      receipt.revision,
      origin + '/#/collections/' + receipt.slug,
    )
    console.log('Current state', (await send(active.id)).state)
  }
  try {
    console.log(
      'Disposable gallery',
      origin,
      '· Open Collections in a fresh browser profile. Refocus to refresh.',
    )
    for (;;) {
      const cmd = await ask(
        'one / four / subset / ten · review · retry · status · cancel · rollback · sweep · q',
      )
      if (cmd === 'q') break
      try {
        if (['one', 'four', 'subset', 'ten'].includes(cmd)) {
          if (
            active &&
            !['Cancelled', 'Published', 'Withdrawn', 'Expired', 'Stale'].includes(
              (await send(active.id)).state,
            )
          ) {
            console.log('Complete or cancel the pending draft first.')
            continue
          }
          const draft = await produce(query, cmd, serial++)
          const report = await send('prepare', draft.input)
          active = { id: report.id, draft }
          jobs.push(active)
          console.log('Draft', jobs.length, report.summary)
          await stage(send, draft)
          await inspect()
        } else if (cmd === 'review') {
          await stage(send, active.draft)
          await inspect()
        } else if (cmd === 'status')
          for (const [i, job] of jobs.entries()) console.log(i + 1, (await send(job.id)).state)
        else if (cmd === 'retry') await commit()
        else if (cmd === 'cancel') {
          await send(active.id + '/cancel', {})
          view?.close()
        } else if (cmd === 'rollback') {
          const job = jobs[Number(await ask('Draft number')) - 1]
          if (
            job?.withdraw &&
            (await ask('Type WITHDRAW TEST to remove this edition from view')) === 'WITHDRAW TEST'
          )
            console.log(
              'Restored at revision',
              (await send(job.id + '/rollback', job.withdraw)).revision,
            )
        } else if (cmd === 'sweep') {
          const { found, protected: kept, candidates, bytes } = await sweep()
          console.log({ found, kept, candidates, bytes })
        }
      } catch {
        console.log('Request not confirmed. Check status. Retry a commit with the same draft.')
      }
    }
  } finally {
    view?.close()
    terminal.close()
  }
}, enable)
