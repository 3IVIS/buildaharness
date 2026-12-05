// The architectural invariants of the harness. This file is a gate: a change that breaks one of these is not acceptable
// without a decision to change the invariant. Where possible they are checked on observable behaviour.
//
//   INV-01  no belief without a derived_from chain
//   INV-02  diagnostic values stay in [0, 1]
//   INV-03  the world model version only moves forward, and staleness follows it
//   INV-04  mutually blocking recovery actions escalate to a human
//   INV-05  a system-breaking contradiction is recorded, never thrown
//   INV-06  the control state alone decides whether an action passes
//   INV-07  the dependency class gap is advisory only
//   INV-08  the failure mode library is read, never written, by what consults it
//   INV-09  the adversarial prior does not outlive the reviewer pass
//   INV-10  an absent experience store changes nothing
//   INV-11  every sub-dimension reaching the resolver has provenance, which only annotates
//   INV-20  a supervisor directive applies once
//   INV-21  the supervisor does not touch the control state or the world model
//   INV-22  the supervisor is consulted only on a stall
//   INV-23..25  the investigation sub-agent: see investigation.test.ts
//   INV-16 (agent memory): see packages/aielia/src/memory-inv16.test.ts
import { describe, it, expect } from 'vitest'
import { WorldModel, BeliefDepGraph, DepGraphBudget, type Belief } from './state/world-model.js'
import { ControlState } from './state/control-state.js'
import { Diagnostics } from './state/diagnostics.js'
import { TaskGraph, type Task } from './state/task-graph.js'
import { HypothesisSet } from './state/hypothesis-set.js'
import { EvidenceStore } from './state/evidence-store.js'
import { MemoryState } from './state/memory-state.js'
import { FailureDiagnostics, FailureModeLibrary, DEFAULT_FAILURE_MODE_ENTRIES } from './state/failure-diagnostics.js'
import { UnavailableExperienceStore } from './state/experience-store.js'
import { normalise, assertNormalised, DimensionType, NormalisationError } from './normalise.js'
import { _maybeResolve, StalenessError } from './generation-id.js'
import { resolveControlState, RECOVERY_ACTION_DEPENDENCIES } from './nodes/resolve-control-state.js'
import { detectContradictions } from './nodes/detect-contradictions.js'
import { actionGate } from './nodes/policy-gates.js'
import { generateUpdateHypotheses } from './nodes/generate-update-hypotheses.js'
import { reviewerPass } from './nodes/reviewer-pass.js'
import { initializeHarness } from './nodes/initialize.js'
import { updateWorldModel } from './nodes/update-world-model.js'
import { HarnessRuntime, type HarnessRunOptions } from './harness-runtime.js'
import type { HarnessCheckpoint } from './harness-checkpoint.js'
import type { ToolExecutorContext } from './nodes/execute.js'
import type { SupervisorDirectiveData } from './supervisor.js'

function lexically<T>(fn: () => T): T {
  const saved = process.env.HARNESS_LEXICAL_MODE
  process.env.HARNESS_LEXICAL_MODE = 'enabled'
  try {
    return fn()
  } finally {
    if (saved === undefined) delete process.env.HARNESS_LEXICAL_MODE
    else process.env.HARNESS_LEXICAL_MODE = saved
  }
}

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, description: `Task ${id}`, status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 1, assigned_strategy: null, ...over,
})
const belief = (id: string, statement: string, confidence = 0.8): Belief => ({
  id, statement, confidence, derived_from: [`obs-${id}`], recorded_at: new Date().toISOString(),
})
const worldModel = () => new WorldModel({ beliefs: [belief('b0', 'belief 0'), belief('b1', 'belief 1')] })

/** Runs the harness and returns a copy of every checkpoint it wrote. A halt is an accepted end. */
async function checkpoints(options: Partial<HarnessRunOptions> = {}) {
  const written: HarnessCheckpoint[] = []
  let status = 'halted'
  try {
    const outcome = await new HarnessRuntime().run('objective', ['produce the answer'], {
      initialTasks: [task('t1'), task('t2', { depends_on: ['t1'] }), task('t3', { depends_on: ['t2'] })],
      max_steps: 12,
      toolExecutors: { default: () => 'done' },
      factExtractor: () => [{ statement: 'the user likes tea', isNew: true }],
      onCheckpoint: async (cp) => { written.push(JSON.parse(JSON.stringify(cp)) as HarnessCheckpoint) },
      ...options,
    })
    status = outcome.status
  } catch (error) {
    if ((error as Error).name !== 'EscalationHalt') throw error
  }
  return { written, status }
}

