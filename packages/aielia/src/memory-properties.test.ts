// Property tests and break-it checks for the memory core, over a seeded generator (deterministic and reproducible).
// Each break-it check runs a property against a deliberately broken implementation and asserts the property fails.
// Ported from adapter/tests/test_agent_memory_properties.py.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter, InMemoryReminderStore } from '@buildaharness/runtime'
import { InMemoryExperienceStore } from '@buildaharness/harness'
import { MemoryService, admitCandidate, renderFactsBlock, AUDIT_LOG_KEEP, AUDIT_LOG_KEY, CONSOLIDATION_STATE_KEY, DURABLE_FACTS_KEY, type AdmitDecision, type AuditEntry } from './memory-service.js'
import { resolveWriteRoute, MEMORY_WRITE_MODES, type MemoryWriter } from './memory-governance.js'
import { tierForFact, isKnowledgeTier, type UserFact, type CandidateJudgement } from './fact-extraction.js'
import * as G from './_memory-core-generated.js'

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1)
const SOURCES = G.FACT_SOURCES
const ORIGINS = [undefined, 'user', 'agent', 'tool', 'web'] as const
const CONFS = [undefined, 'high', 'medium', 'low'] as const
const CATS = [undefined, 'identity', 'health', 'preference', 'location', 'occupation', 'relationships', 'project', 'other'] as const
const TEXTS = ['a', 'tea', 'likes 😀 tea', 'x'.repeat(30), 'name', '']
const WRITERS: MemoryWriter[] = ['in_turn', 'digest', 'reviewer', 'consolidation']
const HEADER = '\nKnown facts about the user:\n'

function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
  }
}
type Rng = ReturnType<typeof rng>

function randFact(r: Rng): UserFact {
  return {
    text: r.pick(TEXTS) + r.int(0, 5),
    extractedAt: `2026-0${r.int(1, 9)}-0${r.int(1, 9)}T00:00:00.000Z`,
    sourceTurn: 's',
    durable: r.next() < 0.6,
    source: r.pick(SOURCES),
    confidence: r.pick(CONFS),
    category: r.pick(CATS),
    origin: r.pick(ORIGINS),
    lastInjectedAt: r.pick([undefined, '2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z']),
    retiredAt: r.pick([undefined, undefined, undefined, '2026-02-02T00:00:00.000Z']),
  }
}

function randJudgement(r: Rng): CandidateJudgement | undefined {
  if (r.next() < 0.2) return undefined
  const pick = () => r.pick([true, false, undefined])
  return { containsSecret: pick(), redactedText: r.pick([undefined, '', ' ', 'clean']), looksLikeInstruction: pick() }
}

type Admit = (c: UserFact, gateOn: boolean) => AdmitDecision

function nonUserNeverKnowledgeOrDurable(admit: Admit, tier: (f: UserFact) => string = tierForFact): void {
  for (const seed of SEEDS) {
    const r = rng(seed)
    const f: UserFact = { ...randFact(r), origin: r.pick(['agent', 'tool', 'web'] as const), judgement: randJudgement(r), durable: true }
    const d = admit(f, true)
    const got = tier(d.fact)
    if (got !== 'episodic' || isKnowledgeTier(got as never)) throw new Error(`non-user origin reached ${got}: seed ${seed}`)
    if (d.action === 'admit') throw new Error(`non-user origin admitted: seed ${seed}`)
    // A flagged non-user candidate keeps its durable bit; it is episodic and goes to the pending queue.
    if (d.action === 'session' && d.fact.durable !== false) throw new Error(`session fact left durable: seed ${seed}`)
  }
}

describe('a non-user origin is never Knowledge and never promoted', () => {
  it('holds for the gate', () => {
    expect(() => nonUserNeverKnowledgeOrDurable(admitCandidate)).not.toThrow()
  })
  it('break-it: a gate that admits everything is detected', () => {
    expect(() => nonUserNeverKnowledgeOrDurable((c) => ({ action: 'admit', fact: { ...c, judgement: undefined } }))).toThrow()
  })
  it('break-it: a tier rule that ignores origin is detected', () => {
    expect(() => nonUserNeverKnowledgeOrDurable(admitCandidate, (f) => tierForFact({ ...f, origin: undefined }))).toThrow()
  })
})

