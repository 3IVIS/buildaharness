// Ported from adapter/tests/test_harness_supervisor_s0/s1/s3/s4/s6/s8.py: what each directive does at a stall edge.
// The stall is seeded (three recorded failures of one class on the first call), so every run here really reaches the
// supervisor — unlike supervisor-runtime.test.ts, whose assertions only apply if a halt happens to occur.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import { EscalationHalt } from './nodes/escalate.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import type { HarnessCheckpoint } from './harness-checkpoint.js'
import type { Task } from './state/task-graph.js'
import { SupervisorDirective } from './supervisor.js'
import { buildDigest } from './trajectory-digest.js'
import { rollbackAndReplan, STALL_WINDOW } from './nodes/rollback-replan.js'
import { runInvestigation, mergeInvestigationFindings } from './investigation.js'
import { StrategyState, DEFAULT_STRATEGY_ORDER } from './state/strategy-state.js'
import { FailureDiagnostics } from './state/failure-diagnostics.js'
import { TaskGraph } from './state/task-graph.js'
import { WorldModel } from './state/world-model.js'
import { CallerState } from './state/caller-state.js'

const task = (id: string, status: Task['status'] = 'PENDING'): Task => ({
  id, description: `Task ${id}`, status, risk_level: 'LOW', depends_on: [],
  parallel_write_domains: [], abstraction_level: 1, assigned_strategy: null,
})

/** A tool that records three failures of one class on its first call and always fails: a real stall on iteration one. */
function stallingTool(ctx: ToolExecutorContext): unknown {
  const history = ctx.failureDiagnostics!.failure_history
  if (history.length === 0) {
    for (let k = 0; k < 3; k++) {
      history.push({ id: `inj-${k}`, timestamp: new Date().toISOString(), failure_class: 'injected', description: 'x', context: {} })
    }
  }
  return { __harnessExecutionStatus: 'failed', error: 'injected: never recovers' }
}

async function stall(options: HarnessRunOptions) {
  const checkpoints: HarnessCheckpoint[] = []
  let rollbacks = 0
  let halt: EscalationHalt | null = null
  try {
    await new HarnessRuntime().run('objective', ['produce the answer'], {
      initialTasks: [task('respond')],
      max_steps: 12,
      toolExecutors: { default: stallingTool },
      rollbackExecutors: { default: () => { rollbacks++ } },
      onCheckpoint: (c) => { checkpoints.push(c) },
      ...options,
    })
  } catch (err) {
    if (!(err instanceof EscalationHalt)) throw err
    halt = err
  }
  return { halt, checkpoints, rollbacks }
}

const ask = (options: string[] = ['staging', 'production']) => ({
  action: 'ASK_USER' as const,
  rationale: 'need a decision',
  question: { question: 'which environment?', options },
})

const BLOCKER_KEYS = ['reason', 'missing_info', 'current_task_summary', 'escalated_at', 'question', 'options', 'questions']

describe('ABORT at a stall edge', () => {
  it('halts as cannot_make_progress with the rationale, before any rollback or replan, carrying no state dump', async () => {
    const { halt, rollbacks, checkpoints } = await stall({
      supervisorDecider: async () => ({ action: 'ABORT', rationale: 'redirection exhausted' }),
    })
    expect(halt?.blocker.reason).toBe('cannot_make_progress')
    expect(halt?.blocker.current_task_summary).toContain('redirection exhausted')
    expect(halt!.blocker.current_task_summary.length).toBeLessThanOrEqual(500)
    expect(Object.keys(halt!.blocker).every((k) => BLOCKER_KEYS.includes(k))).toBe(true)
    expect(rollbacks).toBe(0)
    // The checkpoint taken at the proposal shares the live strategy arrays, so it shows what the halt recorded.
    expect(checkpoints.at(-1)!.runState.strategyState.switch_triggers.some((t) => t.startsWith('supervisor:ABORT'))).toBe(true)
  })

  it('negative control — CONTINUE on the same stall takes the ladder (a rollback happens, no supervisor halt)', async () => {
    const { halt, rollbacks } = await stall({ supervisorDecider: async () => ({ action: 'CONTINUE', rationale: 'ok' }) })
    expect(rollbacks).toBeGreaterThan(0)
    expect(halt?.blocker.current_task_summary ?? '').not.toContain('supervisor')
  })
})

