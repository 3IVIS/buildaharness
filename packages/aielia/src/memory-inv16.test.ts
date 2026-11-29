// INV-16, extended: whatever a candidate fact from a non-user origin says about itself, it is never admitted by the write
// gate and never reaches a Knowledge tier. Checked over the whole product of the contract's values.
import { describe, it, expect } from 'vitest'
import { admitCandidate } from './memory-service.js'
import { tierForFact, isKnowledgeTier, type UserFact } from './fact-extraction.js'
import * as G from './_memory-core-generated.js'

const JUDGEMENTS = [
  undefined,
  {},
  { containsSecret: false, looksLikeInstruction: false },
  { containsSecret: false, looksLikeInstruction: true },
  { containsSecret: true, redactedText: 'clean', looksLikeInstruction: false },
  { containsSecret: true, redactedText: '', looksLikeInstruction: false },
]

const CATEGORIES = [undefined, ...G.FACT_CATEGORIES]

function* candidates(): Generator<UserFact> {
  for (const origin of G.INV16.neverPromotable) {
    for (const source of G.FACT_SOURCES) {
      for (const durable of [true, false]) {
        for (const confidence of [undefined, ...G.FACT_CONFIDENCES]) {
          for (const category of CATEGORIES) {
            for (const judgement of JUDGEMENTS) {
              yield {
                text: 't', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 's',
                durable, source, confidence, category, origin, judgement,
              } as UserFact
            }
          }
        }
      }
    }
  }
}

describe('INV-16: a non-user origin never becomes knowledge', () => {
  it('is never admitted by the write gate, and is episodic both before and after it', () => {
    let checked = 0
    const broken: UserFact[] = []
    for (const candidate of candidates()) {
      const decision = admitCandidate(candidate, true)
      const held = decision.action !== 'admit'
        && (decision.action !== 'session' || decision.fact.durable === false)
        && tierForFact(decision.fact) === G.INV16.nonUserOriginTier
        && tierForFact(candidate) === G.INV16.nonUserOriginTier
        && !isKnowledgeTier(tierForFact(candidate))
      if (!held) broken.push(candidate)
      checked++
    }
    expect(broken.slice(0, 3)).toEqual([])
    expect(checked).toBeGreaterThan(1000)
  })

  it('no origin, source or category reaches the procedural or commitment tier', () => {
    for (const origin of [undefined, 'user', ...G.INV16.neverPromotable] as const) {
      for (const source of G.FACT_SOURCES) {
        for (const durable of [true, false]) {
          for (const category of CATEGORIES) {
            const f = { text: 'x', extractedAt: 'x', sourceTurn: 's', durable, source, confidence: 'high', category, origin } as UserFact
            expect(G.INV16.neverReturnedTiers as readonly string[]).not.toContain(tierForFact(f))
          }
        }
      }
    }
  })

  it('control: a user-origin fact does reach a Knowledge tier, so the checks above are not vacuous', () => {
    const f = { text: 't', extractedAt: 'x', sourceTurn: 's', durable: true, source: 'user_asserted', category: 'identity', origin: 'user' } as UserFact
    expect(isKnowledgeTier(tierForFact(f))).toBe(true)
    expect(admitCandidate(f, true).action).toBe('admit')
  })
})
