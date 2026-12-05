// Ported from adapter/tests/test_harness_runtime.py: initial state, node order of the main loop, the failing and
// continuable paths, and the caller-update restart.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions, type HarnessRunResult } from './harness-runtime.js'
import { initializeHarness } from './nodes/initialize.js'
import type { CallerUpdate, UpdateChannel } from './nodes/check-caller-updates.js'

const SUCCESS_ORDER = [
  'context_compression',
  'check_caller_updates',
  'detect_contradictions',
  'generate_update_hypotheses',
  'update_diagnostics',
  'resolve_control_state',
  'update_task_graph',
  'select_task',
  'estimate_risk',
  'estimate_voi',
  'review_proposed_change',
  'action_gate',
  'execute',
  'gather_evidence',
  'apply_tool_reliability',
  'update_world_model_post_exec',
  'update_diagnostics_post_exec',
  'resolve_control_state_b',
  'verify',
  'post_exec_gate',
  'update_task_state',
]

async function complete(criteria: string[], options: HarnessRunOptions = {}): Promise<HarnessRunResult> {
  const outcome = await new HarnessRuntime().run('do it', criteria, options)
  if (outcome.status !== 'complete') throw new Error(`expected complete, got ${outcome.status}`)
  return outcome.result
}

const count = (order: string[], name: string) => order.filter((n) => n === name).length

describe('initial run state', () => {
  it('builds one task per success criterion, resolves control state at generation 1 and enables the internal evidence sources', () => {
    const init = initializeHarness('obj', { successCriteria: ['a', 'b'] })
    expect(init.valid && init.decompositionGate).toBe(true)
    expect(init.taskGraph.tasks.map((t) => t.id)).toEqual(['task-0', 'task-1'])
    expect(init.worldModel.generation_id).toBe(1)
    for (const source of ['execution_engine', 'result_inspection', 'fact_extraction', 'world_model_trail']) {
      expect(init.evidenceStore.isToolAvailable(source), source).toBe(true)
    }
  })

  it('seeds the curated failure-mode library and the journal retention policy', () => {
    const init = initializeHarness('obj')
    expect(init.failureDiagnostics.failure_mode_library.getEntries().length).toBeGreaterThan(0)
    expect(init.memoryState.journal_retention_policy.max_passing_verbatim).toBe(20)
  })
})

describe('main loop node order', () => {
  it('a single-task run visits the nodes in the fixed order and ends with output_validation', async () => {
    const result = await complete(['one'], { skipReviewerPass: true })
    expect(result.nodeExecutionOrder.slice(0, SUCCESS_ORDER.length)).toEqual(SUCCESS_ORDER)
    expect(result.nodeExecutionOrder.at(-1)).toBe('output_validation')
    expect(result.initResult.taskGraph.tasks[0].status).toBe('COMPLETE')
    expect(result.initResult.strategyState.completion_history).toEqual([1])
    expect(result.initResult.strategyState.risk_state_history).toHaveLength(1)
    expect(result.initResult.worldModel.generation_id).toBeGreaterThan(2)
  })

  it('a failing task goes through rollback_replan, stays FAILED and the turn ends with the could-not-complete reply', async () => {
    const result = await complete(['one'], {
      skipReviewerPass: true,
      toolExecutors: { default: () => { throw new Error('boom') } },
    })
    expect(result.nodeExecutionOrder).toContain('rollback_replan')
    expect(result.initResult.taskGraph.tasks[0].status).toBe('FAILED')
    expect(result.initResult.failureDiagnostics.failure_history.length).toBeGreaterThan(0)
    expect(String(result.finalResult).startsWith("I couldn't complete this")).toBe(true)
  })

  it('a continuing execution re-runs the task without selecting it again', async () => {
    let calls = 0
    const result = await complete(['one'], {
      skipReviewerPass: true,
      toolExecutors: { default: () => (++calls < 3 ? { __harnessExecutionStatus: 'continue' } : { completed: true }) },
    })
    expect(calls).toBe(3)
    expect(count(result.nodeExecutionOrder, 'action_gate_replay_continuation')).toBe(2)
    expect(count(result.nodeExecutionOrder, 'select_task')).toBe(1)
    expect(count(result.nodeExecutionOrder, 'execute')).toBe(3)
    expect(result.initResult.taskGraph.tasks[0].status).toBe('COMPLETE')
  })

  it('a caller update restarts the iteration before any task work', async () => {
    let pending: CallerUpdate | null = { pending_update: { current_constraints: ['be brief'] }, constraints_changed: true }
    const updateChannel: UpdateChannel = {
      poll: () => {
        const update = pending
        pending = null
        return update
      },
    }
    const result = await complete(['one'], { skipReviewerPass: true, updateChannel })
    expect(result.nodeExecutionOrder.slice(0, 4)).toEqual([
      'context_compression', 'check_caller_updates', 'context_compression', 'check_caller_updates',
    ])
    expect(result.initResult.callerState.current_constraints).toEqual(['be brief'])
  })
})
