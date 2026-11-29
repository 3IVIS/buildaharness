// Ported from adapter/tests/test_harness_ts_parity.py: the assertions on warm start, evidence gathering, caller updates,
// cancellation and rollback that the existing TypeScript tests did not make exactly.
import { describe, it, expect } from 'vitest'
import { warmStart } from './nodes/warm-start.js'
import { gatherEvidence } from './nodes/gather-evidence.js'
import { rollbackAndReplan, STALL_WINDOW } from './nodes/rollback-replan.js'
import { cancelTaskGraph } from './nodes/check-caller-updates.js'
import { escalateBudgetExhausted } from './nodes/escalate.js'
import { journalEntryFor } from './experience-learning.js'
import { buildBudgetExhaustedQuestion } from './ask-question.js'
import { HarnessRuntime } from './harness-runtime.js'
import { SupervisorDirective } from './supervisor.js'
import { InMemoryExperienceStore, UnavailableExperienceStore } from './state/experience-store.js'
import { StrategyState, DEFAULT_STRATEGY_ORDER } from './state/strategy-state.js'
import { FailureDiagnostics } from './state/failure-diagnostics.js'
import { DepGraphBudget, WorldModel } from './state/world-model.js'
import { EvidenceStore } from './state/evidence-store.js'
import { CallerState } from './state/caller-state.js'
import { TaskGraph, type Task } from './state/task-graph.js'

const task = (id: string, status: Task['status'] = 'PENDING', extra: Partial<Task> = {}): Task => ({
  id, description: 'do it', status, risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 1, assigned_strategy: null, ...extra,
})

describe('experience and warm start', () => {
  it('a journal entry keeps at most 500 characters of a successful output', () => {
    const entry = journalEntryFor({ step: 1, strategy: 'DIRECT_EDIT', success: true, output: 'x'.repeat(700) })
    expect(entry.verbatim).toHaveLength(500)
  })

  it('adds known strategy weights, copies class priors, shrinks decay and reorders the ladder', () => {
    const store = new InMemoryExperienceStore()
    store.setStrategyWeight('TRACE_EXEC:x', 10)
    store.setStrategyWeight('BROADER_SEARCH:y', 4)
    store.setStrategyWeight('NOT_A_STRATEGY:x', 99)
    store.setClassPrior('x', 0.6)
    const strategy = new StrategyState()
    const before = { ...strategy.prior_strategy_weights }
    const failures = new FailureDiagnostics()
    const budget = new DepGraphBudget()
    expect(budget.confidence_decay_rate).toBe(0.05)

    warmStart(store, strategy, failures, budget, new TaskGraph())

    expect(strategy.prior_strategy_weights.TRACE_EXEC).toBeCloseTo((before.TRACE_EXEC ?? 0) + 10)
    expect(Object.keys(strategy.prior_strategy_weights)).not.toContain('NOT_A_STRATEGY')
    expect(failures.failure_mode_library.class_priors).toEqual({ x: 0.6 })
    expect(budget.confidence_decay_rate).toBeCloseTo(0.025)
    expect(strategy.recovery_strategy_order[0]).toBe('TRACE_EXEC')
    expect([...strategy.recovery_strategy_order].sort()).toEqual([...DEFAULT_STRATEGY_ORDER].sort())

    const untouched = new StrategyState()
    warmStart(new UnavailableExperienceStore(), untouched, failures, budget, new TaskGraph())
    expect(untouched.toJSON()).toEqual(new StrategyState().toJSON())
  })
})

describe('gatherEvidence', () => {
  it('collects nothing from an unavailable tool, and forces a system error to HIGH', () => {
    const store = new EvidenceStore({ tool_availability_manifest: { grep: { available: true, fallback_tool: null } } })
    const warnings: string[] = []
    expect(gatherEvidence({ id: 'e', obs: 'o', source: 'missing', evidence_type: 'OBSERVATION' }, store, (w) => warnings.push(w))).toBeUndefined()
    expect(warnings).toEqual(['gatherEvidence: tool "missing" unavailable; no evidence collected'])

    const plain = gatherEvidence({ id: 'e1', obs: 'o', source: 'grep', evidence_type: 'OBSERVATION' }, store)
    const error = gatherEvidence({ id: 'e2', obs: 'o', source: 'grep', evidence_type: 'SYSTEM_ERROR', reliability: 'LOW' }, store)
    expect([plain?.reliability, error?.reliability]).toEqual(['MEDIUM', 'HIGH'])
    expect(store.observations.map((e) => e.id)).toEqual(['e1', 'e2'])
  })
})

