import { describe, it, expect } from 'vitest'
import { eventFromAudit, factKey, foldDurable, scrubForgotten, trimEvents, formatMemoryEvents, filterEvents, type MemoryEvent } from './fact-memory-events'

const fact = { text: 'lives in Oslo', extractedAt: '2026-01-01T00:00:00.000Z', source: 'user_asserted', sourceTurn: 't1', evidence: 'I live in Oslo' }
const ev = (draft: ReturnType<typeof eventFromAudit>, seq: number): MemoryEvent => ({ ...draft, seq, at: 'now' })

describe('fact memory events', () => {
  it('derives kind, reason and sources from the op and the fact bits, with text only on request', () => {
    const a = { op: 'add' as const, factId: `${fact.text}|${fact.extractedAt}`, after: fact, store: 'durable' as const, writer: 'recordFacts', turn: 's1' }
    expect(eventFromAudit(a, false)).toMatchObject({ kind: 'promote', reason: 'user_stated', decidedBy: 'rule', factId: factKey(fact) })
    expect(eventFromAudit(a, false).after).toBeUndefined()
    expect(eventFromAudit(a, true).sources[0]).toMatchObject({ type: 'user_message', quote: 'I live in Oslo' })
  })

  it('replays the durable ids, scrubs a forgotten fact and trims to the newest', () => {
    const add = ev(eventFromAudit({ op: 'add', factId: 'x|1', after: fact, store: 'durable', writer: 'recordFacts', turn: 's' }, true), 1)
    const gone = ev(eventFromAudit({ op: 'remove', factId: 'x|1', before: fact, store: 'durable', writer: 'forget', turn: 's' }, true), 2)
    expect(foldDurable([add]).ids).toEqual([add.factId])
    expect(foldDurable([add, gone]).ids).toEqual([])
    expect(scrubForgotten([add], new Set([add.factId]))[0].after).toBeUndefined()
    expect(trimEvents([add, gone], 1)).toEqual([gone])
    expect(filterEvents([add, gone], { kind: 'forget' })).toEqual([gone])
    expect(formatMemoryEvents([])).toContain('No memory events')
  })
})
