// Differential gate for memory layer 4 (consolidation proposals and archive candidates). The snapshots in
// __snapshots__/memory-consolidation-differential.test.ts.snap were taken from the code BEFORE the generic half moved into the
// shared part (packages/runtime/src/parts/fact-memory-consolidation.ts); the same scenarios run against the app's wrappers
// afterwards and must give the same proposals, model requests, flag values and archive candidates. Scripted model, fixed clock.
// The apply step and the audit-log writes stay in memory-service.ts (the only durable writer) and are pinned by
// memory-service-parity / memory-consolidation tests, which are unchanged.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { ChatMessage, ILLMClient } from '@buildaharness/runtime'
import {
  proposeConsolidationOps, findArchiveCandidates, memoryConsolidationEnabled, memoryRetentionDays, DEFAULT_MEMORY_RETENTION_DAYS,
  CONSOLIDATION_SYSTEM_PROMPT, type ConsolidationInput,
} from './memory-consolidation.js'
import type { UserFact } from './fact-extraction.js'

const ENV = ['AUDIT_MEMORY_CONSOLIDATION', 'AUDIT_MEMORY_RETENTION_DAYS']
beforeEach(() => { for (const k of ENV) delete process.env[k] })
afterEach(() => { for (const k of ENV) delete process.env[k] })

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v === undefined ? null : v))

function recorder(answer: string | 'throw') {
  const requests: unknown[] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[], tools: unknown, options: Record<string, unknown> | undefined) {
      requests.push({ messages, tools, options: options ? { model: options.model, hasUsage: typeof options.onUsage === 'function' } : null })
      if (answer === 'throw') throw new Error('model down')
      return { content: answer }
    },
  }
  return { llm: llm as unknown as ILLMClient, requests }
}

const INPUT: ConsolidationInput = {
  facts: [
    { ref: 'f1', text: 'likes tea', source: 'user_asserted', key: 'drink', injectedCount: 3, lastInjectedAt: '2026-03-01T00:00:00.000Z' },
    { ref: 'f2', text: 'drinks tea in the morning', source: 'model_inferred' },
    { ref: 'f3', text: 'lives in Lisbon', source: 'user_asserted' },
    { ref: 'f4', text: 'lives in Porto', source: 'user_asserted' },
  ],
  recentChanges: [{ op: 'add', text: 'lives in Porto' }],
  budget: { usedChars: 120, budgetChars: 4000 },
}

