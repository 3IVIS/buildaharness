// Unit behaviour of the memory core: stored shape, tiers, budgeted render, write gate, routing, audit and undo.
// Ported from adapter/tests/test_agent_memory_pure.py. What memory-core-contract.test.ts already pins (contract
// constants, the route table, the gate pipeline, undo messages) is not repeated here. TS has no pure audit/undo
// functions, so those are driven through MemoryService over a seeded in-memory store.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import {
  MemoryService, admitCandidate, renderFactsBlock, excludeInjectedBlock, memoryWriteGateEnabled, memoryAuditLogEnabled,
  AUDIT_LOG_KEEP, AUDIT_LOG_KEY, CONSOLIDATION_STATE_KEY, DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, REJECTED_FACTS_KEY, RETIRED_FACTS_KEY,
  type AuditEntry, type PendingFact,
} from './memory-service.js'
import { resolveMemoryWriteMode, resolveWriteRoute } from './memory-governance.js'
import { tierForFact, type UserFact } from './fact-extraction.js'

const T0 = '2026-01-01T00:00:00.000Z'
const HEADER = '\nKnown facts about the user:\n'
const CLEAN = { containsSecret: false, looksLikeInstruction: false }

const mk = (text = 'x', over: Partial<UserFact> = {}): UserFact => ({ text, extractedAt: T0, sourceTurn: 's', durable: true, source: 'user_asserted', ...over })
const idOf = (f: UserFact): string => `${f.text}|${f.extractedAt}`

const llm = { async *callChat() { yield '' }, async callChatSync() { return '' }, async callChatStructured() { return { content: JSON.stringify({ contradictions: [], corroborations: [] }) } } }
function makeService() {
  const memory = new InMemoryAdapter()
  const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm as never, () => undefined, () => '', () => 4000, () => 'staged', () => T0)
  return { memory, service }
}
const entry = (seq: number, over: Partial<AuditEntry> = {}): AuditEntry => ({ seq, at: T0, op: 'add', factId: `f${seq}`, store: 'durable', writer: 'w', turn: 't', ...over })

beforeEach(() => { process.env.AUDIT_MEMORY_AUDIT_LOG = '1' })
afterEach(() => { delete process.env.AUDIT_MEMORY_AUDIT_LOG; delete process.env.AUDIT_MEMORY_WRITE_GATE })

describe('stored shape', () => {
  it('a stored fact never carries the transient judgement, gate on or off', async () => {
    for (const gate of ['1', '0']) {
      process.env.AUDIT_MEMORY_WRITE_GATE = gate
      const { service, memory } = makeService()
      await service.recordFacts('s', 'hi', [{ text: 'the user likes tea', durable: true, confidence: 'high', category: 'preference', ...CLEAN }])
      const stored = JSON.stringify([await memory.get(DURABLE_FACTS_KEY), await memory.get('facts:s'), await memory.get(AUDIT_LOG_KEY)])
      expect(stored).toContain('likes tea')
      expect(stored).not.toContain('judgement')
      expect(stored).not.toContain('containsSecret')
    }
  })

  it('an audit entry identifies a fact as text|extractedAt', async () => {
    const { service, memory } = makeService()
    await service.submitCandidate('digest', mk('a b', { source: 'model_inferred', confidence: 'high' }), 's')
    expect(((await memory.get(AUDIT_LOG_KEY)) as AuditEntry[])[0].factId).toBe(`a b|${T0}`)
  })

  it('a pending entry without a category is stored as "other"', async () => {
    const { service, memory } = makeService()
    await service.submitCandidate('digest', mk('m', { source: 'model_inferred', confidence: 'high' }), 's')
    expect(((await memory.get(PENDING_CONFIRMATION_KEY)) as PendingFact[])[0].category).toBe('other')
  })

  it('undoing a reject restores the pending entry with its extras', async () => {
    const { service, memory } = makeService()
    const pend: PendingFact = { ...mk('m', { source: 'model_inferred' }), category: 'other', previouslyRejected: true }
    await memory.set(PENDING_CONFIRMATION_KEY, [pend])
    await service.rejectPendingFact(0)
    expect((await service.undoAudit(1)).ok).toBe(true)
    expect(await memory.get(PENDING_CONFIRMATION_KEY)).toEqual([pend])
  })
})

