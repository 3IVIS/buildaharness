// S2 of the internal plan: the driveMainLoop wiring of the trajectory supervisor. The coercion and fail-open contract
// lives in resolveSupervisorDirective() (supervisor.test.ts), and what each directive does in
// supervisor-stall-edge.test.ts. Here: inert by default, and a throwing onSupervisorDirective changes nothing.
// A run that only fails tasks is BLOCKED before it trips a stall proxy, so the stall is seeded by the tool.

import { describe, it, expect, vi } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import type { Task } from './state/task-graph.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import { EscalationHalt } from './nodes/escalate.js'

function makeTask(id: string): Task {
  return {
    id,
    description: `Task ${id}`,
    status: 'PENDING',
    risk_level: 'LOW',
    depends_on: [],
    parallel_write_domains: [],
    abstraction_level: 1,
    assigned_strategy: null,
  }
}

/** Records three failures of one class on its first call and always fails: a real stall on iteration one. */
function stallingTool(ctx: ToolExecutorContext): unknown {
  const history = ctx.failureDiagnostics!.failure_history
  if (history.length === 0) {
    for (let k = 0; k < 3; k++) {
      history.push({ id: `inj-${k}`, timestamp: new Date().toISOString(), failure_class: 'injected', description: 'x', context: {} })
    }
  }
  return { __harnessExecutionStatus: 'failed', error: 'boom' }
}

/** Runs a seeded stall and returns the escalation it ends in; anything else (a crash, no halt) fails the test. */
async function haltOfStalledRun(options: HarnessRunOptions): Promise<EscalationHalt> {
  const run = new HarnessRuntime().run('failing objective', ['done'], {
    initialTasks: [makeTask('t1')],
    max_steps: 12,
    toolExecutors: { default: stallingTool },
    ...options,
  })
  const error = await run.then(
    () => { throw new Error('the run did not halt') },
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(EscalationHalt)
  return error as EscalationHalt
}

describe('driveMainLoop — trajectory supervisor wiring', () => {
  it('is never consulted when no supervisorDecider is supplied', async () => {
    const onSupervisorDirective = vi.fn()
    const outcome = await new HarnessRuntime().run('objective', ['done'], {
      initialTasks: [makeTask('t1')],
      max_steps: 6,
      toolExecutors: { default: () => ({ completed: true }) },
      onSupervisorDirective,
    })
    expect(outcome.status).toBe('complete')
    expect(onSupervisorDirective).not.toHaveBeenCalled()
  })

  it('a throwing onSupervisorDirective does not replace the ABORT halt (S6)', async () => {
    const onSupervisorDirective = vi.fn(() => {
      throw new Error('handler bug')
    })
    const halt = await haltOfStalledRun({
      supervisorDecider: async () => ({ action: 'ABORT', rationale: 'give up' }),
      onSupervisorDirective,
    })
    expect(onSupervisorDirective).toHaveBeenCalledTimes(1)
    expect(halt.blocker.reason).toBe('cannot_make_progress')
    expect(halt.blocker.current_task_summary).toContain('supervisor ABORT: give up')
  })

  it('an ASK_USER directive with a host askUser capability halts as a structured supervisor_question (S3)', async () => {
    const asked: Array<{ question: string; options: string[] }> = []
    const halt = await haltOfStalledRun({
      supervisorDecider: async () => ({
        action: 'ASK_USER',
        rationale: 'need a decision',
        question: { question: 'which environment?', options: ['staging', 'production'] },
      }),
      askUser: q => { asked.push(q) },
    })
    expect(halt.blocker.reason).toBe('supervisor_question')
    expect(halt.blocker.question).toBe('which environment?')
    expect(halt.blocker.options).toEqual(['staging', 'production'])
    expect(asked).toEqual([{ question: 'which environment?', options: ['staging', 'production'] }])
  })

  it('an ASK_USER directive with no host askUser capability degrades to a plain escalation (S3)', async () => {
    const halt = await haltOfStalledRun({
      supervisorDecider: async () => ({
        action: 'ASK_USER',
        rationale: 'need a decision',
        question: { question: 'which environment?', options: [] },
      }),
    })
    expect(halt.blocker.current_task_summary).toContain('supervisor ASK_USER (no host)')
    expect(halt.blocker.reason).toBe('cannot_make_progress')
    expect(halt.blocker.question).toBeUndefined()
  })
})
