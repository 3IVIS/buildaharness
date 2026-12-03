import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient } from '../llm-client'
import { proposeConsolidationOps, findArchiveCandidates, CONSOLIDATION_SYSTEM_PROMPT, DEFAULT_MEMORY_RETENTION_DAYS, MAX_PROPOSALS, type ConsolidationInput } from './fact-memory-consolidation'

function client(answer: string | 'throw') {
  const calls: ChatMessage[][] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[]) {
      calls.push(messages)
      if (answer === 'throw') throw new Error('down')
      return { content: answer }
    },
  }
  return { llm: llm as unknown as ILLMClient, calls }
}
const INPUT: ConsolidationInput = {
  facts: [{ ref: 'a', text: 'likes tea', source: 'user_asserted' }, { ref: 'b', text: 'drinks tea', source: 'model_inferred' }, { ref: 'c', text: 'in Porto', source: 'user_asserted' }],
  recentChanges: [], budget: { usedChars: 1, budgetChars: 2 },
}

describe('proposeConsolidationOps', () => {
  it('sends the prompt and the input as data, keeps valid proposals', async () => {
    const { llm, calls } = client(JSON.stringify({ proposals: [{ kind: 'merge', refs: ['a', 'b'], text: ' tea ', reason: ' same ' }, { kind: 'supersede', refs: ['c'], by: 'a', reason: 'r' }] }))
    const r = await proposeConsolidationOps(INPUT, llm)
    expect(calls[0][0]).toEqual({ role: 'system', content: CONSOLIDATION_SYSTEM_PROMPT })
    expect(JSON.parse(calls[0][1].content)).toEqual(INPUT)
    expect(r).toEqual([{ kind: 'merge', refs: ['a', 'b'], text: 'tea', reason: 'same' }])
  })
  it('drops unknown, reused and wrongly shaped proposals one by one', async () => {
    const { llm } = client(JSON.stringify({ proposals: [
      { kind: 'tighten', refs: ['zz'], text: 'x', reason: 'r' }, { kind: 'tighten', refs: ['a'], text: 'x', reason: 'r' },
      { kind: 'tighten', refs: ['a'], text: 'y', reason: 'r' }, { kind: 'merge', refs: ['b'], text: 'x', reason: 'r' }, { kind: 'archive', refs: ['b'], reason: 'r' },
    ] }))
    expect(await proposeConsolidationOps(INPUT, llm)).toEqual([{ kind: 'tighten', refs: ['a'], text: 'x', reason: 'r' }])
  })
  it('is undefined on a failure or an unusable answer, so nothing changes and the next run retries', async () => {
    expect(await proposeConsolidationOps(INPUT, client('throw').llm)).toBeUndefined()
    expect(await proposeConsolidationOps(INPUT, client('nope').llm)).toBeUndefined()
    expect(await proposeConsolidationOps(INPUT, client('{"proposals":"x"}').llm)).toBeUndefined()
    expect(await proposeConsolidationOps(INPUT, client('{"proposals":[]}').llm)).toEqual([])
  })
  it('caps the count', async () => {
    const facts = Array.from({ length: MAX_PROPOSALS + 5 }, (_, i) => ({ ref: `r${i}`, text: 't', source: 's' }))
    const { llm } = client(JSON.stringify({ proposals: facts.map((f) => ({ kind: 'tighten', refs: [f.ref], text: 'x', reason: 'r' })) }))
    expect((await proposeConsolidationOps({ ...INPUT, facts }, llm))?.length).toBe(MAX_PROPOSALS)
  })
})

describe('findArchiveCandidates', () => {
  const now = Date.parse('2026-04-10T00:00:00.000Z')
  it('uses last injection, else the stated time, skips retired and unparseable dates', () => {
    const facts = [
      { id: 1, extractedAt: '2025-01-01T00:00:00.000Z' },
      { id: 2, extractedAt: '2025-01-01T00:00:00.000Z', lastInjectedAt: '2026-04-01T00:00:00.000Z' },
      { id: 3, extractedAt: '2025-01-01T00:00:00.000Z', retiredAt: '2026-01-01T00:00:00.000Z' },
      { id: 4, extractedAt: 'bad' },
    ]
    expect(findArchiveCandidates(facts, now, DEFAULT_MEMORY_RETENTION_DAYS).map((f) => f.id)).toEqual([1])
  })
})