describe('tiers (structural rule)', () => {
  const rows: [Partial<UserFact>, string][] = [
    [{ origin: 'agent', category: 'identity' }, 'episodic'],
    [{ origin: 'tool' }, 'episodic'],
    [{ origin: 'web', source: 'externally_verified' }, 'episodic'],
    [{ source: 'observed', category: 'identity' }, 'episodic'],
    [{ source: 'model_inferred', confidence: 'medium', category: 'identity' }, 'episodic'],
    [{ source: 'model_inferred', confidence: 'high', durable: false }, 'episodic'],
    [{ source: 'model_inferred', confidence: 'high', category: 'identity' }, 'identity'],
    [{ category: 'identity' }, 'identity'],
    [{ category: 'preference' }, 'preference'],
    [{ category: 'preference', durable: false }, 'semantic'],
    [{ category: 'occupation' }, 'semantic'],
    [{}, 'semantic'],
    [{ origin: 'user', category: 'identity' }, 'identity'],
    [{ source: 'externally_verified', category: 'identity' }, 'identity'],
  ]
  it.each(rows)('%j is %s', (over, tier) => {
    expect(tierForFact(mk('x', over))).toBe(tier)
  })

  it('with a category present the wording decides nothing', () => {
    expect(tierForFact(mk('My name is Priya and I love tea', { category: 'other' }))).toBe('semantic')
    expect(tierForFact(mk('zzz', { category: 'identity' }))).toBe('identity')
  })
})

describe('budgeted render', () => {
  it('an empty list renders as an empty block', () => {
    expect(renderFactsBlock([], 4000)).toEqual({ block: '', shown: [], droppedCount: 0 })
  })

  it('header, one line per fact, and the unconfirmed suffix only on medium or low model facts', () => {
    const facts = [mk('a', { category: 'identity' }), mk('b', { source: 'model_inferred', confidence: 'medium', durable: false })]
    expect(renderFactsBlock(facts, 4000).block).toBe(`${HEADER}- a\n- b (unconfirmed)`)
    expect(renderFactsBlock([mk('c', { source: 'model_inferred', confidence: 'low' })], 4000).block).toContain('- c (unconfirmed)')
    expect(renderFactsBlock([mk('c', { source: 'model_inferred', confidence: 'high', category: 'identity' })], 4000).block).not.toContain('(unconfirmed)')
  })

  it('orders by priority, then newest, then last injected, then later position', () => {
    const facts = [
      mk('session', { extractedAt: '2026-03-01T00:00:00.000Z', durable: false }),
      // the newer one comes first in the list, so position alone would order these two the other way round
      mk('sem-new', { extractedAt: '2026-02-01T00:00:00.000Z' }),
      mk('sem-old', { extractedAt: '2026-01-01T00:00:00.000Z' }),
      mk('ident', { extractedAt: '2025-01-01T00:00:00.000Z', category: 'identity' }),
      mk('tie-a', { extractedAt: '2026-02-01T00:00:00.000Z', lastInjectedAt: '2026-05-01T00:00:00.000Z' }),
      mk('tie-b', { extractedAt: '2026-02-01T00:00:00.000Z', lastInjectedAt: '2026-06-01T00:00:00.000Z' }),
    ]
    expect(renderFactsBlock(facts, 4000).shown.map((f) => f.text)).toEqual(['ident', 'tie-b', 'tie-a', 'sem-new', 'sem-old', 'session'])
    expect(renderFactsBlock([mk('first'), mk('second')], 4000).shown.map((f) => f.text)).toEqual(['second', 'first'])
  })

  it('skips a line that does not fit, still fits a later shorter one, counts drops and charges the separator', () => {
    const long = mk('L'.repeat(100), { extractedAt: '2026-03-01T00:00:00.000Z' })
    const short = mk('s', { extractedAt: '2026-02-01T00:00:00.000Z' })
    const budget = HEADER.length + '- s'.length
    const r = renderFactsBlock([long, short], budget)
    expect(r.shown.map((f) => f.text)).toEqual(['s'])
    expect(r.droppedCount).toBe(1)
    const two = [mk('a', { extractedAt: '2026-02-01T00:00:00.000Z' }), mk('b', { extractedAt: '2026-01-01T00:00:00.000Z' })]
    expect(renderFactsBlock(two, budget + 3).shown).toHaveLength(1)
    expect(renderFactsBlock(two, budget + 3).droppedCount).toBe(1)
    expect(renderFactsBlock(two, budget + 4).shown).toHaveLength(2)
  })

  it('leaves retired facts out without counting them as dropped', () => {
    const r = renderFactsBlock([mk('gone', { retiredAt: T0 }), mk('kept')], 4000)
    expect(r.shown.map((f) => f.text)).toEqual(['kept'])
    expect(r.droppedCount).toBe(0)
  })

  it('measures the budget in UTF-16 units', () => {
    expect('😀'.length).toBe(2)
    const exact = HEADER.length + '- 😀'.length
    expect(renderFactsBlock([mk('😀')], exact).shown).toHaveLength(1)
    expect(renderFactsBlock([mk('😀')], exact - 1).shown).toHaveLength(0)
  })
})

