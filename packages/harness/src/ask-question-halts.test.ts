// Ported from adapter/tests/test_harness_q1/q4/q7_ask_question.py: the shape of the question a halting run carries, with
// ask mode off (the default) and on.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import { EscalationHalt, validateAskResponse } from './nodes/escalate.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import { describeAskAnswer } from './state/caller-state.js'
import type { Task } from './state/task-graph.js'

const task = (id: string, dependsOn: string[] = []): Task => ({
  id, description: `Task ${id}`, status: 'PENDING', risk_level: 'LOW', depends_on: dependsOn,
  parallel_write_domains: [], abstraction_level: 1, assigned_strategy: null,
})

async function haltOf(options: HarnessRunOptions): Promise<EscalationHalt> {
  try {
    await new HarnessRuntime().run('objective', ['done'], options)
  } catch (err) {
    if (err instanceof EscalationHalt) return err
    throw err
  }
  throw new Error('expected an EscalationHalt')
}

/** Seeds a real stall on the first call, so the supervisor's ASK_USER is reached. */
function stallingTool(ctx: ToolExecutorContext): unknown {
  const history = ctx.failureDiagnostics!.failure_history
  if (history.length === 0) {
    for (let k = 0; k < 3; k++) {
      history.push({ id: `inj-${k}`, timestamp: new Date().toISOString(), failure_class: 'injected', description: 'x', context: {} })
    }
  }
  return { __harnessExecutionStatus: 'failed', error: 'injected' }
}

const supervisorHalt = (askMode: HarnessRunOptions['askMode'], options: string[]) =>
  haltOf({
    initialTasks: [task('t1')],
    max_steps: 12,
    toolExecutors: { default: stallingTool },
    supervisorDecider: async () => ({ action: 'ASK_USER', rationale: 'r', question: { question: 'which environment?', options } }),
    askUser: () => {},
    askMode,
  })

describe('the supervisor question', () => {
  it('is the single question/options shape when ask mode is off or unset', async () => {
    for (const askMode of ['disabled', undefined] as const) {
      const { blocker } = await supervisorHalt(askMode, ['staging', 'production'])
      expect(blocker.reason).toBe('supervisor_question')
      expect(blocker.question).toBe('which environment?')
      expect(blocker.options).toEqual(['staging', 'production'])
      expect('questions' in blocker).toBe(false)
    }
  })

  it('is a questions batch when ask mode is on', async () => {
    const { blocker } = await supervisorHalt('enabled', ['staging', 'production'])
    expect(blocker.reason).toBe('supervisor_question')
    expect(blocker.question).toBeUndefined()
    expect(blocker.options).toBeUndefined()
    expect(blocker.questions).toEqual([
      expect.objectContaining({ question: 'which environment?', options: [{ label: 'staging' }, { label: 'production' }] }),
    ])
  })

  it('drops to a free-text question when the options do not fit the 2-4 range', async () => {
    for (const options of [['only-one'], ['a', 'b', 'c', 'd', 'e']]) {
      const { blocker } = await supervisorHalt('enabled', options)
      expect(blocker.questions?.[0].question).toBe('which environment?')
      expect(blocker.questions?.[0].options).toBeUndefined()
    }
  })
})

describe('the budget_exhausted halt with ask mode off', () => {
  it('carries no question of either shape', async () => {
    const { blocker } = await haltOf({
      initialTasks: [task('t1'), task('t2', ['t1'])],
      max_steps: 1,
      askMode: 'disabled',
    })
    expect(blocker.reason).toBe('budget_exhausted')
    expect(blocker.questions).toBeUndefined()
    expect(blocker.question).toBeUndefined()
  })
})

describe('free text against a question with options', () => {
  it('is always accepted and rendered as free text', () => {
    const question = { id: 'q1', question: 'Which environment?', options: [{ label: 'staging' }, { label: 'prod' }] }
    const answer = { questionId: 'q1', kind: 'free_text' as const, freeText: 'Something not in the option list' }
    expect(() => validateAskResponse([question], { answers: [answer] })).not.toThrow()
    expect(describeAskAnswer(question, answer)).toBe('Free-text answer — Which environment?: Something not in the option list')
  })
})
