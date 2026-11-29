// Ported from adapter/tests/test_harness_lexical_default_off.py and test_lexical_consolidation_drift.py: for the checks
// lexical-off.test.ts only asserts as silent, the same input is run with that one check on, so the silence is shown to
// come from the switch and not from an input the check would never have caught.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HarnessLexicalCheck } from './lexical-off.js'
import { WorldModel } from '../state/world-model.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { CallerState, updateSuccessCriteria } from '../state/caller-state.js'
import { OutputContract } from '../state/output-contract.js'
import { detectContradictions } from '../nodes/detect-contradictions.js'
import { reviewProposedChange } from '../nodes/review-proposed-change.js'
import { outputValidation } from '../nodes/output-validation.js'
import { makePreferenceExtractor } from '../primitives/preference-extractor.js'

const VARS = ['HARNESS_LEXICAL_MODE', 'HARNESS_LEXICAL_ON', 'HARNESS_LEXICAL_OFF'] as const
let saved: Record<string, string | undefined> = {}
beforeEach(() => {
  saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]))
  for (const v of VARS) delete process.env[v]
})
afterEach(() => {
  for (const v of VARS) {
    if (saved[v] === undefined) delete process.env[v]
    else process.env[v] = saved[v]
  }
})

/** [result by default, result with only `check` switched on] */
function both<T>(check: HarnessLexicalCheck, run: () => T): [T, T] {
  const off = run()
  process.env.HARNESS_LEXICAL_ON = check
  const on = run()
  delete process.env.HARNESS_LEXICAL_ON
  return [off, on]
}

const belief = (id: string, statement: string) => ({ id, statement, confidence: 0.9, derived_from: ['o1'], recorded_at: '' })

describe('one lexical check at a time', () => {
  it('review-phrases: a "syntax error" description fails code quality only when on', () => {
    const linter = new EvidenceStore({ tool_availability_manifest: { linter: { available: true, fallback_tool: null } } })
    const [off, on] = both('review-phrases', () =>
      reviewProposedChange({ description: 'this change has a syntax error' }, null, null, null, null, linter, new Map()).passed)
    expect([off, on]).toEqual([true, false])
  })

  it('constraint-negation: the word match rejects the reply only when on', () => {
    const [off, on] = both('constraint-negation', () => {
      try {
        outputValidation('I will not use tabs.', new OutputContract(), new CallerState({ current_constraints: ['Do not use tabs'] }))
        return 'passed'
      } catch {
        return 'rejected'
      }
    })
    expect([off, on]).toEqual(['passed', 'rejected'])
  })

  it('criterion-scope: an unrelated belief is flagged stale only when on', () => {
    const [off, on] = both('criterion-scope', () => {
      const wm = new WorldModel()
      wm.beliefs.push(belief('b1', 'the sky is blue'))
      updateSuccessCriteria(new CallerState({ success_criteria: ['budget approved'] }), wm)
      return { ...wm.stale_flags }
    })
    expect(off).toEqual({})
    expect(on).toEqual({ b1: true })
  })

  it('preference-patterns: a matching phrase updates the preference only when on', () => {
    const extract = makePreferenceExtractor([{ patterns: ['faster'], field: 'response_pace', value: 'fast' }])
    const [off, on] = both('preference-patterns', () => extract({ feedback_text: 'please go faster' })['preference_updates'])
    expect(off).toEqual({})
    expect(on).toEqual({ response_pace: 'fast' })
  })

  it('granularity-markers: an English statement-level belief under a module-level task is flagged LOW only when on', () => {
    const [off, on] = both('granularity-markers', () => {
      const wm = new WorldModel()
      wm.beliefs.push(belief('b1', 'the return statement has an off-by-one expression error'))
      detectContradictions(wm, new EvidenceStore(), new HypothesisSet(), { abstraction_level: 'module' })
      return wm.contradictions.map((c) => [c.type, c.severity])
    })
    expect(off).toEqual([])
    expect(on).toEqual([['abstraction', 'LOW']])
  })
})