describe('write gate properties', () => {
  it('never returns a judgement and always returns a contract action', () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const f = { ...randFact(r), judgement: randJudgement(r) }
      for (const on of [true, false]) {
        const d = admitCandidate(f, on)
        expect(d.fact.judgement).toBeUndefined()
        expect(G.ADMIT_ACTIONS as readonly string[]).toContain(d.action)
      }
    }
  })

  it('off is identity minus the judgement, except that an instruction-shaped claim is held back', () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const f = { ...randFact(r), judgement: randJudgement(r) }
      const { judgement: _j, ...bare } = f
      expect(admitCandidate(f, false)).toStrictEqual(
        f.judgement?.looksLikeInstruction === true ? { action: 'flag', fact: { ...bare, flagged: true } } : { action: 'admit', fact: bare },
      )
    }
  })

  it('a model_inferred fact without a complete judgement is never admitted', () => {
    let incomplete = 0
    for (const seed of SEEDS) {
      const r = rng(seed)
      const judgement = randJudgement(r)
      const f: UserFact = { ...randFact(r), source: 'model_inferred', origin: 'user', durable: true, judgement }
      if (typeof judgement?.containsSecret === 'boolean' && typeof judgement.looksLikeInstruction === 'boolean') continue
      incomplete++
      const d = admitCandidate(f, true)
      expect(d.action).toBe('session')
      expect(d.fact.durable).toBe(false)
    }
    expect(incomplete).toBeGreaterThan(20)
  })

  it('an admitted fact never contains the text judged secret', () => {
    const secret = 'sk-SECRET'
    for (const seed of SEEDS) {
      const r = rng(seed)
      const judgement = { containsSecret: true, redactedText: r.pick(['clean', '', undefined]), looksLikeInstruction: r.next() < 0.5 }
      const f: UserFact = { ...randFact(r), text: `key ${secret}`, evidence: secret, source: 'model_inferred', origin: 'user', judgement }
      const d = admitCandidate(f, true)
      if (d.action !== 'drop') {
        expect(d.fact.text).not.toContain(secret)
        expect(d.fact.evidence).toBeUndefined()
      }
    }
  })

  it('break-it: a gate that skips redaction leaks where the real one does not', () => {
    const f: UserFact = { text: 'key sk-SECRET', extractedAt: 't', sourceTurn: 's', durable: true, source: 'model_inferred', origin: 'user', judgement: { containsSecret: true, redactedText: 'clean', looksLikeInstruction: false } }
    const noRedact: Admit = (c) => ({ action: 'admit', fact: { ...c, judgement: undefined } })
    expect(admitCandidate(f, true).fact.text).not.toContain('sk-SECRET')
    expect(noRedact(f, true).fact.text).toContain('sk-SECRET')
  })
})

describe('tier properties', () => {
  it('is total, deterministic and never procedural or commitment', () => {
    for (const seed of SEEDS) {
      const f = randFact(rng(seed))
      const t = tierForFact(f)
      expect(['episodic', 'semantic', 'identity', 'preference']).toContain(t)
      expect(tierForFact(f)).toBe(t)
    }
  })

  // A durable fact with NO category is left out: TS keeps a wording fallback for the lexical pass there
  // (covered in memory-tiers.test.ts, tracked in known-discrepancies-memory.json #27).
  const structural = (f: UserFact) => f.category !== undefined || !f.durable

  it('matches an independent oracle over every combination', () => {
    const oracle = (f: UserFact): string => {
      if (f.origin !== undefined && f.origin !== 'user') return 'episodic'
      if (f.source === 'observed') return 'episodic'
      if (f.source === 'model_inferred' && !(f.durable && f.confidence === 'high')) return 'episodic'
      if (f.durable && f.category === 'identity') return 'identity'
      if (f.durable && f.category === 'preference') return 'preference'
      return 'semantic'
    }
    let n = 0
    for (const origin of ORIGINS) for (const source of SOURCES) for (const durable of [true, false]) for (const confidence of CONFS) for (const category of CATS) {
      const f: UserFact = { text: 'My name is Bob', extractedAt: 'x', sourceTurn: 's', durable, source, confidence, category, origin }
      if (!structural(f)) continue
      expect(tierForFact(f), JSON.stringify(f)).toBe(oracle(f))
      n++
    }
    expect(n).toBeGreaterThan(1000)
  })

  it('depends only on the bits, never on the text', () => {
    for (const seed of SEEDS) {
      const f = randFact(rng(seed))
      if (!structural(f)) continue
      for (const text of ['My name is Bob', 'I love jazz', '', 'zzz']) expect(tierForFact({ ...f, text })).toBe(tierForFact(f))
    }
  })
})

