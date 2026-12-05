// Ported from adapter/tests/test_harness_checkpoint.py: where checkpoints are taken, their wire shape, and resuming from
// each kind of suspend point without redoing work.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions, type HarnessRunResult } from './harness-runtime.js'
import { CHECKPOINT_SCHEMA_VERSION, type HarnessCheckpoint } from './harness-checkpoint.js'
import { HarnessRunState } from './harness-run-state.js'

async function collect(): Promise<{ seen: HarnessCheckpoint[]; result: HarnessRunResult }> {
  const seen: HarnessCheckpoint[] = []
  const outcome = await new HarnessRuntime().run('do it', ['one', 'two'], {
    skipReviewerPass: true,
    onCheckpoint: (c) => { seen.push(JSON.parse(JSON.stringify(c)) as HarnessCheckpoint) },
  })
  if (outcome.status !== 'complete') throw new Error('expected complete')
  return { seen, result: outcome.result }
}

describe('checkpoints', () => {
  it('are taken at the proposal suspend point, after iterations, and once at the end', async () => {
    const { seen, result } = await collect()
    const kinds = seen.map((c) => c.progress.pendingProposal?.kind ?? null)
    expect(kinds[0]).toBe('proposal')
    expect(kinds).toContain(null)
    expect(seen.at(-1)!.progress.stepsUsed).toBe(result.stepsUsed)
    expect(seen.at(-1)!.progress.pendingProposal ?? null).toBeNull()
  })

  it('carry the schema version, run config, progress and every state structure', async () => {
    const { seen } = await collect()
    const cp = seen.at(-1)!
    expect(CHECKPOINT_SCHEMA_VERSION).toBe(2)
    expect(cp.runId).toBeTruthy()
    expect(Object.keys(cp.runConfig).sort()).toEqual(
      ['depGraphBudget', 'maxSteps', 'objective', 'processConceptId', 'successCriteria'],
    )
    expect(Object.keys(cp.progress)).toEqual(expect.arrayContaining([
      'stepsUsed', 'nodeExecutionOrder', 'finalResult', 'consecutiveReviewFailures', 'propagationQueue', 'supervisorAskUserCount',
    ]))
    expect(Object.keys(cp.runState).sort()).toEqual([
      'beliefDepGraph', 'callerState', 'controlState', 'diagnostics', 'evidenceStore', 'experienceStore', 'failureDiagnostics',
      'hypothesisSet', 'memoryState', 'outputContract', 'strategyState', 'taskGraph', 'worldModel',
    ])
    // Every structure survives a hydrate/serialise round trip unchanged.
    expect(JSON.parse(JSON.stringify(HarnessRunState.fromJSON(cp.runState).toJSON()))).toEqual(cp.runState)
  })

  it.each(['proposal', 'iteration'] as const)('pausing at a %s checkpoint then resuming matches an uninterrupted run', async (pauseAt) => {
    const options: HarnessRunOptions = { skipReviewerPass: true }
    const baseline = await new HarnessRuntime().run('do it', ['one'], options)
    const paused = await new HarnessRuntime().run('do it', ['one'], {
      ...options,
      shouldPause: (c) => (pauseAt === 'proposal'
        ? c.progress.pendingProposal?.kind === 'proposal'
        : !c.progress.pendingProposal && c.progress.stepsUsed === 1),
    })
    if (paused.status !== 'paused' || baseline.status !== 'complete') throw new Error('unexpected status')
    const resumed = await new HarnessRuntime().resume(JSON.parse(JSON.stringify(paused.checkpoint)), options)
    if (resumed.status !== 'complete') throw new Error('expected complete')
    expect(resumed.result.finalResult).toEqual(baseline.result.finalResult)
    expect(resumed.result.initResult.taskGraph.tasks[0].status).toBe('COMPLETE')
    if (pauseAt === 'proposal') {
      expect(resumed.result.nodeExecutionOrder).toContain('action_gate_replay')
      expect(resumed.result.nodeExecutionOrder.filter((n) => n === 'select_task')).toHaveLength(1)
    }
  })

  it('resuming a paused continuation does not repeat the steps already executed', async () => {
    let calls = 0
    const toolExecutors = { default: () => (++calls < 3 ? { __harnessExecutionStatus: 'continue' } : { completed: true }) }
    const paused = await new HarnessRuntime().run('do it', ['one'], {
      skipReviewerPass: true,
      toolExecutors,
      shouldPause: (c) => c.progress.pendingProposal?.kind === 'continuation',
    })
    if (paused.status !== 'paused') throw new Error('expected paused')
    expect(calls).toBe(1)
    const done = await new HarnessRuntime().resume(JSON.parse(JSON.stringify(paused.checkpoint)), { skipReviewerPass: true, toolExecutors })
    if (done.status !== 'complete') throw new Error('expected complete')
    expect(calls).toBe(3)
    expect(done.result.nodeExecutionOrder).toContain('action_gate_replay_continuation')
    expect(done.result.initResult.taskGraph.tasks[0].status).toBe('COMPLETE')
  })
})
