// Stall proxies, the strategy ladder, failure-library matching, replanning scope, compression and the step budget.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { StrategyState, type StrategyType } from '../state/strategy-state.js'
import { FailureDiagnostics, FailureModeLibrary, type MatchResult } from '../state/failure-diagnostics.js'
import { InMemoryExperienceStore, UnavailableExperienceStore, type ExperienceStore } from '../state/experience-store.js'
import { TaskGraph, type Task } from '../state/task-graph.js'
import { WorldModel, BeliefDepGraph, DepGraphBudget } from '../state/world-model.js'
import { CallerState } from '../state/caller-state.js'
import { Diagnostics } from '../state/diagnostics.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { ControlState } from '../state/control-state.js'
import { MemoryState } from '../state/memory-state.js'
import { cannotMakeProgress, rollbackAndReplan, buildStrategyOrdering, STALL_WINDOW } from './rollback-replan.js'
import { resolveControlState } from './resolve-control-state.js'
import { contextCompression } from './context-compression.js'
import { HarnessRuntime, BUDGET_WARNING_FLOOR } from '../harness-runtime.js'

let savedLexicalMode: string | undefined
beforeAll(() => {
  savedLexicalMode = process.env.HARNESS_LEXICAL_MODE
  process.env.HARNESS_LEXICAL_MODE = 'enabled'
})
afterAll(() => {
  if (savedLexicalMode === undefined) delete process.env.HARNESS_LEXICAL_MODE
  else process.env.HARNESS_LEXICAL_MODE = savedLexicalMode
})

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, description: `task ${id}`, status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 0, assigned_strategy: null, ...over,
})
const failures = (...classes: string[]) => new FailureDiagnostics({
  failure_history: classes.map((failure_class, i) => ({ id: `f${i}`, timestamp: '', failure_class, description: '', context: {} })),
})
const replan = (tasks: Task[], current: string, opts: { strategy?: StrategyState; caller?: CallerState; store?: ExperienceStore; fd?: FailureDiagnostics } = {}) => {
  const graph = new TaskGraph({ tasks })
  return rollbackAndReplan(
    graph.getTask(current)!, opts.strategy ?? new StrategyState(), opts.fd ?? new FailureDiagnostics(), graph, new WorldModel(),
    opts.caller ?? new CallerState(), opts.store ?? new UnavailableExperienceStore(),
  )
}

describe('cannotMakeProgress — each proxy on its own', () => {
  const check = (strategy: StrategyState, fd = new FailureDiagnostics()) => [cannotMakeProgress(strategy, fd), strategy.stall_reason]

  it('completion velocity needs a full window of an unchanged count', () => {
    expect(check(new StrategyState({ completion_history: Array(STALL_WINDOW - 1).fill(5) }))).toEqual([false, ''])
    expect(check(new StrategyState({ completion_history: Array(STALL_WINDOW).fill(5) }))).toEqual([true, 'completion_velocity'])
  })

  it('strategy loop: more than three switches without progress', () => {
    expect(check(new StrategyState({ switch_count: 4, completion_history: [3, 3] }))).toEqual([true, 'strategy_loop'])
  })

  it('failure recurrence: the same class three times', () => {
    expect(check(new StrategyState({ completion_history: [1, 2, 3] }), failures('tool_error', 'tool_error', 'tool_error')))
      .toEqual([true, 'failure_recurrence'])
  })

  it('risk oscillation between normal and cautious', () => {
    const strategy = new StrategyState({
      completion_history: [1, 2, 3, 4, 5, 6],
      risk_state_history: ['NORMAL', 'CAUTIOUS', 'NORMAL', 'CAUTIOUS', 'NORMAL', 'CAUTIOUS'],
    })
    expect(check(strategy)).toEqual([true, 'risk_oscillation'])
  })

  it('none of them: false with no stall reason', () => {
    const strategy = new StrategyState({ switch_count: 1, completion_history: [1, 2, 3], risk_state_history: ['NORMAL', 'NORMAL', 'NORMAL'] })
    expect(check(strategy, failures('type_a', 'type_b'))).toEqual([false, ''])
  })
})