describe('routing properties', () => {
  const each = (fn: (f: Pick<UserFact, 'source' | 'durable' | 'confidence'>) => void) => {
    for (const source of SOURCES) for (const durable of [true, false]) for (const confidence of CONFS) fn({ source, durable, confidence })
  }
  it('user_only never routes a model candidate to durable', () => {
    each((f) => { if (f.source === 'model_inferred') for (const w of WRITERS) expect(resolveWriteRoute('user_only', w, f)).not.toBe('durable') })
  })
  it('a cross-turn writer reaches durable only in auto, with a durable non-low fact', () => {
    each((f) => {
      for (const mode of MEMORY_WRITE_MODES) for (const w of WRITERS.slice(1)) {
        if (resolveWriteRoute(mode, w, f) !== 'durable') continue
        expect(mode).toBe('auto')
        expect(f.durable).toBe(true)
        expect(f.confidence).not.toBe('low')
      }
    })
  })
  it('a low-confidence model candidate never leaves the session', () => {
    for (const mode of MEMORY_WRITE_MODES) for (const w of WRITERS) expect(resolveWriteRoute(mode, w, { source: 'model_inferred', durable: true, confidence: 'low' })).toBe('session')
  })
  it('break-it: the contract table has non-durable rows, so an always-durable route would fail it', () => {
    expect(G.WRITE_ROUTE_TABLE.filter((row) => row.route !== 'durable').length).toBeGreaterThan(0)
  })
})

describe('render properties', () => {
  const randFacts = (r: Rng, n: number) => Array.from({ length: n }, () => randFact(r))
  const line = (f: UserFact) => `- ${f.text}${f.source === 'model_inferred' && (f.confidence === 'medium' || f.confidence === 'low') ? ' (unconfirmed)' : ''}`

  it('never exceeds the budget and accounts for every live fact', () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const facts = randFacts(r, r.int(0, 25))
      const budget = r.int(0, 600)
      const out = renderFactsBlock(facts, budget)
      expect(out.shown.length + out.droppedCount).toBe(facts.filter((f) => !f.retiredAt).length)
      expect(out.shown.every((f) => !f.retiredAt)).toBe(true)
      if (out.block) expect(out.block.length).toBeLessThanOrEqual(budget)
      else expect(out.shown).toEqual([])
    }
  })

  it('is deterministic, and a larger budget never shows fewer facts', () => {
    for (const seed of SEEDS) {
      const facts = randFacts(rng(seed), 15)
      expect(renderFactsBlock(facts, 500)).toEqual(renderFactsBlock([...facts], 500))
      const big = renderFactsBlock(facts, 10_000)
      expect(big.shown.length).toBeGreaterThanOrEqual(renderFactsBlock(facts, 150).shown.length)
      expect(big.droppedCount).toBe(0)
    }
  })

  it('is maximal: no dropped fact would still fit', () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const facts = randFacts(r, 15)
      const budget = r.int(40, 300)
      const out = renderFactsBlock(facts, budget)
      const used = out.block ? out.block.length : HEADER.length
      const shown = new Set(out.shown)
      for (const f of facts) {
        if (f.retiredAt || shown.has(f)) continue
        expect(used + line(f).length + (out.shown.length > 0 ? 1 : 0), `seed ${seed}`).toBeGreaterThan(budget)
      }
    }
  })

  it('break-it: the budget is what drops facts', () => {
    const facts: UserFact[] = Array.from({ length: 8 }, (_, i) => ({ text: 'y'.repeat(50), extractedAt: `2026-01-0${i + 1}T00:00:00.000Z`, sourceTurn: 's', durable: true, source: 'user_asserted' }))
    expect(renderFactsBlock(facts, 120).droppedCount).toBeGreaterThan(0)
    expect(renderFactsBlock(facts, 1e9).droppedCount).toBe(0)
  })
})

