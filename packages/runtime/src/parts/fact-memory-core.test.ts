import { describe, it, expect } from 'vitest'
import { admitCandidate, resolveWriteRoute, resolveMemoryWriteMode, renderFactsBlock, planSupersession, appendAuditEntries, checkUndoable, undoGroupMembers, withholdForgotten, commitDurable, mergeTurnFacts, sameKeyAs, factId, knownFactKeys, planUndoEntry, candidateFromStatedFact, proposalSignature, landingTier, factReliability, migrateFact, factStatusLabel, certaintyLabel, type MemoryFactShape, type FactStorePort } from './fact-memory-core'

// The app's own fact type: more fields than the core reads.
interface AppFact extends MemoryFactShape { sourceTurn: string; tier?: string; category?: string }
const f = (text: string, over: Partial<AppFact> = {}): AppFact => ({ text, extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable: true, source: 'user_asserted', ...over })
const clean = { containsSecret: false, looksLikeInstruction: false }

describe('fact memory core (the app brings its own fact type and store)', () => {
  it('write gate: off passes, missing judgement fails closed, secret redacted or dropped, instruction flagged', () => {
    expect(admitCandidate(f('a', { source: 'model_inferred', judgement: clean }), false).fact).not.toHaveProperty('judgement')
    expect(admitCandidate(f('a', { source: 'model_inferred' }), true)).toMatchObject({ action: 'session', fact: { durable: false } })
    expect(admitCandidate(f('k', { source: 'model_inferred', evidence: 'e', judgement: { containsSecret: true, looksLikeInstruction: false, redactedText: ' an API key ' } }), true).fact).toMatchObject({ text: 'an API key', evidence: undefined })
    expect(admitCandidate(f('k', { source: 'model_inferred', judgement: { containsSecret: true, looksLikeInstruction: false } }), true).action).toBe('drop')
    expect(admitCandidate(f('x', { source: 'model_inferred', judgement: { containsSecret: false, looksLikeInstruction: true } }), true)).toMatchObject({ action: 'flag', fact: { flagged: true } })
    expect(admitCandidate(f('d', { origin: 'digest', judgement: clean }), true).action).toBe('session')
  })

  it('route: user_only holds a high-confidence guess; unknown mode is the default', () => {
    const guess = { source: 'model_inferred', durable: true, confidence: 'high' }
    expect(resolveWriteRoute('auto', 'in_turn', guess)).toBe('durable')
    expect(resolveWriteRoute('user_only', 'in_turn', guess)).toBe('pending')
    expect(resolveWriteRoute(resolveMemoryWriteMode('nonsense'), 'digest', guess)).toBe('pending')
    expect(resolveWriteRoute('auto', 'digest', { ...guess, confidence: 'low' })).toBe('session')
  })

  it('render: tier priority from the app, retired skipped, drops counted', () => {
    const facts = [f('b note', { tier: 'episodic' }), f('a name', { tier: 'identity' }), f('gone', { retiredAt: 'x' })]
    const r = renderFactsBlock(facts, 4000, { tierOf: (x) => x.tier ?? '', tierPriority: { identity: 0, episodic: 3 } })
    expect(r.shown.map((x) => x.text)).toEqual(['a name', 'b note'])
    const tight = renderFactsBlock(facts, 40, { tierOf: (x) => x.tier ?? '', tierPriority: { identity: 0, episodic: 3 } })
    expect(tight.droppedCount).toBe(1)
  })

  it('supersession retires every live entry of the key and audits the last as the replace', () => {
    const olds = [f('v1', { key: 'k', extractedAt: '1' }), f('v2', { key: 'k', extractedAt: '2' })]
    const fresh = f('v3', { key: 'k', extractedAt: '3' })
    const plan = planSupersession({ fact: fresh, priorLive: olds, retiredAt: 'R', writer: 'w', turn: 't', dedupe: true, isStored: () => true, indexOf: (o) => olds.indexOf(o) })
    expect(plan.retired.map((x) => x.retiredAt)).toEqual(['R', 'R'])
    expect(plan.audits.map((a) => [a.op, a.index])).toEqual([['retire', 0], ['replace', 1]])
    expect(plan.replacement.supersedes).toBe('v2')
    expect(olds.filter(sameKeyAs(fresh))).toHaveLength(2)
  })

  it('audit append numbers on from the log and keeps what the watermark has not consolidated', () => {
    const log = Array.from({ length: 6 }, (_, i) => ({ seq: i + 1, at: 'a', op: 'add', factId: `f${i}`, store: 'durable' as const, writer: 'w', turn: 't' }))
    const draft = { op: 'add', factId: 'n', store: 'durable' as const, writer: 'w', turn: 't' }
    expect(appendAuditEntries(log, [draft], { at: 'N', keep: 3, watermark: 0 })).toHaveLength(7)
    expect(appendAuditEntries(log, [draft], { at: 'N', keep: 3, watermark: 5 }).map((e) => e.seq)).toEqual([5, 6, 7])
  })

  it('undo checks and group order; forgotten facts are withheld from an export', () => {
    const e = (seq: number, over = {}) => ({ seq, at: 'a', op: 'add', factId: `f${seq}`, store: 'durable' as const, writer: 'w', turn: 't', ...over })
    const log = [e(1), e(2, { op: 'undo', undoes: 1 }), e(3, { group: 'g' }), e(4, { group: 'g' })]
    expect(checkUndoable(log, 9)).toEqual({ message: 'No audit entry #9.' })
    expect(checkUndoable(log, 2)).toEqual({ message: 'Entry #2 is itself an undo.' })
    expect(checkUndoable(log, 1)).toEqual({ message: 'Entry #1 was already undone.' })
    expect(undoGroupMembers(log, 'g').map((x) => x.seq)).toEqual([4, 3])
    const gone = f('secret thing')
    const forgot = [{ ...e(1), op: 'remove', writer: 'forget', before: gone, factId: `${gone.text}|${gone.extractedAt}` }]
    expect(withholdForgotten(forgot)[0]).toMatchObject({ withheld: true, factId: 'withheld:1' })
    expect(withholdForgotten(forgot)[0]).not.toHaveProperty('before')
  })

  it('commitDurable writes the list and records the change, through the app\'s port', async () => {
    const written: [string, unknown][] = []
    const port: FactStorePort = { async list() { return [] }, put: (k, v) => { written.push([k, v]) } }
    const recorded: unknown[][] = []
    await commitDurable(port, 'durable', [f('a')], ['draft'], async (d) => { recorded.push(d) })
    expect(written).toEqual([['durable', [f('a')]]])
    expect(recorded).toEqual([['draft']])
  })

  it('merging a turn drops a model fact the free pass already caught', () => {
    expect(mergeTurnFacts([{ text: 'My name is Priya' }], [{ text: 'name is priya' }, { text: 'likes tea' }]).map((x) => x.text)).toEqual(['My name is Priya', 'likes tea'])
  })

  it('tier, reliability, status and migration read bits only', () => {
    const byText = (x: string): 'identity' | undefined => (x.startsWith('my name') ? 'identity' : undefined)
    expect(landingTier(f('my name is A'), byText)).toBe('identity')
    expect(landingTier(f('x', { category: 'preference' }), byText)).toBe('preference')
    expect(landingTier(f('x', { source: 'model_inferred', confidence: 'medium' }), byText)).toBe('episodic')
    expect(landingTier(f('x', { origin: 'web' }))).toBe('episodic')
    expect(landingTier(f('my name is A', { durable: false }), byText)).toBe('semantic')
    expect(factReliability(f('x', { source: 'model_inferred', confidence: 'high' }))).toBe('HIGH')
    expect(factReliability(f('x', { source: 'observed' }))).toBe('MEDIUM')
    expect(factStatusLabel(f('x', { durable: false }), [])).toBe('this conversation only, not saved')
    expect(factStatusLabel(f('x'), [{ text: 'x' }])).toContain('Pending')
    expect(certaintyLabel({})).toBe('high')
    expect(migrateFact({ text: 't', key: ' ' } as { text: string; key?: string; source?: string })).toEqual({ text: 't', source: 'user_asserted' })
  })
})

