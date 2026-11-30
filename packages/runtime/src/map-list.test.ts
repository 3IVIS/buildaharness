import { describe, expect, it } from 'vitest'
import { Budget } from '@buildaharness/harness'
import { mapLimit, mapList } from './map-list'

const tick = () => new Promise((r) => setTimeout(r, 1))
function deferred<T = void>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

describe('mapList', () => {
  it('keeps at most `concurrency` in flight and returns outcomes in item order', async () => {
    for (const concurrency of [1, 3, 10]) {
      let active = 0, peak = 0
      const r = await mapList([5, 1, 4, 2, 3], { concurrency }, async (n) => {
        active++; peak = Math.max(peak, active)
        await new Promise((res) => setTimeout(res, n))
        active--
        return n * 10
      })
      expect(r.status).toBe('complete')
      expect(r.outcomes).toEqual([50, 10, 40, 20, 30].map((value) => ({ status: 'done', value })))
      expect(peak).toBe(Math.min(concurrency, 5))
    }
  })

  it('records a failing item and carries on with the rest', async () => {
    const seen: Array<[number, number]> = []
    const boom = new Error('boom')
    const r = await mapList([1, 2, 3], { onSettled: (p) => seen.push([p.done, p.failed]) }, async (n) => {
      if (n === 2) throw boom
      return n
    })
    expect(r.status).toBe('complete')
    expect(r.outcomes).toEqual([{ status: 'done', value: 1 }, { status: 'failed', error: boom }, { status: 'done', value: 3 }])
    expect(seen).toEqual([[1, 0], [1, 1], [2, 1]])
  })

  it("onItemError 'throw' rejects at once and starts nothing more, also on the other lanes", async () => {
    const started: number[] = []
    const slow = deferred()
    const run = mapList([1, 2, 3, 4], { concurrency: 2, onItemError: 'throw' }, async (n) => {
      started.push(n)
      if (n === 1) await slow.promise
      if (n === 2) throw new Error('boom')
    })
    await expect(run).rejects.toThrow('boom')
    slow.resolve()
    await tick()
    expect(started).toEqual([1, 2])
  })

  it("onItemError 'throw' does not lose an error that lands together with another item's success", async () => {
    const a = deferred(), b = deferred()
    const run = mapList([1, 2, 3], { concurrency: 2, onItemError: 'throw' }, async (n) => {
      if (n === 1) await a.promise
      if (n === 2) await b.promise
    })
    a.resolve()
    b.reject(new Error('late'))
    await expect(run).rejects.toThrow('late')
  })

  it('a throwing onSettled ends the run with its error', async () => {
    await expect(mapList([1, 2], { onSettled: () => { throw new Error('callback') } }, async (n) => n)).rejects.toThrow('callback')
  })

  it('an abort returns without waiting, keeps what finished and drops the late result', async () => {
    const stop = new AbortController()
    const hang = deferred<string>()
    let signalSeen: AbortSignal | undefined
    const settled: number[] = []
    const run = mapList(['a', 'b', 'c'], { signal: stop.signal, onSettled: (p) => settled.push(p.index) }, async (item, i, ctx) => {
      signalSeen = ctx.signal
      return i === 0 ? item : hang.promise
    })
    await tick()
    stop.abort()
    const r = await run
    expect(r.status).toBe('aborted')
    expect(r.outcomes).toEqual([{ status: 'done', value: 'a' }, { status: 'abandoned' }, { status: 'not_started' }])
    expect(signalSeen?.aborted).toBe(true)
    hang.resolve('too late')
    await tick()
    expect(r.outcomes[1]).toEqual({ status: 'abandoned' })
    expect(settled).toEqual([0])
  })

  it('an already aborted signal starts nothing', async () => {
    const stop = new AbortController()
    stop.abort()
    let calls = 0
    const r = await mapList([1, 2], { signal: stop.signal }, async () => { calls++ })
    expect(calls).toBe(0)
    expect(r.status).toBe('aborted')
  })

  it('shouldStop lets the running items finish and keeps their results', async () => {
    let stop = false
    const r = await mapList([1, 2, 3, 4], { concurrency: 2, shouldStop: () => stop }, async (n) => {
      await tick()
      stop = true
      return n
    })
    expect(r.status).toBe('stopped')
    expect(r.outcomes).toEqual([{ status: 'done', value: 1 }, { status: 'done', value: 2 }, { status: 'not_started' }, { status: 'not_started' }])
  })

  it('a stop that arrives when nothing is left to start leaves the run complete', async () => {
    let stop = false
    const r = await mapList([1], { shouldStop: () => stop }, async () => { stop = true })
    expect(r.status).toBe('complete')
  })

  it('an empty list is complete', async () => {
    expect(await mapList([], {}, async () => { throw new Error('never') })).toEqual({ outcomes: [], status: 'complete' })
  })

  it('reserves budget before starting, so parallel lanes cannot overspend it', async () => {
    let calls = 0
    const r = await mapList([1, 2, 3, 4, 5], { concurrency: 5, budget: { budget: new Budget({ maxCalls: 3 }) } }, async () => { await tick(); calls++ })
    expect(calls).toBe(3)
    expect(r.status).toBe('budget_exhausted')
    expect(r.budget?.callsUsed).toBe(3)
    expect(r.outcomes.map((o) => o.status)).toEqual(['done', 'done', 'done', 'not_started', 'not_started'])
  })

  it('charges the real cost, and starts more once a reservation turns out too large', async () => {
    const r = await mapList([1, 2, 3], {
      concurrency: 3,
      budget: { budget: new Budget({ maxCalls: 4 }), reserve: () => ({ calls: 4 }), charge: () => ({ calls: 1 }) },
    }, async () => { await tick() })
    expect(r.status).toBe('complete')
    expect(r.budget?.callsUsed).toBe(3)
  })

  it('tells each item what is left, and stops once the charges reach the ceiling', async () => {
    const left: number[] = []
    const r = await mapList<number, number>([3, 4, 5], {
      budget: { budget: new Budget({ maxCalls: 6 }), reserve: () => ({}), charge: (o) => ({ calls: o.status === 'done' ? o.value : 0 }) },
    }, async (cost, _i, ctx) => { left.push(ctx.budget!.remaining('calls')); return cost })
    expect(left).toEqual([6, 3])
    expect(r.status).toBe('budget_exhausted')
    expect(r.budget?.callsUsed).toBe(7)
  })

  it('charges an abandoned item its reservation', async () => {
    const stop = new AbortController()
    const run = mapList([1], { signal: stop.signal, budget: { budget: new Budget({ maxCalls: 5 }) } }, () => new Promise<void>(() => {}))
    await tick()
    stop.abort()
    expect((await run).budget?.callsUsed).toBe(1)
  })
})

describe('mapLimit', () => {
  it('runs every item and a limit below 1 means 1', async () => {
    const seen: number[] = []
    await mapLimit([1, 2], 0, async (n) => { seen.push(n) })
    expect(seen).toEqual([1, 2])
  })
})