describe('write gate', () => {
  it('off: admits unchanged, without the judgement and without a default origin', () => {
    const d = admitCandidate(mk('x', { source: 'model_inferred', judgement: CLEAN }), false)
    expect(d.action).toBe('admit')
    expect(d.fact).toStrictEqual(mk('x', { source: 'model_inferred' }))
  })

  it('a user_asserted user-origin fact is not judged and gets the default origin', () => {
    const d = admitCandidate(mk(), true)
    expect(d.action).toBe('admit')
    expect(d.fact.origin).toBe('user')
  })

  it.each([undefined, {}, { containsSecret: false }, { looksLikeInstruction: false }])('a model fact with judgement %j fails closed', (judgement) => {
    const d = admitCandidate(mk('x', { source: 'model_inferred', judgement }), true)
    expect(d.action).toBe('session')
    expect(d.fact.durable).toBe(false)
  })

  it('a secret is redacted and the evidence cleared; with nothing left the candidate is dropped', () => {
    const judgement = { containsSecret: true, redactedText: 'has an api key', looksLikeInstruction: false }
    const d = admitCandidate(mk('key is sk-123', { source: 'model_inferred', evidence: 'sk-123', judgement }), true)
    expect(d.action).toBe('admit')
    expect(d.fact.text).toBe('has an api key')
    expect(d.fact.evidence).toBeUndefined()
    expect(JSON.stringify(d.fact)).not.toContain('sk-123')
    for (const redactedText of ['  ', '', undefined]) {
      expect(admitCandidate(mk('x', { source: 'model_inferred', judgement: { containsSecret: true, redactedText, looksLikeInstruction: false } }), true).action).toBe('drop')
    }
  })

  it('an instruction-shaped claim is flagged, after redaction', () => {
    const judgement = { containsSecret: true, redactedText: 'clean', looksLikeInstruction: true }
    const d = admitCandidate(mk('secret', { source: 'model_inferred', judgement }), true)
    expect(d.action).toBe('flag')
    expect(d.fact).toMatchObject({ flagged: true, text: 'clean' })
  })

  it.each(['agent', 'tool', 'web'] as const)('a %s origin is never admitted, even user_asserted and durable, judged or not', (origin) => {
    for (const judgement of [CLEAN, undefined]) {
      const d = admitCandidate(mk('x', { origin, judgement }), true)
      expect(d.action).toBe('session')
      expect(d.fact.durable).toBe(false)
    }
  })

  it('does not mutate its input', () => {
    const c = mk('x', { source: 'model_inferred', judgement: CLEAN })
    const before = structuredClone(c)
    admitCandidate(c, true)
    expect(c).toStrictEqual(before)
  })

  it('the injected block is removed verbatim only: no near match, and a blank block removes nothing', () => {
    const block = `${HEADER}- a\n- b`
    expect(excludeInjectedBlock(`hi${block}there`, block)).toBe('hi\nthere')
    expect(excludeInjectedBlock('hi - a there', block)).toBe('hi - a there')
    expect(excludeInjectedBlock(`hi${block}there`, block.toUpperCase())).toBe(`hi${block}there`)
    expect(excludeInjectedBlock('text', '')).toBe('text')
    expect(excludeInjectedBlock('a  b', '  ')).toBe('a  b')
  })

  it('both memory flags are OFF unless set to an on value, and each reads its own variable', () => {
    for (const read of [memoryWriteGateEnabled, memoryAuditLogEnabled]) {
      expect(read({})).toBe(false)
      expect(read({ AUDIT_MEMORY_WRITE_GATE: 'off', AUDIT_MEMORY_AUDIT_LOG: 'off' })).toBe(false)
      expect(read({ AUDIT_MEMORY_WRITE_GATE: '1', AUDIT_MEMORY_AUDIT_LOG: '1' })).toBe(true)
    }
    expect(memoryWriteGateEnabled({ AUDIT_MEMORY_AUDIT_LOG: '1' })).toBe(false)
    expect(memoryAuditLogEnabled({ AUDIT_MEMORY_WRITE_GATE: '1' })).toBe(false)
  })
})