describe('layer 4 differential: proposals', () => {
  const cases: Record<string, string | 'throw'> = {
    'merge and tighten and supersede': JSON.stringify({ proposals: [
      { kind: 'merge', refs: ['f1', 'f2'], text: ' likes tea, mornings ', reason: 'same' },
      { kind: 'supersede', refs: ['f3'], by: 'f4', reason: 'moved' },
    ] }),
    'tighten one': JSON.stringify({ proposals: [{ kind: 'tighten', refs: ['f2'], text: 'tea mornings', reason: 'short' }] }),
    'empty': JSON.stringify({ proposals: [] }),
    'unknown ref dropped': JSON.stringify({ proposals: [{ kind: 'merge', refs: ['f1', 'zz'], text: 'x', reason: 'r' }, { kind: 'tighten', refs: ['f3'], text: 'ok', reason: 'r' }] }),
    'repeated ref dropped': JSON.stringify({ proposals: [{ kind: 'tighten', refs: ['f1'], text: 'a', reason: 'r' }, { kind: 'tighten', refs: ['f1'], text: 'b', reason: 'r' }] }),
    'wrong shapes dropped': JSON.stringify({ proposals: [
      { kind: 'merge', refs: ['f1'], text: 'x', reason: 'r' }, { kind: 'merge', refs: ['f1', 'f2'], reason: 'r' },
      { kind: 'tighten', refs: ['f1', 'f2'], text: 'x', reason: 'r' }, { kind: 'supersede', refs: ['f1'], by: 'f1', reason: 'r' },
      { kind: 'supersede', refs: ['f1'], reason: 'r' }, { kind: 'archive', refs: ['f1'], reason: 'r' }, null, 'junk', { kind: 'tighten', refs: [1], text: 'x' },
      { kind: 'tighten', refs: ['f4'], text: 'y'.repeat(501), reason: 'r' }, { kind: 'tighten', refs: ['f4'], text: 'fine', reason: 7 },
    ] }),
    'duplicate refs inside one proposal': JSON.stringify({ proposals: [{ kind: 'merge', refs: ['f1', 'f1', 'f2'], text: 'm', reason: 'r' }] }),
    'fenced json': '```json\n{"proposals":[{"kind":"tighten","refs":["f1"],"text":"t","reason":"r"}]}\n```',
    'proposals not an array': JSON.stringify({ proposals: 'none' }),
    'garbage': 'not json',
    'model throws': 'throw',
  }
  for (const [name, answer] of Object.entries(cases)) {
    it(name, async () => {
      const { llm, requests } = recorder(answer)
      const usage: unknown[] = []
      const result = await proposeConsolidationOps(INPUT, llm, 'm-1', (u) => usage.push(u))
      expect(wire({ result, requests, usage })).toMatchSnapshot()
    })
  }
  it('caps at 50 proposals', async () => {
    const facts = Array.from({ length: 120 }, (_, i) => ({ ref: `r${i}`, text: `t${i}`, source: 'model_inferred' }))
    const { llm } = recorder(JSON.stringify({ proposals: facts.map((f) => ({ kind: 'tighten', refs: [f.ref], text: 'x', reason: 'r' })) }))
    const r = await proposeConsolidationOps({ ...INPUT, facts }, llm)
    expect(r?.length).toBe(50)
  })
  it('system prompt is pinned', () => { expect(CONSOLIDATION_SYSTEM_PROMPT).toMatchSnapshot() })
})

describe('layer 4 differential: flags and archive rule', () => {
  it('flags', () => {
    const out: Record<string, unknown> = { default: memoryConsolidationEnabled({}), retention: memoryRetentionDays({}), constant: DEFAULT_MEMORY_RETENTION_DAYS }
    for (const v of ['1', 'true', 'ON', ' yes ', 'enabled', '0', 'off', '']) out[`on:${v}`] = memoryConsolidationEnabled({ AUDIT_MEMORY_CONSOLIDATION: v })
    for (const v of ['30', '0', '-5', 'abc', '2.5']) out[`days:${v}`] = memoryRetentionDays({ AUDIT_MEMORY_RETENTION_DAYS: v })
    process.env.AUDIT_MEMORY_CONSOLIDATION = '1'; process.env.AUDIT_MEMORY_RETENTION_DAYS = '10'
    out.fromProcess = [memoryConsolidationEnabled(), memoryRetentionDays()]
    expect(wire(out)).toMatchSnapshot()
  })
  it('archive candidates', () => {
    const f = (text: string, extractedAt: string, over: Partial<UserFact> = {}) => ({ text, extractedAt, category: 'other', confidence: 'high', durable: true, ...over }) as unknown as UserFact
    const facts = [
      f('old', '2025-01-01T00:00:00.000Z'),
      f('old but injected', '2025-01-01T00:00:00.000Z', { lastInjectedAt: '2026-04-01T00:00:00.000Z' }),
      f('retired', '2025-01-01T00:00:00.000Z', { retiredAt: '2026-01-01T00:00:00.000Z' } as Partial<UserFact>),
      f('recent', '2026-04-01T00:00:00.000Z'),
      f('bad date', 'nope'),
      f('boundary', '2026-01-10T12:00:00.000Z'),
    ]
    const now = Date.parse('2026-04-10T12:00:00.000Z')
    expect(wire({ d90: findArchiveCandidates(facts, now, 90).map((x) => x.text), d30: findArchiveCandidates(facts, now, 30).map((x) => x.text), none: findArchiveCandidates([], now, 90) })).toMatchSnapshot()
  })
})