/** One task that fails once with a recurring failure on record, so the first failure is already a stall. */
function stallOnce(): (context: ToolExecutorContext) => unknown {
  let calls = 0
  return (context) => {
    calls++
    if (calls > 1) return 'recovered'
    for (let i = 0; i < 3; i++) {
      context.failureDiagnostics?.failure_history.push({ id: `f${i}`, timestamp: '', failure_class: 'injected', description: '', context: {} })
    }
    return { __harnessExecutionStatus: 'failed', error: 'injected' }
  }
}
const supervised = (directive: Partial<SupervisorDirectiveData>, toolFn = stallOnce()) =>
  checkpoints({ initialTasks: [task('respond')], toolExecutors: { default: toolFn }, supervisorDecider: async () => directive })

describe('INV-01 observation-conclusion separation', () => {
  it('a belief without a derivation chain is refused, on both ways in', () => {
    const wm = new WorldModel()
    expect(() => wm.addBelief({ id: 'b', statement: 's', confidence: 1, derived_from: [], recorded_at: '' })).toThrow('derived_from')
    expect(() => updateWorldModel(
      { id: 'e', obs: 'x', reliability: 'HIGH', source: 's', evidence_type: 'INFERENCE', freshness: '' }, wm, new Diagnostics(),
    )).toThrow('derived_from')
    expect(wm.beliefs).toEqual([])
  })

  it('every belief a run writes has one', async () => {
    const { written } = await checkpoints()
    const beliefs = written.at(-1)!.runState.worldModel.beliefs
    expect(beliefs.length).toBeGreaterThan(0)
    for (const b of beliefs) expect(b.derived_from.length).toBeGreaterThan(0)
  })
})

describe('INV-02 normalisation contract', () => {
  it('normalise clamps and assertNormalised refuses what is out of range', () => {
    expect([-0.5, 0, 0.5, 1, 1.5].map((v) => normalise(v, DimensionType.ratio))).toEqual([0, 0, 0.5, 1, 1])
    expect(() => assertNormalised(1.5, 'x')).toThrow(NormalisationError)
    expect(() => assertNormalised(-0.1, 'x')).toThrow(NormalisationError)
    expect(() => assertNormalised(0.75, 'x')).not.toThrow()
  })

  it('the resolver refuses an out-of-range sub-dimension', () => {
    const d = new Diagnostics({ execution_health: { progress_rate: 1.2, failure_recurrence: 0, oscillation_score: 0 } })
    expect(() => resolveControlState(d, new WorldModel(), new FailureDiagnostics())).toThrow(NormalisationError)
  })
})

describe('INV-03 world model version', () => {
  it('never goes back during a run, and does advance', async () => {
    const versions = (await checkpoints()).written.map((cp) => cp.runState.worldModel.generation_id)
    expect(versions.length).toBeGreaterThan(1)
    expect(versions).toEqual([...versions].sort((a, b) => a - b))
    expect(versions.at(-1)!).toBeGreaterThan(versions[0])
  })

  it('a pinned control state is stale exactly once the world model has moved on', () => {
    const wm = worldModel()
    const pinned = new ControlState({ generation_id: wm.generation_id })
    expect(() => _maybeResolve(pinned, wm)).not.toThrow()
    wm.incrementGenerationId()
    expect(() => _maybeResolve(pinned, wm)).toThrow(StalenessError)
    expect(() => _maybeResolve(new ControlState({ generation_id: wm.generation_id }), wm)).not.toThrow()
  })
})

describe('INV-04 deadlock', () => {
  it('a cycle among blocked recovery actions asks for a human; nothing blocked does not', () => {
    const saved = RECOVERY_ACTION_DEPENDENCIES['verification_pass']
    RECOVERY_ACTION_DEPENDENCIES['verification_pass'] = ['belief_consistency']
    try {
      const d = new Diagnostics({
        belief_health: { freshness: 1, consistency: 0.05, support: 1 },
        verification_health: { strength: 0.05, feasibility: 1 },
      })
      expect(resolveControlState(d, new WorldModel(), new FailureDiagnostics()).escalation).toBe('HUMAN_REQUIRED')
      expect(resolveControlState(new Diagnostics(), new WorldModel(), new FailureDiagnostics()).escalation).toBe('NONE')
    } finally {
      RECOVERY_ACTION_DEPENDENCIES['verification_pass'] = saved
    }
  })
})