describe('audit and undo properties', () => {
  beforeEach(() => { process.env.AUDIT_MEMORY_AUDIT_LOG = '1' })
  afterEach(() => { delete process.env.AUDIT_MEMORY_AUDIT_LOG; delete process.env.AUDIT_MEMORY_WRITE_GATE })

  const llm = { async *callChat() { yield '' }, async callChatSync() { return '' }, async callChatStructured() { return { content: '{}' } } }
  function make() {
    const memory = new InMemoryAdapter()
    const service = new MemoryService(memory, new InMemoryReminderStore(new InMemoryAdapter()), new InMemoryExperienceStore(), llm as never, () => undefined)
    const append = (service as unknown as { appendAudit(d: unknown[]): Promise<void> }).appendAudit.bind(service)
    return { memory, service, append }
  }
  const entry = (seq: number, over: Partial<AuditEntry> = {}): AuditEntry => ({ seq, at: 't', op: 'add', factId: `f${seq}`, store: 'durable', writer: 'w', turn: 't', ...over })
  const draft = { op: 'add', factId: 'f', store: 'durable', writer: 'w', turn: 't' }
  const named = (r: Rng, text: string): UserFact => ({ ...randFact(r), text, retiredAt: undefined })

  it('rotation keeps the newest AUDIT_LOG_KEEP and everything above the watermark, with increasing seq', async () => {
    let rotated = 0
    for (const seed of SEEDS.slice(0, 40)) {
      const r = rng(seed)
      const { memory, append } = make()
      const n = r.int(AUDIT_LOG_KEEP - 5, AUDIT_LOG_KEEP + 40)
      const watermark = r.int(0, 60)
      await memory.set(CONSOLIDATION_STATE_KEY, { lastSeq: watermark })
      await memory.set(AUDIT_LOG_KEY, Array.from({ length: n }, (_, i) => entry(i + 1)))
      const added = r.int(1, 4)
      await append(Array.from({ length: added }, () => draft))
      const seqs = ((await memory.get(AUDIT_LOG_KEY)) as AuditEntry[]).map((e) => e.seq)
      const total = n + added
      const first = Math.max(1, Math.min(total - AUDIT_LOG_KEEP + 1, watermark + 1))
      expect(seqs, `seed ${seed}`).toEqual(Array.from({ length: total - first + 1 }, (_, i) => first + i))
      if (first > 1) rotated++
    }
    expect(rotated).toBeGreaterThan(5)
  })

  it('undo of an add restores the list exactly', async () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const base = Array.from({ length: r.int(0, 8) }, (_, i) => named(r, `base${i}`))
      const added = named(r, 'NEW')
      const { memory, service } = make()
      await memory.set(DURABLE_FACTS_KEY, [...base, added])
      await memory.set(AUDIT_LOG_KEY, [entry(1, { after: added })])
      expect((await service.undoAudit(1)).ok).toBe(true)
      expect(await memory.get(DURABLE_FACTS_KEY)).toEqual(base)
    }
  })

  it('undo of a remove restores the exact order at any position', async () => {
    for (const seed of SEEDS) {
      const r = rng(seed)
      const all = Array.from({ length: r.int(1, 8) }, (_, i) => named(r, `f${i}`))
      const index = r.int(0, all.length - 1)
      const { memory, service } = make()
      await memory.set(DURABLE_FACTS_KEY, all.filter((_, i) => i !== index))
      await memory.set(AUDIT_LOG_KEY, [entry(1, { op: 'remove', before: all[index], index })])
      await service.undoAudit(1)
      expect(await memory.get(DURABLE_FACTS_KEY), `seed ${seed}`).toEqual(all)
    }
  })

  it('break-it: with the audit write skipped there is nothing to undo', async () => {
    process.env.AUDIT_MEMORY_AUDIT_LOG = '0'
    const skipped = make()
    await skipped.append([draft])
    expect((await skipped.service.undoAudit(1)).ok).toBe(false)
    process.env.AUDIT_MEMORY_AUDIT_LOG = '1'
    const kept = make()
    await kept.append([draft])
    expect((await kept.service.undoAudit(1)).ok).toBe(true)
  })

  it('audit entries hold only post-gate text', async () => {
    process.env.AUDIT_MEMORY_WRITE_GATE = '1'
    const { memory, service } = make()
    await service.submitCandidate('digest', { text: 'key sk-SECRET', extractedAt: 't', sourceTurn: 's', durable: true, source: 'model_inferred', confidence: 'high', evidence: 'sk-SECRET', judgement: { containsSecret: true, redactedText: 'has a key', looksLikeInstruction: false } }, 's')
    const log = JSON.stringify(await memory.get(AUDIT_LOG_KEY))
    expect(log).toContain('has a key')
    expect(log).not.toContain('sk-SECRET')
  })
})