describe('caller updates', () => {
  it('add_constraint and add_success_criteria append, never replace', () => {
    const caller = new CallerState({ current_constraints: ['x'], success_criteria: ['goal'] })
    caller.updateConstraints({ add_constraint: 'y', add_success_criteria: ['g2', 'g3'] })
    expect(caller.current_constraints).toEqual(['x', 'y'])
    expect(caller.success_criteria).toEqual(['goal', 'g2', 'g3'])
    expect(caller.constraints_changed).toBe(true)
  })

  it('cancelling blocks only unfinished tasks', () => {
    const graph = new TaskGraph({ tasks: [task('done', 'COMPLETE'), task('bad', 'FAILED'), task('run', 'RUNNING'), task('wait')] })
    cancelTaskGraph(graph)
    expect(graph.tasks.map((t) => [t.status, t.block_reason])).toEqual([
      ['COMPLETE', undefined], ['FAILED', undefined], ['BLOCKED', 'goal_cancelled'], ['BLOCKED', 'goal_cancelled'],
    ])
  })

  it('a budget answer is a control action: only the other answers become constraints', async () => {
    const question = buildBudgetExhaustedQuestion(0)
    let sent = false
    const outcome = await new HarnessRuntime().run('obj', ['done'], {
      initialTasks: [task('t1')],
      updateChannel: {
        poll: () => (sent ? null : ((sent = true), {
          pending_update: {
            clarification_answers: [
              { questionId: question.id, kind: 'selected', selectedLabels: [question.options![2].label] },
              { questionId: 'other', kind: 'free_text', freeText: 'hello' },
            ],
          },
          constraints_changed: true,
        })),
      },
    })
    if (outcome.status !== 'complete') throw new Error('expected complete')
    expect(outcome.result.initResult.callerState.current_constraints).toEqual(['Free-text answer — other: hello'])
  })

  it('the budget helper reports the step count and the limit', () => {
    expect(escalateBudgetExhausted(7, 5)).toEqual({
      escalated: true, reason: 'budget_exhausted', missing_info: ['Step count 7 reached max_steps limit of 5'],
    })
  })
})

describe('rollbackAndReplan', () => {
  const replan = (options: {
    strategy?: StrategyState
    failures?: FailureDiagnostics
    tasks?: Task[]
    world?: WorldModel
    store?: InMemoryExperienceStore
    directive?: SupervisorDirective
  }) => {
    const tasks = options.tasks ?? [task('t1', 'FAILED')]
    return rollbackAndReplan(tasks[0], options.strategy ?? new StrategyState(), options.failures ?? new FailureDiagnostics(),
      new TaskGraph({ tasks }), options.world ?? new WorldModel(), new CallerState({ success_criteria: ['goal'] }),
      options.store ?? null, undefined, options.directive ?? null)
  }

  it('records the failure, advances the ladder once and replans locally', () => {
    const failures = new FailureDiagnostics()
    const result = replan({ failures, tasks: [task('t1', 'RUNNING'), task('t2', 'RUNNING', { depends_on: ['t1'] })] })
    expect(failures.failure_history.at(-1)).toMatchObject({ failure_class: 'unknown', context: { task_id: 't1' } })
    expect([result.replanScope, result.cannotProgress]).toEqual(['LOCAL', false])
    expect(result.newStrategyState.current_strategy).toBe('TRACE_EXEC')
    expect(result.newStrategyState.switch_count).toBe(1)
    expect(result.newStrategyState.switch_triggers).toEqual(['task_failed: t1'])
    expect(result.newTaskGraph.getTask('t2')?.status).toBe('PENDING')
  })

  it('a stalled rebuild prefers the supervisor redirect over the failure-mode bias', () => {
    const failures = new FailureDiagnostics()
    failures.matched_pattern = { failure_class: 'SCOPE_CREEP', confidence: 0.9, matched_pattern: 'scope-creep', strategy_affinity: 'MINIMAL_FIX' }
    const world = new WorldModel()
    world.beliefs.push({ id: 'b', statement: 's'.repeat(200), confidence: 0.9, derived_from: ['o'], recorded_at: '' })
    const result = replan({
      strategy: new StrategyState({ completion_history: Array(STALL_WINDOW).fill(0) }), failures, world,
      directive: new SupervisorDirective({ action: 'REDIRECT_STRATEGY', rationale: 'pivot', strategy_hint: 'REIMPLEMENT' }),
    })
    expect([result.cannotProgress, result.replanScope]).toEqual([true, 'GLOBAL'])
    expect(result.newStrategyState.current_strategy).toBe('REIMPLEMENT')
    expect(result.newStrategyState.switch_triggers).toEqual(['supervisor:REDIRECT_STRATEGY pivot'])
    expect(result.failureModeSwitch).toBeUndefined()
    expect(result.newTaskGraph.tasks.map((t) => t.description)).toEqual(['goal', `Verify: ${'s'.repeat(120)}`])
    expect(result.newTaskGraph.tasks.map((t) => t.abstraction_level)).toEqual([1, 2])
  })

  it('follows the experience ordering when choosing the next strategy', () => {
    const store = new InMemoryExperienceStore()
    store.setStrategyWeight('MINIMAL_FIX:boom', 5)
    const failures = new FailureDiagnostics()
    failures.matched_pattern = { failure_class: 'boom', confidence: 0.1, matched_pattern: 'x' }
    const result = replan({ store, failures, strategy: new StrategyState({ current_strategy: 'MINIMAL_FIX' }) })
    expect(result.newStrategyState.current_strategy).toBe('DIRECT_EDIT')
  })
})
