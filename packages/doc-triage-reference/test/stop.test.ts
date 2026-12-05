// @vitest-environment node
import { gate } from '@buildaharness/runtime/testkit'
import { describe, expect, it } from 'vitest'
import { judgesEverything, setup, shownIds } from './helpers.js'

const files = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`d${String(i).padStart(2, '0')}.txt`, `text ${i}`]))

describe('stopping a review', () => {
  it('a soft stop sends no further batch, keeps what was judged, and the next run carries on', async () => {
    const first = gate()
    const asked = gate()
    const s = setup({
      files,
      model: judgesEverything(() => true, async () => {
        asked.open(undefined)
        await first.promise // the first batch is in flight
      }),
    })
    const job = s.app.session.start('review')
    const events: string[] = []
    job.subscribe((e) => events.push(e.kind))
    await asked.promise
    job.stop('soft')
    first.open(undefined)
    const outcome = await job.done

    expect(outcome.status).toBe('done')
    const r = (outcome as { result: any }).result
    expect(r.status).toBe('stopped')
    expect(r.written).toHaveLength(10)
    expect(r.notAsked).toHaveLength(15)
    expect(s.model.calls).toHaveLength(1)
    expect(events.at(-1)).toBe('done')

    // resume is running it again: the ten that were judged are not asked about twice
    const next = (await s.run('review')).result
    expect(next).toMatchObject({ status: 'complete', alreadyDone: expect.any(Array) })
    expect(next.alreadyDone).toHaveLength(10)
    expect(next.written).toHaveLength(15)
    expect(s.model.calls.slice(1).map((c) => shownIds(c).length)).toEqual([10, 5])
  })

  it('a hard stop of a review is a soft one: it declares soft', async () => {
    expect(setup().app.session.describe().actions.find((a) => a.name === 'review')).toMatchObject({ stop: 'soft' })
    expect(setup().app.session.describe().actions.filter((a) => a.name !== 'review').every((a) => a.stop === 'none')).toBe(true)
  })

  it('an action that cannot be stopped ignores a stop', async () => {
    const s = setup({ files: { 'a.txt': 'x' } })
    const job = s.app.session.start('list')
    job.stop('hard')
    expect((await job.done).status).toBe('done')
  })
})
