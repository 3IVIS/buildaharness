import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { InMemoryAdapter } from '../memory/in-memory'
import { SpendCapReachedError } from '../spend'
import { adapterRecordStore, estimateBatch, judgeBatch, judgedRecords, memoryRecordStore, type JudgeSpec, type RecordStore } from './judge-batch'

type Entry = { id: string; label: string }
const spec: JudgeSpec<string, Entry, string> = {
  id: (s) => s,
  render: async (s) => (s === 'secret' ? { skip: 'excluded' } : { text: s }),
  system: 'SYS',
  listKey: 'out',
  entry: z.object({ id: z.string(), label: z.string() }),
  entryId: (e) => e.id,
  toRecord: (e) => (e.label === 'unknown' ? undefined : e.label === 'bad' ? null : e.label),
}
const answer = (user: string, label = 'ok'): string => JSON.stringify({ out: user.split('\n\n=====\n\n').map((id) => ({ id, label })) })

describe('judgeBatch', () => {
  it('batches, skips, and writes only usable entries of the batch, once each', async () => {
    const calls: string[] = []
    const store = memoryRecordStore<string>()
    const r = await judgeBatch(['a', 'secret', 'b', 'c', 'd'], spec, {
      store,
      batchSize: 4,
      ask: async (system, user) => {
        calls.push(`${system}|${user}`)
        return JSON.stringify({ out: [{ id: 'a', label: 'x' }, { id: 'a', label: 'y' }, { id: 'zz', label: 'x' }, { id: 'b' }, { id: 'c', label: 'unknown' }, { id: 'd', label: 'bad' }] })
      },
    })
    expect(calls).toEqual(['SYS|a\n\n=====\n\nb\n\n=====\n\nc\n\n=====\n\nd'])
    expect(r).toMatchObject({ status: 'complete', written: [{ id: 'a', record: 'x' }], skipped: [{ id: 'secret', reason: 'excluded' }], unanswered: ['b', 'd'], failedCalls: 0 })
    expect(await store.get('c')).toBeUndefined()
  })

  it('a failed and an unreadable call write nothing and are counted apart', async () => {
    let n = 0
    const r = await judgeBatch(['a', 'b', 'c'], spec, { store: memoryRecordStore(), batchSize: 1, ask: async (_s, user) => { n++; if (n === 1) throw new Error('x'); return n === 2 ? 'nonsense' : answer(user) } })
    expect(r).toMatchObject({ failed: ['a'], unanswered: ['b'], failedCalls: 2 })
    expect(r.written.map((w) => w.id)).toEqual(['c'])
  })

  it('never overwrites a record pinned before or during the call', async () => {
    const pinned = new Set(['a'])
    const written: string[] = []
    const store: RecordStore<string> = {
      get: async (id) => (pinned.has(id) ? { record: 'mine', pinned: true } : undefined),
      put: async (id) => { written.push(id) },
    }
    const r = await judgeBatch(['a', 'b'], spec, { store, again: true, ask: async (_s, user) => { pinned.add('b'); return answer(user) } })
    expect(written).toEqual([])
    expect(r.skipped).toEqual([{ id: 'a', reason: 'pinned' }, { id: 'b', reason: 'pinned' }])
  })

  it('resumes from the store, and judges again when the basis changed', async () => {
    const store = adapterRecordStore<string>(new InMemoryAdapter(), 'j:')
    let version = '1'
    const based: JudgeSpec<string, Entry, string> = { ...spec, basis: () => version }
    let stop = false
    const first = await judgeBatch(['a', 'b'], based, { store, batchSize: 1, shouldStop: () => stop, ask: async (_s, user) => { stop = true; return answer(user) } })
    expect(first).toMatchObject({ status: 'stopped', notAsked: ['b'] })
    expect(await estimateBatch(['a', 'b'], based, store, { batchSize: 1 })).toEqual({ total: 2, alreadyDone: 1, toJudge: 1, calls: 1 })
    const second = await judgeBatch(['a', 'b'], based, { store, ask: async (_s, user) => answer(user) })
    expect(second.alreadyDone).toEqual(['a'])
    expect(second.written.map((w) => w.id)).toEqual(['b'])
    version = '2'
    expect((await judgeBatch(['a', 'b'], based, { store, ask: async (_s, user) => answer(user) })).written).toHaveLength(2)
  })

  it('settles without a model', async () => {
    const r = await judgeBatch(['a'], { ...spec, settle: async () => ({ record: 'rule' }) }, { store: memoryRecordStore(), ask: async () => { throw new Error('not called') } })
    expect(r).toMatchObject({ settled: ['a'], written: [{ id: 'a', record: 'rule' }], failedCalls: 0 })
  })

  it('a reached spending cap stops the run', async () => {
    let n = 0
    const r = await judgeBatch(['a', 'b', 'c'], spec, { store: memoryRecordStore(), batchSize: 1, ask: async () => { n++; throw new SpendCapReachedError(1, 1) } })
    expect(n).toBe(1)
    expect(r).toMatchObject({ status: 'spend_cap', notAsked: ['a', 'b', 'c'], failed: [], failedCalls: 1 })
  })

  it('a hard stop writes nothing more', async () => {
    const store = memoryRecordStore<string>()
    const control = new AbortController()
    let release: (s: string) => void = () => undefined
    const running = judgeBatch(['a', 'b'], spec, { store, batchSize: 1, signal: control.signal, ask: () => new Promise<string>((r) => { release = r }) })
    await new Promise((r) => setTimeout(r, 0))
    control.abort()
    const r = await running
    release(answer('a'))
    await new Promise((res) => setTimeout(res, 0))
    expect(r).toMatchObject({ status: 'aborted', unanswered: ['a'], notAsked: ['b'], written: [] })
    expect(await store.get('a')).toBeUndefined()
  })

  it('a store failure throws', async () => {
    const store: RecordStore<string> = { get: async () => undefined, put: async () => { throw new Error('disk') } }
    await expect(judgeBatch(['a'], spec, { store, ask: async (_s, user) => answer(user) })).rejects.toThrow('disk')
  })
})

