// What warmStart may and may not change, depending on what the experience store has to offer.
import { describe, it, expect } from 'vitest'
import { InMemoryExperienceStore, UnavailableExperienceStore, type ExperienceStore } from '../state/experience-store.js'
import { StrategyState } from '../state/strategy-state.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { DepGraphBudget } from '../state/world-model.js'
import { TaskGraph } from '../state/task-graph.js'
import { warmStart } from './warm-start.js'
import { buildStrategyOrdering } from './rollback-replan.js'
import { learnFromJournal, journalEntryFor } from '../experience-learning.js'

function warm(store: ExperienceStore) {
  const strategy = new StrategyState()
  const diagnostics = new FailureDiagnostics()
  const budget = new DepGraphBudget()
  const graph = new TaskGraph()
  warmStart(store, strategy, diagnostics, budget, graph)
  return { strategy: strategy.toJSON(), priors: diagnostics.failure_mode_library.class_priors, budget: budget.toJSON(), tasks: graph.tasks }
}
const untouched = {
  strategy: new StrategyState().toJSON(), priors: {}, budget: new DepGraphBudget().toJSON(), tasks: [],
}

describe('warmStart', () => {
  it('an unavailable store changes no strategy state, prior, decay rate or task', () => {
    expect(warm(new UnavailableExperienceStore())).toEqual(untouched)
  })

  it('loads weights and class priors, and slows the decay of the dependency graph', () => {
    const store = new InMemoryExperienceStore()
    store.setStrategyWeight('TRACE_EXEC:syntax_error', 0.8)
    store.setClassPrior('syntax_error', 0.6)
    const result = warm(store)
    expect(result.strategy.prior_strategy_weights['TRACE_EXEC']).toBeCloseTo(1 / 6 + 0.8)
    expect(result.strategy.recovery_strategy_order[0]).toBe('TRACE_EXEC')
    expect(result.priors).toEqual({ syntax_error: 0.6 })
    expect(result.budget.confidence_decay_rate).toBeCloseTo(0.05 * (1 - 0.8 / 100), 6)
  })

  it('evidence that has not been promoted has no influence at all on the weights', () => {
    const store = new InMemoryExperienceStore()
    const journal = [
      journalEntryFor({ step: 0, strategy: 'DIRECT_EDIT', success: false, failureClass: 'syntax_error' }),
      journalEntryFor({ step: 1, strategy: 'TRACE_EXEC', success: true }),
    ]
    learnFromJournal(journal, store, { rule: 'sample', runId: 'r1' })
    // The attempt is recorded ...
    expect(store.getStrategyEvidence()['TRACE_EXEC:syntax_error'].attempts).toBe(1)
    // ... but nothing a run reads from it differs from an empty store. (Class priors are not subject to promotion.)
    const result = warm(store)
    expect({ strategy: result.strategy, budget: result.budget, tasks: result.tasks })
      .toEqual({ strategy: untouched.strategy, budget: untouched.budget, tasks: [] })
    expect(buildStrategyOrdering('syntax_error', store)).toEqual(buildStrategyOrdering('syntax_error', new InMemoryExperienceStore()))
  })

  it('with real data, the ordering for a class puts what worked first and what failed last', () => {
    const store = new InMemoryExperienceStore()
    const rates = { DIRECT_EDIT: 0, TRACE_EXEC: 1, BROADER_SEARCH: 0.5, REIMPLEMENT: 0.5, MINIMAL_FIX: 0.5, ESCALATE: 0.5 }
    for (const [strategy, rate] of Object.entries(rates)) store.setStrategyWeight(`${strategy}:import_error`, rate)
    const ordering = buildStrategyOrdering('import_error', store)
    expect(ordering[0]).toBe('TRACE_EXEC')
    expect(ordering.at(-1)).toBe('DIRECT_EDIT')
    expect(buildStrategyOrdering('another_class', store)[0]).toBe('DIRECT_EDIT')
  })
})