describe('INV-05 system-breaking contradictions', () => {
  it('are recorded in contradictions[] and nothing is thrown', () => {
    lexically(() => {
      const wm = new WorldModel({ beliefs: [belief('b1', 'the deployment was a success', 1), belief('b2', 'the deployment was a failure', 1)] })
      const hypotheses = new HypothesisSet({
        active: [{ id: 'h', explanation: '', confidence: 0.9, predicted_observations: [], discriminating_evidence: ['b1', 'b2'], generation_sources: [], diversity_score: 0 }],
      })
      expect(() => detectContradictions(wm, new EvidenceStore(), hypotheses)).not.toThrow()
      expect(wm.contradictions.map((c) => c.severity)).toEqual(['SYSTEM_BREAKING'])
    })
  })
})

describe('INV-06 the control state is the control input', () => {
  it('DENY blocks and ALLOW passes, whatever the world model holds', () => {
    const wm = worldModel()
    expect(actionGate({}, new ControlState({ permission: 'DENY' }), wm)).toBe('BLOCK')
    expect(actionGate({}, new ControlState({ permission: 'ALLOW' }), wm)).toBe('PASS')
  })
})

describe('INV-07 dependency class gap', () => {
  it('adds a note and changes nothing else', () => {
    const resolve = (annotation: string) => {
      const d = new Diagnostics({ coverage_health: { symptom_coverage: 1, explanation_coverage: 1 }, dep_class_gap_annotation: annotation })
      return resolveControlState(d, new WorldModel(), new FailureDiagnostics()).toJSON()
    }
    const without = resolve('')
    const withGap = resolve('gap between level 0 and 3')
    expect(withGap.notes).toEqual([...without.notes, 'dep_class_gap: gap between level 0 and 3'])
    expect({ ...withGap, notes: [] }).toEqual({ ...without, notes: [] })
  })
})

describe('INV-08 failure mode library', () => {
  it('feeds hypothesis generation without being changed by it or by matching', () => {
    lexically(() => {
      const wm = worldModel()
      const diagnostics = new FailureDiagnostics({ failure_mode_library: new FailureModeLibrary(DEFAULT_FAILURE_MODE_ENTRIES) })
      const before = JSON.stringify({ wm: wm.toJSON(), diagnostics: diagnostics.toJSON() })
      const hypotheses = new HypothesisSet()
      generateUpdateHypotheses(wm, new EvidenceStore(), hypotheses, diagnostics, new MemoryState())
      expect(hypotheses.active.some((h) => h.generation_sources.includes('failure_mode_library'))).toBe(true)
      expect(diagnostics.failure_mode_library.match(['circular dependency'])).not.toBeNull()
      expect(JSON.stringify({ wm: wm.toJSON(), diagnostics: diagnostics.toJSON() })).toBe(before)
    })
  })
})

describe('INV-09 adversarial prior', () => {
  it('leaves nothing behind in the result or the world model', async () => {
    const wm = worldModel()
    const before = JSON.stringify(wm.toJSON())
    const result = await reviewerPass(
      wm, ['belief 0'], new FailureDiagnostics(), new BeliefDepGraph(), new DepGraphBudget(), new HypothesisSet(),
      new TaskGraph({ tasks: [task('t1', { status: 'RUNNING' })] }), new Diagnostics(), new EvidenceStore(), { reopenedTaskIds: [] },
    )
    expect(Object.keys(result).sort()).toEqual(
      ['adversarial_findings', 'implementer_findings', 'pending_verdict', 'reopened_task_ids', 'reviewer_findings'],
    )
    expect(JSON.stringify(wm.toJSON())).toBe(before)
  })
})

/** Says it is unavailable but would hand out data if asked, so anything that reads it without checking shows. */
class UnavailableButFull extends UnavailableExperienceStore {
  override getStrategyWeights() { return { 'REIMPLEMENT:injected': 5 } }
  override getClassPriors() { return { injected: 0.9 } }
}

describe('INV-10 experience store absent', () => {
  it('a run without a store and one with an unavailable store do the same things', async () => {
    const shape = ({ written, status }: Awaited<ReturnType<typeof checkpoints>>) => ({
      status,
      order: written.at(-1)!.progress.nodeExecutionOrder,
      tasks: written.at(-1)!.runState.taskGraph.tasks.map((t) => [t.id, t.status]),
      strategy: written.at(-1)!.runState.strategyState,
      experience: written.at(-1)!.runState.experienceStore.strategy_weights,
    })
    const absent = shape(await checkpoints())
    expect(shape(await checkpoints({ experienceStore: new UnavailableButFull() }))).toEqual(absent)
    expect(absent.status).toBe('complete')
  })
})