describe('ASK_USER at a stall edge', () => {
  it('halts with a structured supervisor_question, tells the host once and leaves the ladder untouched', async () => {
    const asked: unknown[] = []
    const { halt, rollbacks, checkpoints } = await stall({ supervisorDecider: async () => ask(), askUser: (q) => { asked.push(q) } })
    expect(halt?.blocker.reason).toBe('supervisor_question')
    expect(halt?.blocker.question).toBe('which environment?')
    expect(halt?.blocker.options).toEqual(['staging', 'production'])
    expect(asked).toEqual([{ question: 'which environment?', options: ['staging', 'production'] }])
    expect(rollbacks).toBe(0)
    expect(checkpoints.at(-1)!.runState.strategyState.switch_triggers.some((t) => t.startsWith('supervisor:ASK_USER'))).toBe(true)
  })

  it('omits options when the question has none', async () => {
    const { halt } = await stall({ supervisorDecider: async () => ask([]), askUser: () => {} })
    expect(halt?.blocker.reason).toBe('supervisor_question')
    expect(halt?.blocker.options).toBeUndefined()
  })

  it('degrades to a plain escalation with no host to ask', async () => {
    const { halt } = await stall({ supervisorDecider: async () => ask() })
    expect(halt?.blocker.reason).toBe('cannot_make_progress')
    expect(halt?.blocker.question).toBeUndefined()
  })

  it('without a question payload it is not an escalation: the ladder runs', async () => {
    const { halt, rollbacks } = await stall({
      supervisorDecider: async () => ({ action: 'ASK_USER', rationale: 'malformed' }),
      askUser: () => {},
    })
    expect(rollbacks).toBeGreaterThan(0)
    expect(halt?.blocker.reason).not.toBe('supervisor_question')
  })

  it.each([
    { already: undefined, reason: 'supervisor_question', hostCalls: 1 }, // a checkpoint written before the count existed
    { already: 1, reason: 'supervisor_question', hostCalls: 1 },
    { already: 2, reason: 'cannot_make_progress', hostCalls: 0 },
  ])('the per-run cap carries over a resume: $already already asked ends in $reason', async ({ already, reason, hostCalls }) => {
    const paused = await new HarnessRuntime().run('objective', ['produce the answer'], {
      initialTasks: [task('respond')],
      max_steps: 12,
      shouldPause: (c) => c.progress.pendingProposal?.kind === 'proposal',
    })
    if (paused.status !== 'paused') throw new Error('expected paused')
    const checkpoint = JSON.parse(JSON.stringify(paused.checkpoint)) as HarnessCheckpoint
    checkpoint.progress.supervisorAskUserCount = already
    let calls = 0
    const resumed = new HarnessRuntime().resume(checkpoint, {
      toolExecutors: { default: stallingTool },
      supervisorDecider: async () => ask(),
      askUser: () => { calls++ },
    })
    await expect(resumed).rejects.toMatchObject({ blocker: { reason } })
    expect(calls).toBe(hostCalls)
  })

  // The count is incremented and the run then halts mid-iteration, so the halt itself has to write it (Python's loop.py
  // persisted the count on the run state at escalation time).
  it('the checkpoint a host resumes from after an ASK_USER halt records that one question was asked', async () => {
    const { halt, checkpoints } = await stall({ supervisorDecider: async () => ask(), askUser: () => {} })
    expect(halt?.blocker.reason).toBe('supervisor_question')
    expect(checkpoints.at(-1)!.progress.supervisorAskUserCount).toBe(1)
  })

  it('the cap adds up across resumes from stored checkpoints: two questions, then a plain escalation', async () => {
    let stored: string | undefined
    let calls = 0
    const options: HarnessRunOptions = {
      initialTasks: [task('respond')],
      max_steps: 12,
      toolExecutors: { default: stallingTool },
      supervisorDecider: async () => ask(),
      askUser: () => { calls++ },
      // Serialised at once, as a persisting host would: nothing shared with the live run.
      onCheckpoint: (c) => { stored = JSON.stringify(c) },
    }
    const reasons: string[] = []
    const record = (err: unknown) => { reasons.push((err as EscalationHalt).blocker.reason) }
    await new HarnessRuntime().run('objective', ['produce the answer'], options).catch(record)
    for (let i = 0; i < 2; i++) await new HarnessRuntime().resume(JSON.parse(stored!) as HarnessCheckpoint, options).catch(record)
    expect(reasons).toEqual(['supervisor_question', 'supervisor_question', 'cannot_make_progress'])
    expect(calls).toBe(2)
  })
})

