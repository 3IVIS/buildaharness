import { describe, it, expect } from 'vitest'
import { migrateFact, tierForFact, factReliability, factStatusLabel, type UserFact } from './fact-extraction.js'

describe('migrateFact', () => {
  const base = { text: 'My name is Ali.', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 'turn:1', durable: true }

  it('defaults a pre-Phase-5 fact (no source field) to user_asserted', () => {
    const legacy = base as unknown as UserFact
    expect(migrateFact(legacy)).toEqual({ ...base, source: 'user_asserted' })
  })

  it('preserves an already-durable pre-Phase-5 fact\'s durable flag — migration only labels, never demotes', () => {
    const legacy = { ...base, durable: true } as unknown as UserFact
    expect(migrateFact(legacy).durable).toBe(true)
  })

  it('leaves a fact that already carries a source field untouched, including model_inferred', () => {
    const modern: UserFact = { ...base, durable: false, source: 'model_inferred' }
    expect(migrateFact(modern)).toEqual(modern)
    expect(migrateFact(modern)).toBe(modern)
  })
})

// Phase 4 of the internal plan: model_inferred
// facts are no longer unconditionally episodic — a durable, high-confidence one now routes exactly
// like a user_asserted fact, while anything short of that stays episodic (excluded from
// contradiction detection) until confirmation.
describe('tierForFact — Phase 4 confidence-aware model_inferred routing', () => {
  const modelInferred = (overrides: Partial<UserFact> = {}): UserFact => ({
    text: 'the user is vegetarian',
    extractedAt: '2026-01-01T00:00:00.000Z',
    sourceTurn: 'turn:1',
    durable: true,
    source: 'model_inferred',
    confidence: 'high',
    ...overrides,
  })

  it('routes a durable, high-confidence model_inferred fact to semantic, same as a user_asserted one', () => {
    expect(tierForFact(modelInferred())).toBe('semantic')
  })

  it('routes a durable, high-confidence model_inferred identity-shaped statement to identity', () => {
    expect(tierForFact(modelInferred({ text: 'my name is Priya', category: 'identity' }))).toBe('identity')
  })

  it('routes a durable, high-confidence model_inferred preference-shaped statement to preference', () => {
    expect(tierForFact(modelInferred({ text: 'I love hiking', category: 'preference' }))).toBe('preference')
  })

  it('keeps a durable, medium-confidence model_inferred fact episodic', () => {
    expect(tierForFact(modelInferred({ confidence: 'medium' }))).toBe('episodic')
  })

  it('keeps a durable, low-confidence model_inferred fact episodic', () => {
    expect(tierForFact(modelInferred({ confidence: 'low' }))).toBe('episodic')
  })

  it('keeps a high-confidence but non-durable model_inferred fact episodic', () => {
    expect(tierForFact(modelInferred({ durable: false }))).toBe('episodic')
  })

  it('keeps a model_inferred fact with no confidence signal at all episodic', () => {
    expect(tierForFact(modelInferred({ confidence: undefined }))).toBe('episodic')
  })

  it('keeps an observed fact episodic regardless of durable/confidence', () => {
    expect(tierForFact({ text: 'build succeeded', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 'turn:1', durable: true, source: 'observed' })).toBe('episodic')
  })
})

describe('factReliability — what confidence the harness world model gives a fact', () => {
  const fact = (overrides: Partial<UserFact> = {}): UserFact => ({
    text: 'we have a three-year agreement with the caterer',
    extractedAt: '2026-01-01T00:00:00.000Z',
    sourceTurn: 'turn:1',
    durable: true,
    source: 'user_asserted',
    ...overrides,
  })

  it('rates user_asserted and externally_verified facts HIGH', () => {
    expect(factReliability(fact())).toBe('HIGH')
    expect(factReliability(fact({ source: 'externally_verified' }))).toBe('HIGH')
  })

  it('rates a model_inferred fact HIGH only when durable and high-confidence', () => {
    expect(factReliability(fact({ source: 'model_inferred', confidence: 'high' }))).toBe('HIGH')
    expect(factReliability(fact({ source: 'model_inferred', confidence: 'medium' }))).toBe('MEDIUM')
    expect(factReliability(fact({ source: 'model_inferred', confidence: 'high', durable: false }))).toBe('MEDIUM')
  })

  it('keeps an observed fact MEDIUM', () => {
    expect(factReliability(fact({ source: 'observed' }))).toBe('MEDIUM')
  })
})

describe('factStatusLabel', () => {
  const fact = { text: 'likes tea', durable: true }
  it('says nothing for a durable fact that is not waiting in Pending', () => {
    expect(factStatusLabel(fact, [])).toBeUndefined()
    expect(factStatusLabel(fact)).toBeUndefined()
  })
  it('says a session-only fact is not saved', () => {
    expect(factStatusLabel({ ...fact, durable: false }, [])).toBe('this conversation only, not saved')
  })
  it('says a fact waiting in Pending is not saved yet, even when it is also session-only', () => {
    expect(factStatusLabel({ ...fact, durable: false }, [{ text: 'likes tea' }])).toBe('not saved yet: waiting in Pending confirmation')
    expect(factStatusLabel(fact, [{ text: 'likes tea' }])).toBe('not saved yet: waiting in Pending confirmation')
  })
  it('matches pending by text only', () => {
    expect(factStatusLabel(fact, [{ text: 'something else' }])).toBeUndefined()
  })
})
