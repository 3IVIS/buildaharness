// End-to-end scenarios not covered by a single node's tests.
import { describe, it, expect } from 'vitest'
import { Diagnostics } from './state/diagnostics.js'
import { WorldModel } from './state/world-model.js'
import { ControlState } from './state/control-state.js'
import { TaskGraph } from './state/task-graph.js'
import { FailureDiagnostics } from './state/failure-diagnostics.js'
import { EvidenceStore } from './state/evidence-store.js'
import { HypothesisSet } from './state/hypothesis-set.js'
import { resolveControlState } from './nodes/resolve-control-state.js'
import { reconcileParallelBranches } from './nodes/parallel-merge.js'
import { HarnessRuntime } from './harness-runtime.js'

describe('harness scenarios', () => {
  it('a healthy single task runs once and completes without escalating', async () => {
    let executed = 0
    const outcome = await new HarnessRuntime().run('primary objective', ['primary task done'], {
      initialTasks: [{ id: 't1', description: 'primary task', status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [], abstraction_level: 0, assigned_strategy: null }],
      max_steps: 5,
      toolExecutors: { default: () => { executed++; return 'done' } },
    })
    expect(outcome.status).toBe('complete')
    expect(executed).toBe(1)
    if (outcome.status === 'complete') expect(outcome.result.finalResult).toBe('done')
  })

  it('with every dimension at its worst, the control state denies and blocks every dimension', () => {
    const diagnostics = new Diagnostics({
      belief_health: { freshness: 0, consistency: 0, support: 0 },
      coverage_health: { symptom_coverage: 0, explanation_coverage: 0 },
      verification_health: { strength: 0, feasibility: 0 },
      execution_health: { progress_rate: 0, failure_recurrence: 1, oscillation_score: 1 },
    })
    const cs = resolveControlState(diagnostics, new WorldModel(), new FailureDiagnostics())
    expect(cs.permission).toBe('DENY')
    expect(cs.execution_mode).toBe('RECOVERY')
    expect(cs.block_mask).toHaveLength(10)
  })

  it('merging two branches keeps the observations and beliefs of both', () => {
    const branch = (id: string) => ({
      worldModel: new WorldModel({
        observations: [{ id: `obs-${id}`, content: id, source: 't', recorded_at: '' }],
        beliefs: [{ id: `b-${id}`, statement: id, confidence: 0.8, derived_from: [`obs-${id}`], recorded_at: '' }],
      }),
      controlState: new ControlState(),
    })
    const { worldModel } = reconcileParallelBranches(
      [branch('a'), branch('b')], new TaskGraph(), new Diagnostics(), new FailureDiagnostics(), new EvidenceStore(), new HypothesisSet(),
      (d, wm, fd) => resolveControlState(d, wm, fd),
    )
    expect(worldModel.observations.map((o) => o.id)).toEqual(['obs-a', 'obs-b'])
    expect(worldModel.beliefs.map((b) => b.id)).toEqual(['b-a', 'b-b'])
  })
})