describe('judgeBatch errors', () => {
  it('reports the first error text and kind, and still never throws', async () => {
    let n = 0
    const r = await judgeBatch(['a', 'b', 'c'], spec, { store: memoryRecordStore(), batchSize: 1, ask: async (_s, user) => { n++; if (n === 1) throw new Error('No API key is set'); return n === 2 ? 'nonsense' : answer(user) } })
    expect(r.firstError).toEqual({ kind: 'call_failed', message: 'No API key is set' })
    const batches: (string | undefined)[] = []
    await judgeBatch(['a', 'b'], spec, { store: memoryRecordStore(), batchSize: 1, ask: async (_s, user) => (user === 'a' ? 'nonsense' : answer(user)), onBatch: (b) => batches.push(b.error?.kind) })
    expect(batches).toEqual(['unreadable', undefined])
  })

  it('says a reached cap and a clean run', async () => {
    const capped = await judgeBatch(['a'], spec, { store: memoryRecordStore(), ask: async () => { throw new SpendCapReachedError(1, 1) } })
    expect(capped).toMatchObject({ status: 'spend_cap', firstError: { kind: 'spend_cap' } })
    expect((await judgeBatch(['a'], spec, { store: memoryRecordStore(), ask: async (_s, u) => answer(u) })).firstError).toBeUndefined()
  })
})

describe('judgedRecords', () => {
  it('returns the records made on the item as it is now', async () => {
    const store = memoryRecordStore<string>()
    const based = { ...spec, basis: (s: string) => `v-${s}` }
    await judgeBatch(['a', 'b'], based, { store, ask: async (_s, u) => answer(u, 'yes') })
    const now = await judgedRecords(['a', 'b', 'c'], { id: (s) => s, basis: (s) => (s === 'b' ? 'changed' : `v-${s}`) }, store)
    expect(now).toEqual([{ item: 'a', id: 'a', record: 'yes' }])
  })
})