describe('INV-11 diagnostic provenance', () => {
  it('every sub-dimension has an entry once resolved, and a model-derived one only adds a note', () => {
    const resolve = (flagged: boolean) => {
      const d = new Diagnostics({ belief_health: { freshness: 1, consistency: 1, support: 0.05 } })
      expect(d.provenance).toEqual({})
      if (flagged) d.provenance['belief_support'] = { source: 'model', calibrated: false, evidence_ids: [] }
      const cs = resolveControlState(d, new WorldModel(), new FailureDiagnostics())
      expect(Object.keys(d.provenance)).toHaveLength(10)
      return cs
    }
    const plain = resolve(false)
    const model = resolve(true)
    expect(plain.permission).toBe('DENY')
    expect([model.permission, model.execution_mode, model.block_mask]).toEqual([plain.permission, plain.execution_mode, plain.block_mask])
    expect(model.notes).toHaveLength(plain.notes.length + 1)
  })
})

describe('INV-20..22 trajectory supervisor', () => {
  it('INV-20: a redirect asked for once is applied once', async () => {
    let asked = 0
    let calls = 0
    const stall = stallOnce()
    const { written } = await checkpoints({
      initialTasks: [task('respond')],
      toolExecutors: { default: (c) => (++calls <= 3 ? (calls === 1 ? stall(c) : { __harnessExecutionStatus: 'failed', error: 'again' }) : 'ok') },
      supervisorDecider: async () => (asked++ === 0
        ? { action: 'REDIRECT_STRATEGY', rationale: 'x', strategy_hint: 'BROADER_SEARCH' }
        : { action: 'CONTINUE', rationale: 'y' }),
    })
    const strategy = written.at(-1)!.runState.strategyState
    expect(strategy.switch_triggers.filter((t) => t.startsWith('supervisor:REDIRECT_STRATEGY'))).toHaveLength(1)
    expect(calls).toBeGreaterThan(1)
  })

  it('INV-21: a directive changes the strategy, not the control state or the world model', async () => {
    const first = async (directive: Partial<SupervisorDirectiveData>) => {
      const { written } = await supervised(directive)
      const { controlState, worldModel: wm, strategyState } = written.find((cp) => cp.runState.strategyState.switch_count > 0)!.runState
      return {
        strategy: strategyState.current_strategy,
        control: [controlState.permission, controlState.execution_mode, controlState.block_mask],
        beliefs: wm.beliefs.map((b) => [b.statement, b.confidence]),
        observations: wm.observations.map((o) => o.content),
        contradictions: wm.contradictions.length,
      }
    }
    const { strategy: redirected, ...withDirective } = await first({ action: 'REDIRECT_STRATEGY', rationale: 'x', strategy_hint: 'REIMPLEMENT' })
    const { strategy: plain, ...without } = await first({ action: 'CONTINUE', rationale: 'x' })
    expect(redirected).toBe('REIMPLEMENT')
    expect(plain).not.toBe('REIMPLEMENT')
    expect(withDirective).toEqual(without)
  })

  it.each([
    ['succeeds', () => () => 'done'],
    ['has a single failure that is not a stall', () => { let n = 0; return () => (n++ ? 'done' : { __harnessExecutionStatus: 'failed', error: 'once' }) }],
  ])('INV-22: a run that %s never asks the supervisor', async (_name, executor) => {
    let asked = 0
    const { written } = await checkpoints({
      toolExecutors: { default: executor() },
      supervisorDecider: async () => { asked++; return { action: 'REDIRECT_STRATEGY', rationale: 'x', strategy_hint: 'REIMPLEMENT' } },
    })
    expect(asked).toBe(0)
    expect(written.at(-1)!.runState.strategyState.switch_triggers.filter((t) => t.startsWith('supervisor:'))).toEqual([])
  })
})

describe('a seeded plan does not bypass the decomposition gate', () => {
  it('the process concept tasks are seeded before validation, and the gate is still decided', () => {
    const result = initializeHarness('objective', { processConceptId: 'debug_test_failure' })
    expect(result.taskGraph.tasks.length).toBeGreaterThan(0)
    expect(result.valid).toBe(true)
    expect(result.decompositionGate).toBe(result.controlState.permission !== 'DENY')
    expect(result.controlState.generation_id).toBe(result.worldModel.generation_id)
  })
})
