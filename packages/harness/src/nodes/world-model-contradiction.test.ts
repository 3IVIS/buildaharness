// Belief health, the dependency graph, contradiction resolution and what the staleness sweep leaves alone.
import { describe, it, expect } from 'vitest'
import { WorldModel, BeliefDepGraph, DepGraphBudget, type Belief } from '../state/world-model.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { Diagnostics } from '../state/diagnostics.js'
import { MemoryState } from '../state/memory-state.js'
import { TaskGraph } from '../state/task-graph.js'
import { ControlState } from '../state/control-state.js'
import { CallerState } from '../state/caller-state.js'
import { updateWorldModel, recomputeBeliefHealth, propagateBeliefs } from './update-world-model.js'
import { recordExternalContradiction } from './detect-contradictions.js'
import { contextCompression } from './context-compression.js'

const belief = (id: string, statement: string, confidence = 0.8): Belief => ({
  id, statement, confidence, derived_from: ['o1'], recorded_at: new Date().toISOString(),
})

describe('updateWorldModel', () => {
  it('records an observation and its pruned region, then an inference as a belief, bumping the generation each time', () => {
    const wm = new WorldModel()
    const d = new Diagnostics()
    updateWorldModel({ id: 'e1', obs: 'saw x', reliability: 'HIGH', source: 'grep', evidence_type: 'OBSERVATION', freshness: '' }, wm, d, undefined, 'src/', true)
    expect(wm.observations.map((o) => o.id)).toEqual(['e1'])
    expect(wm.completeness_flags).toEqual({ 'src/': false })
    expect(wm.generation_id).toBe(1)

    updateWorldModel(
      { id: 'e2', obs: 'x means y', reliability: 'MEDIUM', source: 'grep', evidence_type: 'INFERENCE', freshness: '' },
      wm, d, { id: 'b', derived_from: ['e1'] },
    )
    expect(wm.beliefs.map((b) => [b.id, b.confidence])).toEqual([['b', 0.5]])
    expect(d.belief_health.support).toBeCloseTo(0.5)
    expect(wm.generation_id).toBe(2)
  })

  it('consistency is 1 - contradictions/beliefs: 3 contradictions on 6 beliefs give 0.5', () => {
    // The case of adapter/tests/test_harness_p2.py::test_t03_consistency_decreases_with_contradictions
    const wm = new WorldModel()
    for (let i = 0; i < 6; i++) wm.beliefs.push(belief(`b${i}`, `belief ${i}`))
    const d = new Diagnostics()
    recomputeBeliefHealth(wm, d)
    expect(d.belief_health.consistency).toBe(1)
    for (let i = 0; i < 3; i++) {
      wm.contradictions.push({ id: `c${i}`, type: 'pairwise', severity: 'LOW', scope: 'local', description: '', involved_belief_ids: [] })
    }
    recomputeBeliefHealth(wm, d)
    expect(d.belief_health.consistency).toBeCloseTo(0.5)
  })

  it('belief health of an empty world model is full health', () => {
    const d = new Diagnostics({ belief_health: { freshness: 0.1, consistency: 0.1, support: 0.1 } })
    recomputeBeliefHealth(new WorldModel(), d)
    expect(d.belief_health).toEqual({ freshness: 1, consistency: 1, support: 1 })
  })
})

describe('belief dependency graph', () => {
  it('decay lowers every edge and never below zero', () => {
    const graph = new BeliefDepGraph({ derived_from_edges: [{ from: 'X', to: 'Y', confidence: 0.25, verified: false }] })
    const budget = new DepGraphBudget({ confidence_decay_rate: 0.1 })
    budget.applyDecay(graph)
    expect(graph.derived_from_edges[0].confidence).toBeCloseTo(0.15)
    for (let i = 0; i < 4; i++) budget.applyDecay(graph)
    expect(graph.derived_from_edges[0].confidence).toBe(0)
  })

  it('unverified_edge_ratio is the share of unverified edges', () => {
    const graph = new BeliefDepGraph({
      derived_from_edges: [
        { from: 'A', to: 'B', confidence: 0.8, verified: true },
        { from: 'C', to: 'D', confidence: 0.9, verified: false },
      ],
    })
    graph.recomputeUnverifiedEdgeRatio()
    expect(graph.unverified_edge_ratio).toBeCloseTo(0.5)
  })

  it('a budget breach widens the invalidation frontier by one hop per pass', () => {
    const graph = new BeliefDepGraph({
      derived_from_edges: [
        { from: 'A', to: 'B', confidence: 0, verified: false },
        { from: 'B', to: 'C', confidence: 0, verified: false },
      ],
      invalidation_frontier: ['A'],
    })
    propagateBeliefs(graph, new DepGraphBudget({ max_unverified_edge_ratio: 0.1 }), new WorldModel())
    expect(graph.invalidation_frontier).toEqual(['A', 'B'])
  })
})

describe('contradiction detection and resolution', () => {
  it('LOW severity lowers confidence by a tenth', () => {
    const wm = new WorldModel()
    wm.beliefs.push(belief('x', 'X is present', 0.8))
    recordExternalContradiction(wm, { beliefIds: ['x'], description: 'd', severity: 'LOW' })
    expect(wm.beliefs[0].confidence).toBeCloseTo(0.72)
  })

  it('HIGH severity marks the belief applied and puts it on the invalidation frontier without touching confidence', () => {
    const wm = new WorldModel()
    wm.beliefs.push(belief('y', 'component Y is running', 0.9), belief('z', 'unrelated', 0.9))
    const graph = new BeliefDepGraph()
    const recorded = recordExternalContradiction(wm, { beliefIds: ['y'], description: 'd', severity: 'HIGH' }, graph)!
    expect(graph.invalidation_frontier).toEqual(['y'])
    expect(wm.beliefs[0].applied_contradiction_ids).toEqual([recorded.id])
    expect(wm.beliefs[0].confidence).toBeCloseTo(0.9)
    expect(wm.beliefs[1].applied_contradiction_ids ?? []).toEqual([])
  })
})

describe('staleness sweep', () => {
  it('flags only the belief past the TTL, not a fresh one', () => {
    const wm = new WorldModel()
    wm.beliefs.push(
      { ...belief('old-b', 'something old', 0.7), recorded_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() },
      belief('fresh-b', 'something fresh', 0.7),
    )
    contextCompression(
      new MemoryState(), wm, new BeliefDepGraph(), new DepGraphBudget(), new HypothesisSet(), new TaskGraph(),
      new Diagnostics(), new ControlState(), new CallerState(),
    )
    expect(wm.stale_flags['old-b']).toBe(true)
    expect(wm.stale_flags['fresh-b']).toBeUndefined()
  })
})
