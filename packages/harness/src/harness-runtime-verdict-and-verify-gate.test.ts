// Ported from adapter/tests/test_harness_verification.py (the post-execution gate follows the real verification result)
// and test_harness_i.py (the pending reviewer verdict is derived from the findings and consumed once, INV-18).
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import type { HarnessCheckpoint } from './harness-checkpoint.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import type { VerificationResult } from './nodes/verify.js'
import { reviewerPass } from './nodes/reviewer-pass.js'
import type { Task } from './state/task-graph.js'
import { initializeHarness } from './nodes/initialize.js'
import type { WorldModel } from './state/world-model.js'

const task = (id: string, dependsOn: string[] = []): Task => ({
  id, description: `Task ${id}`, status: 'PENDING', risk_level: 'LOW', depends_on: dependsOn,
  parallel_write_domains: [], abstraction_level: 1, assigned_strategy: null,
})

describe('the post-execution gate follows verification', () => {
  async function runWithContradiction(options: HarnessRunOptions) {
    const verdicts: VerificationResult[] = []
    let calls = 0
    const outcome = await new HarnessRuntime().run('objective', ['done'], {
      initialTasks: [task('t1')],
      max_steps: 6,
      toolConfigs: { consistency_checker: { available: true } },
      toolExecutors: {
        default: (ctx: ToolExecutorContext) => {
          if (++calls === 1) {
            ctx.worldModel.contradictions.push({ id: 'c1', type: 'pairwise', severity: 'HIGH', scope: 'local', description: 'x', involved_belief_ids: [] })
          }
          return 'output'
        },
      },
      onVerification: (v) => verdicts.push(v),
      ...options,
    }).catch(() => null)
    const status = outcome?.status === 'complete' ? outcome.result.initResult.taskGraph.tasks[0].status : null
    return { verdicts, status, outcome }
  }

  it('a real verification failure keeps the executed task from completing', async () => {
    const { verdicts, status } = await runWithContradiction({})
    expect(verdicts[0].has_critical_failure).toBe(true)
    expect(verdicts[0].layer_results.find((l) => l.layer === 'consistency')?.status).toBe('FAIL')
    expect(status).not.toBe('COMPLETE')
  })

  it('negative control — verification skipped: the same execution completes the task', async () => {
    const { status } = await runWithContradiction({ skipVerification: true })
    expect(status).toBe('COMPLETE')
  })
})

describe('pending reviewer verdict', () => {
  async function review(criteria: string[], seed?: (wm: WorldModel) => void) {
    const s = initializeHarness('obj')
    seed?.(s.worldModel)
    const result = await reviewerPass(
      s.worldModel, criteria, s.failureDiagnostics, s.beliefDepGraph, s.depGraphBudget, s.hypothesisSet, s.taskGraph,
      s.diagnostics, s.evidenceStore, { reopenedTaskIds: [] },
    )
    return result.pending_verdict
  }

  it('is null with no findings, MEDIUM for a coverage gap, and the highest severity otherwise', async () => {
    expect(await review([])).toBeNull()
    expect(await review(['x'])).toMatchObject({ severity: 'MEDIUM', lens: 'implementer' })
    const high = await review(['x'], (wm) => {
      wm.contradictions.push({ id: 'c1', type: 'pairwise', severity: 'HIGH', scope: 'local', description: 'boom', involved_belief_ids: [] })
    })
    expect(high).toEqual({ severity: 'HIGH', lens: 'reviewer', summary: 'Unresolved HIGH contradiction: boom' })
  })

  it('a verdict carried in a checkpoint shapes the next control state only', async () => {
    const paused = await new HarnessRuntime().run('objective', ['done'], {
      initialTasks: [task('t1'), task('t2', ['t1']), task('t3', ['t2'])],
      skipReviewerPass: true,
      shouldPause: (c) => !c.progress.pendingProposal && c.progress.stepsUsed === 1,
    })
    if (paused.status !== 'paused') throw new Error('expected paused')
    const checkpoint = JSON.parse(JSON.stringify(paused.checkpoint)) as HarnessCheckpoint
    checkpoint.progress.pendingReviewerVerdict = { severity: 'HIGH', lens: 'reviewer', summary: 'carried over' }

    const notes: string[][] = []
    const later: HarnessCheckpoint[] = []
    await new HarnessRuntime().resume(checkpoint, {
      skipReviewerPass: true,
      toolExecutors: { default: (ctx: ToolExecutorContext) => { notes.push([...(ctx.controlState?.notes ?? [])]); return 'ok' } },
      onCheckpoint: (c) => { later.push(JSON.parse(JSON.stringify(c)) as HarnessCheckpoint) },
    })
    const carries = notes.map((n) => n.some((x) => x.includes('Pending reviewer verdict')))
    expect(carries).toEqual([true, false])
    expect(later.every((c) => !c.progress.pendingReviewerVerdict)).toBe(true)
  })
})