describe('the other directives at node level', () => {
  const stalled = () => new StrategyState({ completion_history: Array(STALL_WINDOW).fill(0) })
  const redirect = (hint: string) => new SupervisorDirective({ action: 'REDIRECT_STRATEGY', rationale: 'pivot', strategy_hint: hint })
  const world = () => {
    const wm = new WorldModel()
    wm.observations.push({ id: 'o0', content: 'obs', source: 'test', recorded_at: '2026-01-01T00:00:00Z' })
    wm.beliefs.push({ id: 'b0', statement: 'belief 0', confidence: 0.8, derived_from: ['o0'] } as WorldModel['beliefs'][number])
    return wm
  }
  const replan = (directive: SupervisorDirective | null, strategy: StrategyState, wm = world()) =>
    rollbackAndReplan(task('t1', 'FAILED'), strategy, new FailureDiagnostics(), new TaskGraph({ tasks: [task('t1', 'FAILED')] }), wm,
      new CallerState({ success_criteria: ['answer the question'] }), null, undefined, directive)

  it('a redirect on a stall rebuilds the graph from the criteria and beliefs, all runnable', () => {
    const result = replan(redirect('REIMPLEMENT'), stalled())
    expect(result.newTaskGraph.tasks.map((t) => t.description)).toEqual(['answer the question', 'Verify: belief 0'])
    expect(result.newTaskGraph.tasks.every((t) => t.status === 'PENDING')).toBe(true)
    expect(result.newStrategyState.switch_triggers.some((t) => t.includes('requeue_leaf'))).toBe(false)
  })

  it('a directive changes no belief, observation or contradiction', () => {
    const withDirective = world()
    const without = world()
    replan(redirect('REIMPLEMENT'), stalled(), withDirective)
    replan(null, stalled(), without)
    const shape = (wm: WorldModel) => ({ beliefs: wm.beliefs, observations: wm.observations, contradictions: wm.contradictions })
    expect(shape(withDirective)).toEqual(shape(without))
    expect(shape(withDirective)).toEqual(shape(world()))
  })

  it('a redirect is one-shot: the next failure walks the ladder on from the redirected strategy', () => {
    const first = replan(redirect('BROADER_SEARCH'), stalled())
    expect(first.newStrategyState.current_strategy).toBe('BROADER_SEARCH')
    const second = replan(null, first.newStrategyState)
    expect(second.newStrategyState.current_strategy).toBe(DEFAULT_STRATEGY_ORDER[DEFAULT_STRATEGY_ORDER.indexOf('BROADER_SEARCH') + 1])
  })

  it('investigation findings carry their reliability into the world model', async () => {
    const outcome = await runInvestigation(
      { question: 'q', suggested_tools: ['retrieve'], budget: 1 },
      { toolRunner: () => 'fact', toolReliability: { retrieve: 'HIGH' } },
    )
    const merged = mergeInvestigationFindings(new WorldModel(), outcome.findings, { question: 'q' })
    expect(merged[0].content).toContain('reliability=HIGH')
  })

  it('the digest truncates blocking unknowns', () => {
    const wm = new WorldModel()
    wm.assumptions = Array.from({ length: 30 }, (_, i) => `assumption ${i} ${'z'.repeat(400)}`)
    const digest = buildDigest(new StrategyState(), new FailureDiagnostics(), new TaskGraph(), wm).toJSON()
    expect(digest.blocking_unknowns.length).toBeGreaterThan(0)
    expect(digest.blocking_unknowns.length).toBeLessThanOrEqual(10)
    for (const unknown of digest.blocking_unknowns) expect(unknown.length).toBeLessThanOrEqual(240)
    expect(typeof digest.budget_remaining).toBe('object')
  })
})