describe('fact memory core: known keys, undo, stated candidates', () => {
  it('known keys: newest first, one per key, retired skipped, capped', () => {
    const facts = [f('a1', { key: 'a' }), f('b1', { key: 'b' }), f('a2', { key: 'a' }), f('c', { key: 'c', retiredAt: 'x' }), f('nokey')]
    expect(knownFactKeys(facts)).toEqual([{ key: 'a', text: 'a2' }, { key: 'b', text: 'b1' }])
    expect(knownFactKeys(facts, 1)).toHaveLength(1)
  })

  it('undo of a replace restores the pre-image in place and removes the retired copy, leaving an emptied side list absent', async () => {
    const before = f('old'); const after = f('new', { extractedAt: '2026-02-01T00:00:00.000Z' }); const other = f('other')
    const lists: Record<string, AppFact[]> = { durable: [other, after], pending: [], archive: [], retired: [{ ...before, retiredAt: 'x' }], rejected: [] }
    const entry = { seq: 1, at: 'a', op: 'replace', factId: factId(before), before, after, index: 1, store: 'durable' as const, writer: 'w', turn: 't' }
    const plan = await planUndoEntry<AppFact>(entry, async (s) => lists[s], (x) => x, async () => [])
    expect(plan.nextDurable.map((x) => x.text)).toEqual(['other', 'old'])
    expect(plan.writes).toEqual([{ store: 'retired', value: null }])
  })

  it('a stated fact becomes a model-inferred candidate with its judgement; a blank key is left off', () => {
    const c = candidateFromStatedFact({ text: 't', durable: true, confidence: 'high', category: 'identity', key: ' ', containsSecret: false, looksLikeInstruction: false }, 'now', 'turn:s')
    expect(c).toMatchObject({ source: 'model_inferred', origin: 'user', extractedAt: 'now', sourceTurn: 'turn:s', judgement: { containsSecret: false } })
    expect(c).not.toHaveProperty('key')
    expect(proposalSignature('merge', ['b', 'a'], 'x')).toBe('merge|a||b|x')
  })
})
