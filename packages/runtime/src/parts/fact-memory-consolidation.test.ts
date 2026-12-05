import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient } from '../llm-client'
import { proposeConsolidationOps, findArchiveCandidates, planProposalApplication, CONSOLIDATION_SYSTEM_PROMPT, DEFAULT_MEMORY_RETENTION_DAYS, MAX_PROPOSALS, type ConsolidationInput } from './fact-memory-consolidation'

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

describe('planProposalApplication', () => {
  const fact = (text: string, extra: Record<string, unknown> = {}): any => ({ text, extractedAt: `2026-01-0${text.length}T00:00:00.000Z`, sourceTurn: 't', durable: true, source: 'model_inferred', ...extra })
  const admit = (c: any): any => ({ action: 'admit', fact: c })
  it('merge: originals retired in one group, replacement keeps user_asserted when a source had it, order recorded', () => {
    const a = fact('a'); const b = fact('bb', { source: 'user_asserted', key: 'k' }); const z = fact('zzz')
    const out = planProposalApplication({ id: 'c1', kind: 'merge', factIds: [], text: 'ab', reason: 'r', createdAt: 'n', touchesUserAsserted: true }, [a, z, b], [a, b], { retiredAt: 'R', turn: 's', admit })
    if (!out.ok) throw new Error('refused')
    expect(out.next.map((x: any) => x.text)).toEqual(['zzz', 'ab'])
    expect(out.next[1]).toMatchObject({ source: 'user_asserted', origin: 'user' })
    expect(out.drafts.map((d) => [d.op, d.index, d.group])).toEqual([['retire', 0, 'consolidation:c1'], ['replace', 1, 'consolidation:c1']])
    expect(out.retiredNow.every((x: any) => x.retiredAt === 'R')).toBe(true)
  })
  it('archive sets aside without a replacement; a gate refusal changes nothing', () => {
    const a = fact('a')
    const out = planProposalApplication({ id: 'c2', kind: 'archive', factIds: [], reason: 'r', createdAt: 'n', touchesUserAsserted: false }, [a], [a], { retiredAt: 'R', turn: 's', admit })
    expect(out).toMatchObject({ ok: true, next: [], archivedNow: [{ text: 'a', retiredAt: 'R' }] })
    const refused = planProposalApplication({ id: 'c3', kind: 'tighten', factIds: [], text: 'x', reason: 'r', createdAt: 'n', touchesUserAsserted: false }, [a], [a], { retiredAt: 'R', turn: 's', admit: (c: any) => ({ action: 'drop', fact: c }) })
    expect(refused.ok).toBe(false)
  })
})