describe('routing', () => {
  it.each(['digest', 'reviewer', 'consolidation'] as const)('%s writes durable only in auto', (writer) => {
    const f = mk('x', { source: 'model_inferred', confidence: 'high' })
    expect(resolveWriteRoute('auto', writer, f)).toBe('durable')
    expect(resolveWriteRoute('staged', writer, f)).toBe('pending')
    expect(resolveWriteRoute('user_only', writer, f)).toBe('pending')
  })

  it('an unknown mode resolves to staged and never widens authority', () => {
    for (const raw of ['AUTO ', 'yolo', undefined, null, 1]) expect(resolveMemoryWriteMode(raw)).toBe('staged')
  })

  it('user_only never lets the model create a durable fact; the user still can', () => {
    for (const confidence of ['high', 'medium', 'low', undefined] as const) {
      expect(resolveWriteRoute('user_only', 'in_turn', mk('x', { source: 'model_inferred', confidence }))).not.toBe('durable')
    }
    expect(resolveWriteRoute('user_only', 'in_turn', mk())).toBe('durable')
  })
})

describe('audit log', () => {
  const draft = (n: number) => ({ op: 'add', factId: `f${n}`, store: 'durable', writer: 'w', turn: 't' })
  const appender = (service: MemoryService) => (service as unknown as { appendAudit(d: unknown[]): Promise<void> }).appendAudit.bind(service)

  it('sequence numbers start at 1, continue across appends, and an empty append writes nothing', async () => {
    const { service, memory } = makeService()
    const append = appender(service)
    await append([])
    expect(await memory.get(AUDIT_LOG_KEY)).toBeUndefined()
    await append([draft(1), draft(2)])
    await append([draft(3)])
    const log = (await memory.get(AUDIT_LOG_KEY)) as AuditEntry[]
    expect(log.map((e) => e.seq)).toEqual([1, 2, 3])
    expect(log.every((e) => e.at === T0)).toBe(true)
  })

  it.each([
    [undefined, 1], // no consolidation watermark: every entry is above 0, nothing rotates away
    [5, 6], // entries above the watermark survive
    [10_000, 7], // everything consolidated: only the newest AUDIT_LOG_KEEP stay
  ])('rotation with watermark %s starts the log at seq %i', async (lastSeq, first) => {
    const { service, memory } = makeService()
    if (lastSeq !== undefined) await memory.set(CONSOLIDATION_STATE_KEY, { lastSeq })
    await memory.set(AUDIT_LOG_KEY, Array.from({ length: AUDIT_LOG_KEEP + 5 }, (_, i) => entry(i + 1)))
    await appender(service)([draft(0)])
    const log = (await memory.get(AUDIT_LOG_KEY)) as AuditEntry[]
    expect(log[0].seq).toBe(first)
    expect(log.at(-1)?.seq).toBe(AUDIT_LOG_KEEP + 6)
    expect(log).toHaveLength(AUDIT_LOG_KEEP + 6 - first + 1)
  })
})

