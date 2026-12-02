import { describe, it, expect } from 'vitest'
import { addTurnToSpend, checkSpendCap, EMPTY_SPEND_STATE } from './spend'
import { costOfUsage, estimateCostUsd, upperBoundCostUsd } from './pricing'

const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 }

// A model with no known price must still count towards a cap: it is counted at the highest known price, so a cap can only trip early, never late.
describe('a model with no known price', () => {
  it('has an upper bound at least as high as every known price', () => {
    const top = upperBoundCostUsd(usage)
    for (const m of ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5', 'gpt-4o', 'gpt-4.1', 'deepseek-flash']) expect(top).toBeGreaterThanOrEqual(estimateCostUsd(m, usage)!)
  })
  it('is counted at the upper bound by a meter call', () => {
    expect(costOfUsage(usage, { model: 'mystery-1' })).toBe(upperBoundCostUsd(usage))
    expect(costOfUsage(usage, { model: 'claude-haiku-5' })).toBe(estimateCostUsd('claude-haiku-5', usage))
  })
  it('trips the session ceiling', () => {
    const state = addTurnToSpend(EMPTY_SPEND_STATE, usage, { model: 'mystery-1' })
    expect(state.cumulativeCostUsd).toBe(upperBoundCostUsd(usage))
    expect(checkSpendCap(state, { sessionCostLimitUsd: 1 }).allowed).toBe(false)
  })
  it('does not count a backend that reports a cost, the claude CLI, or a turn with no usage', () => {
    expect(addTurnToSpend(EMPTY_SPEND_STATE, { ...usage, costUsd: 0.25 }, { model: 'mystery-1' }).cumulativeCostUsd).toBe(0.25)
    expect(addTurnToSpend(EMPTY_SPEND_STATE, usage, { backend: 'claude-cli', model: 'mystery-1' }).cumulativeCostUsd).toBe(0)
    expect(addTurnToSpend(EMPTY_SPEND_STATE, undefined, { model: 'mystery-1' }).cumulativeCostUsd).toBe(0)
  })
})
