// Ported from adapter/tests/test_harness_semantic_hypotheses.py: the state rules not already covered by
// harness-runtime-semantic-hypotheses.test.ts — only semantic hypotheses can be ruled out by the judge, the
// separating check survives a checkpoint, and observations the judge failed on are not judged again.
import { describe, it, expect } from 'vitest'
import { HarnessRuntime, type SemanticHypothesisEvent, type SemanticHypothesisJudge } from './harness-runtime.js'
import type { HarnessCheckpoint } from './harness-checkpoint.js'
import type { Task } from './state/task-graph.js'

const task = (id: string, dependsOn: string[] = []): Task => ({
  id, description: id, status: 'PENDING', risk_level: 'LOW', depends_on: dependsOn,
  parallel_write_domains: [], abstraction_level: 1, assigned_strategy: null,
})

const proposals = [
  { explanation: 'soft-deleted rows are exported', predicted_observations: ['deleted_at set'], separating_check: 'count deleted rows' },
  { explanation: 'late rows landed after the refresh', predicted_observations: ['newer rows'] },
]

describe('semantic hypotheses — state', () => {
  it('only a semantic hypothesis can be ruled out, and the separating check survives a checkpoint', async () => {
    const paused = await new HarnessRuntime().run('why do the counts differ', ['done'], {
      initialTasks: [task('t1')],
      semanticHypotheses: async () => proposals,
      shouldPause: (c) => c.progress.pendingProposal?.kind === 'proposal',
    })
    if (paused.status !== 'paused') throw new Error('expected paused')
    const checkpoint = JSON.parse(JSON.stringify(paused.checkpoint)) as HarnessCheckpoint

    const active = checkpoint.runState.hypothesisSet.active
    const semantic = active.filter((h) => h.id.startsWith('sem_'))
    expect(semantic.map((h) => h.separating_check)).toEqual(['count deleted rows', undefined])
    expect('separating_check' in semantic[1]).toBe(false)

    active.push({
      id: 'tmpl', explanation: 'template seed', confidence: 0.4, predicted_observations: [], discriminating_evidence: [],
      generation_sources: ['symptom_inference'], diversity_score: 0,
    })
    const events: SemanticHypothesisEvent[] = []
    const resumed = await new HarnessRuntime().resume(checkpoint, {
      semanticHypothesisJudge: async () => ({ contradicted: [{ id: 'sem_0' }, { id: 'tmpl' }] }),
      onSemanticHypothesis: (e) => events.push(e),
    })
    if (resumed.status !== 'complete') throw new Error('expected complete')
    const set = resumed.result.initResult.hypothesisSet
    expect(events.map((e) => (e.kind === 'eliminated' ? e.id : e.kind))).toEqual(['sem_0'])
    expect(set.eliminated.map((h) => h.id)).not.toContain('tmpl')
    expect(set.active.map((h) => h.id)).toContain('tmpl')
    expect(set.active.map((h) => h.id)).toContain('sem_1')
  })

  it('observations the judge failed on are not judged again', async () => {
    const seen: string[][] = []
    const judge: SemanticHypothesisJudge = async (input) => {
      seen.push(input.observations)
      throw new Error('llm down')
    }
    let calls = 0
    await new HarnessRuntime().run('why', ['done'], {
      initialTasks: [task('t1'), task('t2', ['t1'])],
      toolExecutors: { default: () => `result number ${++calls}` },
      semanticHypotheses: async () => proposals,
      semanticHypothesisJudge: judge,
    })
    expect(seen.length).toBeGreaterThanOrEqual(2)
    expect(seen[0].some((o) => o.includes('result number 1'))).toBe(true)
    expect(seen[1].some((o) => o.includes('result number 1'))).toBe(false)
  })
})