describe('undo', () => {
  async function undo(entryOver: Partial<AuditEntry>, stores: Record<string, unknown>) {
    const { service, memory } = makeService()
    for (const [k, v] of Object.entries(stores)) await memory.set(k, v)
    await memory.set(AUDIT_LOG_KEY, [entry(1, entryOver)])
    const result = await service.undoAudit(1, 'sess')
    return { result, memory, service }
  }

  it('undo of an add removes the fact, records the swapped images, and can happen once', async () => {
    const a = mk('a')
    const b = mk('b')
    const { result, memory, service } = await undo({ op: 'add', factId: idOf(b), after: b }, { [DURABLE_FACTS_KEY]: [a, b] })
    expect(result.ok).toBe(true)
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([a])
    const log = (await memory.get(AUDIT_LOG_KEY)) as AuditEntry[]
    expect(log[1]).toMatchObject({ seq: 2, op: 'undo', writer: 'undo', turn: 'sess', undoes: 1, before: b })
    expect(log[1].after).toBeUndefined()
    expect((await service.undoAudit(1)).ok).toBe(false)
    expect((await service.undoAudit(2)).ok).toBe(false)
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([a])
  })

  it('undo of a replace restores the old fact at its exact index and leaves the retired store absent', async () => {
    const old = mk('old')
    const nw = mk('new', { supersedes: 'old' })
    const x = mk('x')
    const y = mk('y')
    const { memory } = await undo({ op: 'replace', before: old, after: nw, index: 1 }, { [DURABLE_FACTS_KEY]: [x, y, nw], [RETIRED_FACTS_KEY]: [{ ...old, retiredAt: T0 }] })
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([x, old, y])
    expect(await memory.get(RETIRED_FACTS_KEY)).toBeUndefined()
  })

  it('undo of a retire keeps other retired entries', async () => {
    const old = mk('old')
    const other = mk('other', { extractedAt: '2025-01-01T00:00:00.000Z' })
    const { memory } = await undo({ op: 'retire', before: old, index: 0 }, { [DURABLE_FACTS_KEY]: [], [RETIRED_FACTS_KEY]: [old, other] })
    expect(await memory.get(RETIRED_FACTS_KEY)).toEqual([other])
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([old])
  })

  it('a restored fact has its retiredAt stripped', async () => {
    const old = mk('old')
    const { memory } = await undo({ op: 'retire', before: { ...old, retiredAt: T0 }, index: 0 }, {})
    expect(await memory.get(DURABLE_FACTS_KEY)).toStrictEqual([old])
  })

  it('undo of a confirm removes the durable fact and returns the pending entry', async () => {
    const pend: PendingFact = { ...mk('m', { source: 'model_inferred' }), category: 'other' }
    const promoted = mk('m', { source: 'externally_verified' })
    const { memory } = await undo({ op: 'confirm', before: pend, after: promoted }, { [DURABLE_FACTS_KEY]: [promoted], [PENDING_CONFIRMATION_KEY]: [] })
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([])
    expect(await memory.get(PENDING_CONFIRMATION_KEY)).toEqual([pend])
  })

  it('undo of a reject pulls the claim out of the rejected store and queues it again', async () => {
    const pend: PendingFact = { ...mk('m', { source: 'model_inferred' }), category: 'other' }
    const rej = (text: string) => ({ text, rejectedAt: T0, rejectionSource: 'user_explicit' })
    const { memory } = await undo({ op: 'reject', before: pend, store: 'pending' }, { [PENDING_CONFIRMATION_KEY]: [], [REJECTED_FACTS_KEY]: [rej('m'), rej('z')] })
    expect(await memory.get(PENDING_CONFIRMATION_KEY)).toEqual([pend])
    expect(await memory.get(REJECTED_FACTS_KEY)).toEqual([rej('z')])
    expect(await memory.get(DURABLE_FACTS_KEY)).toBeUndefined()
  })

  it('undo of a pending add removes the entry', async () => {
    const pend: PendingFact = { ...mk('m', { source: 'model_inferred' }), category: 'other' }
    const { memory } = await undo({ op: 'add', after: pend, store: 'pending' }, { [PENDING_CONFIRMATION_KEY]: [pend] })
    expect(await memory.get(PENDING_CONFIRMATION_KEY)).toEqual([])
  })

  it('an out-of-range index appends the restored fact', async () => {
    const old = mk('old')
    const x = mk('x')
    const { memory } = await undo({ op: 'remove', before: old, index: 99 }, { [DURABLE_FACTS_KEY]: [x] })
    expect(await memory.get(DURABLE_FACTS_KEY)).toEqual([x, old])
  })
})
