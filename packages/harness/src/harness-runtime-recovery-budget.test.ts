// HarnessRunOptions.recoveryBudget: the port of the Python runtime's RecoveryBudget bound on stall recovery.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import { EscalationHalt } from './nodes/escalate.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import type { HarnessCheckpoint } from './harness-checkpoint.js'
import { Budget, makeRecoveryBudget } from './state/budget.js'

const failed = { __harnessExecutionStatus: 'failed', error: 'injected: never recovers' }

let diagnostics: ToolExecutorContext['failureDiagnostics']

/**
 * Records three failures of one class before failing, so every iteration is a stall edge. The rollback executor (called just
 * before the run records its own failure) classifies that one the same way, so the replan is a GLOBAL one.
 */
function stallingTool(ctx: ToolExecutorContext): unknown {
  diagnostics = ctx.failureDiagnostics
  for (let k = 0; k < 3; k++) {
    ctx.failureDiagnostics!.failure_history.push({
      id: `inj-${Math.random()}`, timestamp: new Date().toISOString(), failure_class: 'injected', description: 'x', context: {},
    })
  }
  return failed
}

async function drive(options: HarnessRunOptions, resumeFrom?: HarnessCheckpoint) {
  const checkpoints: HarnessCheckpoint[] = []
  let rollbacks = 0
  let halt: EscalationHalt | null = null
  const all: HarnessRunOptions = {
    max_steps: 12,
    toolExecutors: { default: stallingTool },
    rollbackExecutors: {
      default: () => {
        rollbacks++
        diagnostics!.matched_pattern = { failure_class: 'injected', confidence: 1, matched_pattern: 'injected' }
      },
    },
    onCheckpoint: (c) => { checkpoints.push(JSON.parse(JSON.stringify(c)) as HarnessCheckpoint) },
    ...options,
  }
  let outcome
  try {
    outcome = resumeFrom
      ? await new HarnessRuntime().resume(resumeFrom, all)
      : await new HarnessRuntime().run('objective', ['produce the answer'], all)
  } catch (err) {
    if (!(err instanceof EscalationHalt)) throw err
    halt = err
  }
  return { halt, checkpoints, rollbacks, outcome }
}

const spent = (c: HarnessCheckpoint | undefined) => c?.progress.recoveryBudget?.callsUsed

describe('recovery budget', () => {
  it('has the Python defaults', () => {
    const budget = makeRecoveryBudget()
    expect([budget.maxCalls, budget.maxCost, budget.maxTime]).toEqual([3, 2, 300])
    expect(budget.isExhausted()).toBe(false)
  })

  it('a spent budget halts at a stall instead of replanning', async () => {
    const { halt, rollbacks } = await drive({ recoveryBudget: makeRecoveryBudget({ callsUsed: 3 }) })
    expect(halt?.blocker).toMatchObject({ reason: 'cannot_make_progress', missing_info: ['recovery_budget'] })
    expect(halt?.blocker.current_task_summary).toContain('recovery budget exhausted')
    expect(rollbacks).toBe(0)
  })

  it('each replan at a stall spends one, and the run halts once the last is gone', async () => {
    // Control state off: left on, its own BLOCK on recurring failures ends this run before three replans.
    const { halt, rollbacks, checkpoints } = await drive({ recoveryBudget: makeRecoveryBudget(), skipControlState: true })
    expect(halt?.blocker.missing_info).toEqual(['recovery_budget'])
    expect(rollbacks).toBe(3)
    expect(spent(checkpoints.at(-1))).toBe(3)
  })

  it('without the option nothing changes: no recovery_budget halt and no checkpoint field', async () => {
    const { halt, rollbacks, checkpoints } = await drive({})
    expect(halt?.blocker.missing_info).not.toEqual(['recovery_budget'])
    expect(rollbacks).toBeGreaterThan(0)
    expect(checkpoints.every((c) => !('recoveryBudget' in c.progress))).toBe(true)
  })

  it('a failure that is not a stall spends nothing, even with a spent budget', async () => {
    let calls = 0
    const { halt, checkpoints } = await drive({
      recoveryBudget: makeRecoveryBudget({ maxCalls: 0 }),
      toolExecutors: { default: () => (++calls === 1 ? failed : 'ok') },
      retryFailedTask: true,
    })
    expect(halt).toBeNull()
    expect(spent(checkpoints.at(-1))).toBe(0)
  })

  it('a supervisor redirect spends one', async () => {
    const { checkpoints } = await drive({
      recoveryBudget: new Budget({ maxCalls: 1 }),
      supervisorDecider: async () => ({ action: 'REDIRECT_STRATEGY', rationale: 'pivot', strategy_hint: 'MINIMAL_FIX' }),
    })
    expect(spent(checkpoints.at(-1))).toBe(1)
  })

  it('what was spent survives a pause and resume, even when the resuming host passes none', async () => {
    const first = await drive({
      recoveryBudget: makeRecoveryBudget({ maxCalls: 1 }),
      shouldPause: (c) => c.progress.recoveryBudget?.callsUsed === 1,
    })
    if (first.outcome?.status !== 'paused') throw new Error('expected paused')
    const stored = JSON.parse(JSON.stringify(first.outcome.checkpoint)) as HarnessCheckpoint

    const resumed = await drive({}, stored)
    expect(resumed.halt?.blocker.missing_info).toEqual(['recovery_budget'])
    expect(resumed.rollbacks).toBe(0)

    // A fresh budget handed to resume() does not reset what the checkpoint says was spent.
    const refreshed = await drive({ recoveryBudget: makeRecoveryBudget() }, stored)
    expect(refreshed.halt?.blocker.missing_info).toEqual(['recovery_budget'])
    expect(refreshed.rollbacks).toBe(0)
  })

  it('a checkpoint written without a budget takes the one passed to resume()', async () => {
    const first = await drive({ shouldPause: (c) => c.progress.pendingProposal?.kind === 'proposal' })
    if (first.outcome?.status !== 'paused') throw new Error('expected paused')
    const resumed = await drive({ recoveryBudget: makeRecoveryBudget({ maxCalls: 0 }) }, first.outcome.checkpoint)
    expect(resumed.halt?.blocker.missing_info).toEqual(['recovery_budget'])
  })
})
