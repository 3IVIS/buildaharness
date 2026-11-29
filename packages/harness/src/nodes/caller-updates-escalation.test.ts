// Caller updates arriving mid-run, constraint propagation and what an escalation hands to a human.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { WorldModel } from '../state/world-model.js'
import { CallerState } from '../state/caller-state.js'
import { TaskGraph, type Task } from '../state/task-graph.js'
import { Diagnostics } from '../state/diagnostics.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { OutputContract } from '../state/output-contract.js'
import { ControlState } from '../state/control-state.js'
import { StrategyState } from '../state/strategy-state.js'
import {
  checkCallerUpdates, applyConstraintChangePropagation, NoOpUpdateChannel, type ConstraintPropagationContext, type UpdateChannel,
} from './check-caller-updates.js'
import { escalate, EscalationHalt, makeSurfaceBlocker } from './escalate.js'
import { HarnessRuntime } from '../harness-runtime.js'

let savedLexicalMode: string | undefined
beforeAll(() => {
  savedLexicalMode = process.env.HARNESS_LEXICAL_MODE
  process.env.HARNESS_LEXICAL_MODE = 'enabled'
})
afterAll(() => {
  if (savedLexicalMode === undefined) delete process.env.HARNESS_LEXICAL_MODE
  else process.env.HARNESS_LEXICAL_MODE = savedLexicalMode
})

const task = (id: string, description: string): Task => ({
  id, description, status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [], abstraction_level: 0, assigned_strategy: null,
})
const context = (...tasks: Task[]): ConstraintPropagationContext => ({
  worldModel: new WorldModel(), hypothesisSet: new HypothesisSet(), taskGraph: new TaskGraph({ tasks }),
  diagnostics: new Diagnostics(), failureDiagnostics: new FailureDiagnostics(), outputContract: new OutputContract(),
})
const once = (pending_update: Record<string, unknown>): UpdateChannel => {
  let sent = false
  return { poll: () => (sent ? null : ((sent = true), { pending_update, constraints_changed: true })) }
}
const shape = (ctx: ConstraintPropagationContext) => ctx.taskGraph.tasks.map((t) => [t.id, t.status, t.block_reason])

describe('caller updates', () => {
  it('with nothing pending, nothing changes', async () => {
    const caller = new CallerState()
    const ctx = context(task('t', 'x'))
    expect(await checkCallerUpdates(caller, new NoOpUpdateChannel(), ctx)).toBe('NO_UPDATE')
    expect(ctx.worldModel.generation_id).toBe(0)
    expect(caller.clarification_history).toEqual([])
  })

  it('a narrowed scope arriving through the channel blocks the task outside it', async () => {
    const caller = new CallerState({ current_constraints: ['original'], success_criteria: ['migrate database schema'] })
    const ctx = context(task('t1', 'migrate database schema'), task('t2', 'update frontend javascript ui'))
    const result = await checkCallerUpdates(
      caller, once({ current_constraints: ['only database work'], success_criteria: ['migrate database schema'] }), ctx,
    )
    expect(result).toBe('RESTART_ITERATION')
    expect(shape(ctx)).toEqual([['t1', 'PENDING', undefined], ['t2', 'BLOCKED', 'scope_eliminated']])
    expect(ctx.outputContract?.caller_specific_constraints).toEqual(['only database work'])
    expect(ctx.worldModel.generation_id).toBeGreaterThan(0)
    expect(caller.constraints_changed).toBe(false)
  })

  it('an added criterion adds a pending task and leaves the covered one alone', () => {
    const ctx = context(task('t1', 'fix login bug'))
    applyConstraintChangePropagation(new CallerState({ success_criteria: ['fix login bug', 'add export feature'] }), ctx)
    expect(ctx.taskGraph.tasks.map((t) => [t.description, t.status])).toEqual([['fix login bug', 'PENDING'], ['add export feature', 'PENDING']])
  })

  it('the channel path and a direct propagation end in the same task graph and output contract', async () => {
    const update = { current_constraints: ['c-new'], success_criteria: ['deploy service'] }
    const build = () => ({
      caller: new CallerState({ current_constraints: ['c1'], success_criteria: ['deploy service'] }),
      ctx: context(task('t1', 'deploy service to production'), task('t2', 'write unrelated documentation')),
    })
    const direct = build()
    direct.caller.updateConstraints(update)
    applyConstraintChangePropagation(direct.caller, direct.ctx)
    const polled = build()
    await checkCallerUpdates(polled.caller, once(update), polled.ctx)

    expect(shape(polled.ctx)).toEqual(shape(direct.ctx))
    expect(polled.ctx.outputContract?.caller_specific_constraints).toEqual(direct.ctx.outputContract?.caller_specific_constraints)
  })

  // As Python's check_external_updates(): the run carries on. Unlike it, the host is told.
  const runWithBrokenChannel = (updateChannel: UpdateChannel, onUpdateChannelError?: (error: unknown) => void) =>
    new HarnessRuntime().run('answer', ['answered'], {
      initialTasks: [task('t1', 'Answer the question')],
      max_steps: 4,
      toolExecutors: { default: () => 'ok' },
      updateChannel,
      onUpdateChannelError,
    })

  it('a channel that throws does not abort the run', async () => {
    const seen: unknown[] = []
    const failure = new Error('simulated connectivity failure')
    const outcome = await runWithBrokenChannel({ poll: () => { throw failure } }, (error) => { seen.push(error) })
    expect(outcome.status).toBe('complete')
    expect(seen[0]).toBe(failure)
  })

  it('a rejected poll with no error handler is logged, not swallowed silently', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const outcome = await runWithBrokenChannel({ poll: async () => { throw new Error('simulated rejection') } })
      expect(outcome.status).toBe('complete')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('simulated rejection'))
    } finally {
      warn.mockRestore()
    }
  })

  it('a throwing error handler does not abort the run either', async () => {
    const outcome = await runWithBrokenChannel({ poll: () => { throw new Error('down') } }, () => { throw new Error('handler') })
    expect(outcome.status).toBe('complete')
  })
})

describe('escalation', () => {
  it('halts with the reason and the missing information', () => {
    let halt: unknown
    try {
      escalate(new ControlState(), new StrategyState(), 'cannot_make_progress', ['clarification on how to proceed'], 'Task t1: stalled')
    } catch (error) {
      halt = error
    }
    expect(halt).toBeInstanceOf(EscalationHalt)
    expect((halt as EscalationHalt).blocker).toMatchObject({
      reason: 'cannot_make_progress', missing_info: ['clarification on how to proceed'], current_task_summary: 'Task t1: stalled',
    })
  })

  it('hands over only human-readable fields, no internal state, and they survive JSON', () => {
    const blocker = makeSurfaceBlocker('blocked_state', ['more'], 'Task t2: deploy')
    expect(Object.keys(blocker).sort()).toEqual(['current_task_summary', 'escalated_at', 'missing_info', 'reason'])
    expect(JSON.parse(JSON.stringify(blocker))).toEqual(blocker)
  })
})
