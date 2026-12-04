import { describe, expect, it, vi } from 'vitest'
import type { ToolExecutorContext } from '@buildaharness/harness'
import { injectFailureIntoProposer } from './injected-failure'

const WORDS = { failureClass: 'cls', error: 'err', seededDescription: 'desc' }
const ctx = (): ToolExecutorContext => ({
  worldModel: { observations: [] },
  evidenceStore: {},
  failureDiagnostics: { failure_history: [], matched_pattern: null },
}) as unknown as ToolExecutorContext

describe('injected failure', () => {
  it('seeds the failure, then lets the real proposer run a bounded number of times and replays', async () => {
    let n = 0
    const real = vi.fn(async () => ({ __harnessExecutionStatus: 'complete', output: `a${++n}` }))
    const fired = vi.fn()
    const w = injectFailureIntoProposer(real, { failIterations: 1, seedFailures: 3, maxRealCalls: 1, onInjected: fired }, WORDS)
    const c = ctx()
    expect(await w(c)).toEqual({ __harnessExecutionStatus: 'failed', error: 'err' })
    expect(c.failureDiagnostics!.failure_history).toHaveLength(3)
    expect(c.failureDiagnostics!.matched_pattern).toMatchObject({ failure_class: 'cls', confidence: 1 })
    expect(c.worldModel.observations[0].content).toBe('SYSTEM_ERROR: err')
    expect(await w(c)).toEqual({ __harnessExecutionStatus: 'complete', output: 'a1' })
    expect(await w(c)).toEqual({ __harnessExecutionStatus: 'complete', output: 'a1' })
    expect(real).toHaveBeenCalledTimes(1)
    expect(fired).toHaveBeenCalledTimes(1)
  })
  it('uses the symptom for the error and the seeded description', async () => {
    const w = injectFailureIntoProposer(async () => 'x', { failIterations: 1, seedFailures: 1, symptom: 'rate limit' }, WORDS)
    const c = ctx()
    expect(await w(c)).toEqual({ __harnessExecutionStatus: 'failed', error: 'rate limit' })
    expect(c.failureDiagnostics!.failure_history[0].description).toBe('rate limit')
  })
})
