import { describe, expect, it } from 'vitest'
import type { HarnessRunOptions } from '@buildaharness/harness'
import { harnessOptionsBuilder } from './harness-options'
import { semanticCheckEntries } from './harness-checks'

const o = harnessOptionsBuilder<HarnessRunOptions>()

describe('semanticCheckEntries', () => {
  it('leaves a gated-off check present with undefined and never reads it', () => {
    const checks = { get contradiction(): never { throw new Error('read') } } as never
    const sem = semanticCheckEntries(o, checks, { contradiction: false })
    const out = o.assemble([sem.contradictionChecker, sem.semanticChangeReviewer])
    expect(Object.keys(out)).toEqual(['contradictionChecker', 'semanticChangeReviewer'])
    expect(out.contradictionChecker).toBeUndefined()
  })
  it('wires a check while its gate holds, in the order the app places the entries', () => {
    const changeReview = async () => ({ conflict: false }) as never
    const sem = semanticCheckEntries(o, { changeReview }, { changeReview: 1, taskCompletion: 0 })
    const out = o.assemble([sem.semanticTaskCompletion, sem.semanticChangeReviewer])
    expect(Object.keys(out)).toEqual(['semanticTaskCompletion', 'semanticChangeReviewer'])
    expect(out.semanticChangeReviewer).toBe(changeReview)
    expect(out.semanticTaskCompletion).toBeUndefined()
  })
  it('a group adds its keys only while on', () => {
    const used = () => 3
    const on = semanticCheckEntries(o, {}, { callerConstraints: true, tokenBudget: true }, { callerConstraints: ['no tabs'], tokenBudget: { total: 9, used } })
    const out = o.assemble([on.callerConstraints, on.tokenBudget, on.reviewerRevision, on.hypotheses])
    expect(out.callerConstraints).toEqual(['no tabs'])
    expect(out.tokenBudget).toEqual({ total: 9, used })
    expect('reviewerRevision' in out).toBe(false)
    expect('semanticHypotheses' in out).toBe(false)
  })
})
