import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { KeyValueFactRepository, createWriteLock } from './fact-memory-store'
import { FactEventTransaction, FactMemoryWiring, FactSessionDigests } from './fact-memory-wiring'
import type { MemoryEvent, MemoryEventDraft } from './fact-memory-events'

const draft = (id: string): MemoryEventDraft => ({ session: 's', turn: 't', kind: 'promote', factId: id, reason: 'user_stated', sources: [], decidedBy: 'rule' }) as unknown as MemoryEventDraft

function make(opts: { stored?: boolean; keep?: number } = {}) {
  const raw = new InMemoryAdapter()
  const repo = new KeyValueFactRepository(raw)
  const wiring = new FactMemoryWiring<{ text: string }, 'add', FactEventTransaction>({
    repo, raw, lock: createWriteLock('wiring-test-' + Math.random()), makeTransaction: (r) => new FactEventTransaction(r),
    clock: () => 'T', keys: { audit: 'audit', events: 'events', consolidationState: 'cs' }, auditKeep: opts.keep ?? 3, eventsKeep: 10, eventsStored: () => opts.stored ?? true,
  })
  return { raw, repo, wiring }
}

describe('FactMemoryWiring', () => {
  it('lands all writes together, stores events and hands them to sinks after the commit', async () => {
    const { wiring } = make()
    const seen: MemoryEvent[][] = []
    wiring.addEventSink({ emit: (e) => { seen.push(e) } })
    await wiring.transaction(async (repo) => { repo.put('x', [1]); await wiring.emitEvents([draft('a'), draft('b')], repo) })
    expect(seen[0]!.map((e) => e.seq)).toEqual([1, 2])
    expect((await wiring.getEvents()).map((e) => e.factId)).toEqual(['a', 'b'])
    await wiring.transaction(async (repo) => { await wiring.emitEvents([draft('c')], repo) })
    expect((await wiring.getEvents(1))[0]!.seq).toBe(3)
  })
  it('with the stored log off, only sinks see events and they keep counting', async () => {
    const { wiring } = make({ stored: false })
    const seen: MemoryEvent[] = []
    wiring.addEventSink({ emit: (e) => { seen.push(...e) } })
    await wiring.transaction(async (repo) => { await wiring.emitEvents([draft('a')], repo) })
    await wiring.transaction(async (repo) => { await wiring.emitEvents([draft('b')], repo) })
    expect(seen.map((e) => e.seq)).toEqual([1, 2])
    expect(await wiring.getEvents()).toEqual([])
  })
  it('a sink that throws does not break the write; no events without a sink or log', async () => {
    const { wiring, repo } = make()
    wiring.addEventSink({ emit: () => { throw new Error('x') } })
    await expect(wiring.transaction(async (r) => { r.put('k', [1]); await wiring.emitEvents([draft('a')], r) })).resolves.toBeUndefined()
    expect(await repo.list('k')).toEqual([1])
  })
  it('rotates the audit log but keeps entries newer than the consolidation watermark', async () => {
    const { wiring, raw } = make({ keep: 2 })
    const add = (n: number) => wiring.transaction((repo) => wiring.appendAuditEntries(Array.from({ length: n }, () => ({ op: 'add', factId: 'f', store: 'durable', writer: 'w', turn: 't' }) as never), repo))
    await add(2)
    await raw.set('cs', { lastSeq: 0 })
    await add(2)
    expect((await wiring.getAuditLog()).map((e) => e.seq)).toEqual([1, 2, 3, 4])
    await raw.set('cs', { lastSeq: 4 })
    await add(1)
    expect((await wiring.getAuditLog()).map((e) => e.seq)).toEqual([4, 5])
  })
})

describe('FactSessionDigests', () => {
  const msgs = (...roles: Array<'user' | 'assistant'>) => roles.map((role) => ({ role, content: role }))
  function digests(over: { off?: boolean; result?: 'none' | 'throw' | 'ok'; queued?: number } = {}) {
    const calls: Array<{ extractFacts: boolean; n: number }> = []
    const d = new FactSessionDigests<string, { forget(id?: string): Promise<number> }>({
      isMemoryOff: async () => over.off === true,
      makeStore: () => ({ forget: async () => 2 }),
      write: async (args, onUsage) => {
        calls.push({ extractFacts: args.extractFacts, n: args.messages.length })
        if (over.result === 'throw') throw new Error('x')
        onUsage({ inputTokens: 3, outputTokens: 4, costUsd: 0.5 } as never)
        return over.result === 'none' ? null : { digest: { sessionId: 'd' } as never, facts: ['f'] }
      },
      end: async () => {},
      queueCandidates: async () => over.queued ?? 1,
      summaryHeader: 'SUMMARY:',
    })
    return { d, calls }
  }
  it('skips without a user message and when memory is off; counts cost', async () => {
    const a = digests()
    expect(await a.d.writeSessionDigest('s', msgs('assistant'))).toBeNull()
    expect(await a.d.writeSessionDigest('s', msgs('user'))).toEqual({ sessionId: 'd' })
    expect(a.d.usage).toEqual({ inputTokens: 3, outputTokens: 4, costUsd: 0.5 })
    expect(await digests({ off: true }).d.writeSessionDigest('s', msgs('user'))).toBeNull()
  })
  it('fails open', async () => {
    expect(await digests({ result: 'throw' }).d.writeSessionDigest('s', msgs('user'))).toBeNull()
    expect(await digests({ result: 'throw' }).d.flushBeforeCompaction('s', msgs('user'))).toBe(0)
  })
  it('the flush drops an earlier summary message and queues the facts', async () => {
    const a = digests({ queued: 2 })
    expect(await a.d.flushBeforeCompaction('s', [{ role: 'user', content: 'SUMMARY: x' }, ...msgs('user')])).toBe(2)
    expect(a.calls).toEqual([{ extractFacts: true, n: 1 }])
    expect(await a.d.flushBeforeCompaction('s', [{ role: 'user', content: 'SUMMARY: x' }])).toBe(0)
    expect(await a.d.forget()).toBe(2)
  })
})
