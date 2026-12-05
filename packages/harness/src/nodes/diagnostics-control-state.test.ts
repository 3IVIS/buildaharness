// Diagnostics dimensions, the control-state tiers' exact outputs, deadlock detection and the risk/confidence estimates.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { WorldModel, BeliefDepGraph } from '../state/world-model.js'
import { Diagnostics } from '../state/diagnostics.js'
import { HypothesisSet, type Hypothesis } from '../state/hypothesis-set.js'
import { TaskGraph, type Task } from '../state/task-graph.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { ControlState, riskSummary } from '../state/control-state.js'
import { computeElevationFactor } from '../generation-id.js'
import { updateDiagnostics } from './update-diagnostics.js'
import { resolveControlState, RECOVERY_ACTION_DEPENDENCIES } from './resolve-control-state.js'
import { actionGate, postExecGate } from './policy-gates.js'

const healthy = () => new Diagnostics({
  coverage_health: { symptom_coverage: 1, explanation_coverage: 1 },
})
const resolve = (d: Diagnostics, wm = new WorldModel()) => resolveControlState(d, wm, new FailureDiagnostics())
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, description: id, status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 0, assigned_strategy: null, ...over,
})
const systemBreaking = () => new WorldModel({
  contradictions: [{ id: 'c1', type: 'pairwise', severity: 'SYSTEM_BREAKING', scope: 'global', description: '', involved_belief_ids: [] }],
})

describe('Diagnostics', () => {
  it('every sub-dimension of a fresh object is within [0, 1]', () => {
    const d = new Diagnostics()
    const values = [d.belief_health, d.coverage_health, d.verification_health, d.execution_health].flatMap((v) => Object.values(v))
    expect(values).toHaveLength(10)
    for (const v of values) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
  })

  it('survives a checkpoint round trip', () => {
    const data = {
      belief_health: { freshness: 0.7, consistency: 0.8, support: 0.9 },
      coverage_health: { symptom_coverage: 0.6, explanation_coverage: 0.75 },
      verification_health: { strength: 0.5, feasibility: 0.85 },
      execution_health: { progress_rate: 0.9, failure_recurrence: 0.1, oscillation_score: 0.05 },
      dep_class_gap_annotation: 'gap in class X',
    }
    const restored = Diagnostics.fromJSON(JSON.parse(JSON.stringify(new Diagnostics(data).toJSON())))
    expect(restored).toMatchObject(data)
  })

  it('updateDiagnostics derives freshness, support, coverage, failure recurrence and the class gap note', () => {
    const wm = new WorldModel()
    for (const [id, reliability] of [['a', 'HIGH'], ['b', 'LOW'], ['c', '']]) {
      wm.beliefs.push({ id, statement: id, confidence: 0.9, derived_from: ['s'], reliability: reliability || undefined, recorded_at: '' })
    }
    wm.stale_flags = { a: true }
    const hyp = (id: string, source: string): Hypothesis => ({
      id, explanation: 'e', confidence: 0.5, predicted_observations: [], discriminating_evidence: [], generation_sources: [source], diversity_score: 0,
    })
    const fd = new FailureDiagnostics({
      failure_history: Array.from({ length: 5 }, (_, i) => ({ id: `f${i}`, timestamp: '', failure_class: 'x', description: '', context: {} })),
    })
    const d = new Diagnostics()

    updateDiagnostics(
      wm, new HypothesisSet({ active: [hyp('h1', 'symptom_inference'), hyp('h2', 'analogy')] }),
      new TaskGraph({ tasks: [task('x', { abstraction_level: 0 }), task('y', { abstraction_level: 3 })] }),
      fd, new BeliefDepGraph(), d,
    )

    expect(d.belief_health.freshness).toBeCloseTo(2 / 3)
    expect(d.belief_health.support).toBeCloseTo((1 + 0 + 0.5) / 3)
    expect(d.coverage_health.symptom_coverage).toBe(1)
    expect(d.coverage_health.explanation_coverage).toBeCloseTo(1)
    expect(d.execution_health.failure_recurrence).toBeCloseTo(0.5)
    expect(d.dep_class_gap_annotation).toBe('Abstraction class gaps detected: gap between level 0 and 3')
  })
})

describe('resolveControlState — exact outputs', () => {
  it('a system-breaking contradiction denies, enters recovery and returns before the coverage tier', () => {
    const d = healthy()
    d.coverage_health.symptom_coverage = 0.3
    const cs = resolve(d, systemBreaking())
    expect(cs.permission).toBe('DENY')
    expect(cs.execution_mode).toBe('RECOVERY')
    expect(cs.escalation).toBe('SYSTEM_BREAKING')
    expect(cs.block_mask.map((b) => b.dimension)).toEqual(['world_model_integrity'])
    expect(cs.notes.filter((n) => n.startsWith('Coverage gap'))).toEqual([])
  })

  it('a coverage gap stays ALLOW, turns cautious and says which gap', () => {
    const d = healthy()
    d.coverage_health = { symptom_coverage: 0.3, explanation_coverage: 0.35 }
    const cs = resolve(d)
    expect(cs.permission).toBe('ALLOW')
    expect(cs.execution_mode).toBe('CAUTIOUS')
    expect(cs.block_mask).toEqual([])
    expect(cs.notes).toEqual([
      'Coverage gap in symptom_coverage (0.300): exploration actions allowed',
      'Coverage gap in explanation_coverage (0.350): exploration actions allowed',
    ])
  })

  it('elevation is larger the further a dimension is below the caution threshold', () => {
    expect(computeElevationFactor([0.05])).toBeGreaterThan(computeElevationFactor([0.35]))
    expect(computeElevationFactor([0.35])).toBeGreaterThan(0)
  })

  it('writes the class gap note in the canonical form, last, and writes none for an empty annotation', () => {
    const d = healthy()
    d.dep_class_gap_annotation = 'class A missing'
    const cs = resolve(d)
    expect(cs.notes.at(-1)).toBe('dep_class_gap: class A missing')
    expect(cs.execution_mode).toBe('NORMAL')
    expect(resolve(healthy()).notes).toEqual([])
  })
})