describe('strategy ladder', () => {
  it('successive failures walk DIRECT_EDIT to ESCALATE and stay there', () => {
    let strategy = new StrategyState()
    const seen: StrategyType[] = []
    for (let i = 0; i < 6; i++) {
      strategy = replan([task('t', { status: 'FAILED' })], 't', { strategy }).newStrategyState
      seen.push(strategy.current_strategy)
    }
    expect(seen).toEqual(['TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'ESCALATE', 'ESCALATE'])
    expect(strategy.switch_count).toBe(6)
  })

  it('recorded weights reorder the ladder and the next strategy follows that order', () => {
    const store = new InMemoryExperienceStore()
    const weights: Array<[StrategyType, number]> = [['DIRECT_EDIT', -5], ['TRACE_EXEC', 5], ['ESCALATE', -5]]
    for (const [strategy, weight] of weights) store.setStrategyWeight(`${strategy}:tool_error`, weight)
    expect(buildStrategyOrdering('tool_error', store)).toEqual(
      ['TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'DIRECT_EDIT', 'ESCALATE'],
    )

    const fd = new FailureDiagnostics({ matched_pattern: { failure_class: 'tool_error', confidence: 0.1, matched_pattern: 'x' } })
    const result = replan([task('t', { status: 'FAILED' })], 't', { store, fd, strategy: new StrategyState({ current_strategy: 'TRACE_EXEC' }) })
    expect(result.newStrategyState.current_strategy).toBe('BROADER_SEARCH')
  })
})

describe('failure mode library', () => {
  const library = () => new FailureModeLibrary(
    [
      { id: 'weak', failure_class: 'WEAK', symptoms: ['circular', 'beta', 'gamma', 'delta'], pattern_description: 'd', strategy_affinity: 'MINIMAL_FIX' },
      { id: 'strong', failure_class: 'STRONG', symptoms: ['circular', 'cycle'], pattern_description: 'd', strategy_affinity: 'BROADER_SEARCH' },
    ],
    { E: 0.7 },
  )

  it('returns the entry with the best overlap, with its class, confidence and affinity', () => {
    expect(library().match(['circular dependency and cycle detected in task graph'])).toEqual({
      failure_class: 'STRONG', confidence: 1, matched_pattern: 'strong', strategy_affinity: 'BROADER_SEARCH',
    })
    expect(library().match(['nothing relevant here'])).toBeNull()
  })

  it('class priors, affinities, the matched pattern and the history survive a checkpoint', () => {
    const matched: MatchResult = { failure_class: 'E', confidence: 0.5, matched_pattern: 'e', strategy_affinity: 'TRACE_EXEC' }
    const fd = new FailureDiagnostics({ failure_mode_library: library(), matched_pattern: matched, failure_history: failures('E').failure_history })
    const restored = FailureDiagnostics.fromJSON(JSON.parse(JSON.stringify(fd.toJSON())))
    expect(restored.failure_mode_library.class_priors).toEqual({ E: 0.7 })
    expect(restored.failure_mode_library.getEntries()[0].strategy_affinity).toBe('MINIMAL_FIX')
    expect(restored.matched_pattern).toEqual(matched)
    expect(restored.failure_history[0].failure_class).toBe('E')
  })

  it('a certain match adds no block entry: blocks come from the diagnostics alone', () => {
    const diagnostics = new Diagnostics({ belief_health: { freshness: 0.05, consistency: 1, support: 1 } })
    const matched = new FailureDiagnostics({ matched_pattern: { failure_class: 'TEST', confidence: 1, matched_pattern: 'test', strategy_affinity: 'REIMPLEMENT' } })
    const withMatch = resolveControlState(diagnostics, new WorldModel(), matched)
    expect(withMatch.block_mask).toEqual(resolveControlState(diagnostics, new WorldModel(), new FailureDiagnostics()).block_mask)
    expect(withMatch.block_mask.map((b) => b.dimension)).toEqual(['belief_freshness'])
  })
})

describe('replanning scope', () => {
  it('a global replan builds a graph of pending tasks only', () => {
    const result = replan(
      [task('t0', { status: 'COMPLETE' }), task('t1', { status: 'FAILED' }), task('t2', { status: 'RUNNING' })], 't1',
      { caller: new CallerState({ success_criteria: ['criterion A', 'criterion B'] }), strategy: new StrategyState({ completion_history: Array(STALL_WINDOW).fill(0) }) },
    )
    expect(result.replanScope).toBe('GLOBAL')
    expect(result.newTaskGraph.tasks.map((t) => [t.description, t.status])).toEqual([['criterion A', 'PENDING'], ['criterion B', 'PENDING']])
  })

  it('a local replan re-queues dependents of the current task and leaves unrelated work alone', () => {
    const result = replan(
      [task('current', { status: 'RUNNING' }), task('dep', { status: 'RUNNING', depends_on: ['current'] }), task('unrelated', { status: 'COMPLETE' })],
      'current',
    )
    expect(result.replanScope).toBe('LOCAL')
    expect(result.newTaskGraph.getTask('dep')?.status).toBe('PENDING')
    expect(result.newTaskGraph.getTask('unrelated')?.status).toBe('COMPLETE')
  })
})

describe('context compression', () => {
  const compress = (used: number) => {
    const memory = new MemoryState({ token_budget: { total: 1000, used } })
    memory.compression_risk.compressed_structures = Array.from({ length: 13 }, (_, i) => ({ id: `s${i}`, description: '', token_count: 0 }))
    memory.compression_risk.pruned_regions = [{ id: 'r', description: '', token_count: 0, pruned_at: '' }]
    const wm = new WorldModel()
    wm.addBelief({ id: 'b', statement: 's', confidence: 0.8, derived_from: ['src'], recorded_at: new Date().toISOString() })
    wm.observations.push({ id: 'o', content: 'c', source: 't', recorded_at: '' })
    contextCompression(memory, wm, new BeliefDepGraph(), new DepGraphBudget(), new HypothesisSet(), new TaskGraph(), new Diagnostics(), new ControlState(), new CallerState())
    return { memory, wm }
  }

  it('runs from 90% of the token budget: the three oldest structures move out of the first ten', () => {
    expect(compress(899).memory.compression_risk.compressed_structures[0].id).toBe('s0')
    const ids = compress(900).memory.compression_risk.compressed_structures.map((s) => s.id)
    expect(ids).toEqual([...Array.from({ length: 10 }, (_, i) => `s${i + 3}`), 's0', 's1', 's2'])
  })

  it('records no region twice and never drops beliefs or observations', () => {
    const { memory, wm } = compress(950)
    expect(memory.compression_risk.pruned_regions.map((r) => r.id)).toEqual(['r'])
    expect([wm.beliefs.length, wm.observations.length]).toEqual([1, 1])
  })

  it('journal order: failures, then compressed older passes, then the newest passes verbatim; failures can be dropped', () => {
    const journal = (retainFailures: boolean) => {
      const memory = new MemoryState()
      memory.journal_retention_policy = { retain_failures_permanently: retainFailures, max_passing_verbatim: 10, compress_older_passing: true }
      memory.journal = [
        ...Array.from({ length: 30 }, (_, i) => ({ step: i, action_class: 'edit', outcome: 'completed', success: true, verbatim: 'v' })),
        ...Array.from({ length: 5 }, (_, i) => ({ step: 30 + i, action_class: 'edit', outcome: 'failed:x', success: false })),
      ]
      contextCompression(memory, new WorldModel(), new BeliefDepGraph(), new DepGraphBudget(), new HypothesisSet(), new TaskGraph(), new Diagnostics(), new ControlState(), new CallerState())
      return memory.journal
    }
    const kept = journal(true)
    expect(kept.map((e) => e.step)).toEqual([30, 31, 32, 33, 34, ...Array.from({ length: 30 }, (_, i) => i)])
    expect(kept.slice(5, 25).every((e) => e.verbatim === undefined)).toBe(true)
    expect(kept.slice(25).every((e) => e.verbatim === 'v')).toBe(true)
    expect(journal(false).every((e) => e.success)).toBe(true)
  })
})

describe('step budget warning', () => {
  it('from 80% of max_steps, verification feasibility is capped at the warning floor', async () => {
    const seen: Array<[number, number]> = []
    const tasks = Array.from({ length: 5 }, (_, i) => task(`t${i}`, { depends_on: i ? [`t${i - 1}`] : [] }))
    await new HarnessRuntime().run('five steps', ['done'], {
      initialTasks: tasks,
      max_steps: 5,
      toolExecutors: { default: () => 'ok' },
      onCheckpoint: async (cp) => { seen.push([cp.progress.stepsUsed, cp.runState.diagnostics.verification_health.feasibility]) },
    })
    const at = (step: number) => seen.filter(([s]) => s === step).at(-1)![1]
    expect(at(3)).toBeGreaterThan(BUDGET_WARNING_FLOOR)
    expect(at(4)).toBe(BUDGET_WARNING_FLOOR)
  })
})