describe('deadlock between recovery actions', () => {
  // The shipped dependency table has no cycle among the sub-dimensions, so a cycle is put into it for the test.
  let saved: Record<string, string[]>
  beforeEach(() => { saved = { ...RECOVERY_ACTION_DEPENDENCIES } })
  afterEach(() => { Object.assign(RECOVERY_ACTION_DEPENDENCIES, saved) })

  it('two blocked dimensions that each need the other escalate to a human', () => {
    RECOVERY_ACTION_DEPENDENCIES['verification_pass'] = ['belief_consistency']
    const d = healthy()
    d.belief_health.consistency = 0.05
    d.verification_health.strength = 0.05
    const cs = resolve(d)
    expect(cs.permission).toBe('DENY')
    expect(cs.escalation).toBe('HUMAN_REQUIRED')
    expect(cs.escalation_reason).toBe('HUMAN_REQUIRED')
  })

  it('finds a three-way cycle', () => {
    RECOVERY_ACTION_DEPENDENCIES['belief_refresh'] = ['belief_support']
    RECOVERY_ACTION_DEPENDENCIES['support_augment'] = ['verification_strength']
    RECOVERY_ACTION_DEPENDENCIES['verification_pass'] = ['belief_freshness']
    const d = healthy()
    d.belief_health.freshness = 0.05
    d.belief_health.support = 0.05
    d.verification_health.strength = 0.05
    expect(resolve(d).escalation_reason).toBe('HUMAN_REQUIRED')
  })

  it('the shipped table does not call those same blocks a deadlock', () => {
    const d = healthy()
    d.belief_health.consistency = 0.05
    d.verification_health.strength = 0.05
    expect(resolve(d).escalation_reason).toBeNull()
  })
})

describe('risk and confidence estimates', () => {
  it('healthy diagnostics give risk 0 and confidence 1', () => {
    const cs = resolve(healthy())
    expect(cs.risk_estimate).toBeCloseTo(0)
    expect(cs.confidence_estimate).toBeCloseTo(1)
  })

  it('degrading only the operational dimensions raises risk and leaves confidence', () => {
    const d = healthy()
    d.verification_health = { strength: 0.5, feasibility: 0.5 }
    d.execution_health.progress_rate = 0.5
    const cs = resolve(d)
    expect(cs.risk_estimate).toBeGreaterThan(0)
    expect(cs.confidence_estimate).toBeCloseTo(1)
  })

  it('degrading only the epistemic dimensions lowers confidence and leaves risk', () => {
    const d = healthy()
    d.belief_health = { freshness: 0.5, consistency: 0.5, support: 1 }
    d.coverage_health.symptom_coverage = 0.5
    const cs = resolve(d)
    expect(cs.confidence_estimate).toBeLessThan(1)
    expect(cs.risk_estimate).toBeCloseTo(0)
  })

  it('are computed on a tier-1 exit too', () => {
    const d = healthy()
    d.verification_health.strength = 0.5
    d.belief_health.freshness = 0.5
    const cs = resolve(d, systemBreaking())
    expect(cs.permission).toBe('DENY')
    expect(cs.risk_estimate).toBeGreaterThan(0)
    expect(cs.confidence_estimate).toBeLessThan(1)
  })

  it('riskSummary reads DENY as BLOCKED whatever the mode', () => {
    const summary = (permission: 'ALLOW' | 'DENY', execution_mode: 'NORMAL' | 'CAUTIOUS' | 'RECOVERY') =>
      riskSummary(new ControlState({ permission, execution_mode }))
    expect(summary('DENY', 'RECOVERY')).toBe('BLOCKED')
    expect(summary('DENY', 'NORMAL')).toBe('BLOCKED')
    expect(summary('ALLOW', 'CAUTIOUS')).toBe('CAUTIOUS')
    expect(summary('ALLOW', 'NORMAL')).toBe('NORMAL')
  })
})

describe('gates', () => {
  it('actionGate blocks a DENY with no escalation', () => {
    const wm = new WorldModel({ generation_id: 1 })
    expect(actionGate({}, new ControlState({ generation_id: 1, permission: 'DENY' }), wm)).toBe('BLOCK')
  })

  it('postExecGate refuses a control state one increment behind when it cannot re-resolve', () => {
    const wm = new WorldModel({ generation_id: 1 })
    const cs = new ControlState({ generation_id: 1 })
    wm.incrementGenerationId()
    expect(() => postExecGate({ result: 'ok' }, { has_critical_failure: false }, cs, wm)).toThrow('stale')
  })

})
