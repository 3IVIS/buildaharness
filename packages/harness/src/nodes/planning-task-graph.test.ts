// Task graph rules, write-conflict estimates, parallel merge semantics and the forced abstraction-fit check.
import { describe, it, expect } from 'vitest'
import { TaskGraph, type Task } from '../state/task-graph.js'
import { WorldModel, type Belief } from '../state/world-model.js'
import { ControlState } from '../state/control-state.js'
import { Diagnostics } from '../state/diagnostics.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { updateTaskGraph } from './update-task-graph.js'
import { selectTask } from './select-task.js'
import { mergeWorldModels, reconcileParallelBranches } from './parallel-merge.js'
import { resolveControlState } from './resolve-control-state.js'
import { validateTaskGraph } from './initialize.js'
import { checkAbstractionAlignment } from './update-diagnostics.js'

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, description: `task ${id}`, status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 0, assigned_strategy: null, ...over,
})
const belief = (id: string, statement: string): Belief => ({ id, statement, confidence: 0.9, derived_from: ['obs-1'], recorded_at: '' })
const update = (graph: TaskGraph) => updateTaskGraph('', new WorldModel(), new HypothesisSet(), graph)

describe('TaskGraph status changes', () => {
  it('marks the graph changed and refuses an unknown task', () => {
    const graph = new TaskGraph({ tasks: [task('B')] })
    expect(graph.changed).toBe(false)
    graph.setStatus('B', 'FAILED', { fromExecutionLayer: true })
    expect(graph.getTask('B')?.status).toBe('FAILED')
    expect(graph.changed).toBe(true)
    expect(() => graph.setStatus('nope', 'RUNNING')).toThrow('not found')
  })

  it('validation names a dependency on a task that does not exist', () => {
    expect(validateTaskGraph(new TaskGraph({ tasks: [task('A', { depends_on: ['ghost'] })] }))).toEqual([
      expect.stringContaining('ghost'),
    ])
    expect(validateTaskGraph(new TaskGraph({ tasks: [task('A')] }))).toEqual([])
  })

  it('a task waiting on a running one is not ready until that one completes', () => {
    const graph = new TaskGraph({ tasks: [task('A', { status: 'RUNNING' }), task('B', { depends_on: ['A'] })] })
    expect(graph.selectUnblockedLeaf()).toBeNull()
    graph.getTask('A')!.status = 'COMPLETE'
    expect(graph.selectUnblockedLeaf()?.id).toBe('B')
  })
})

describe('write-conflict estimates', () => {
  it('two writers of one domain give that domain probability 1.0', () => {
    const graph = new TaskGraph({ tasks: [task('A', { parallel_write_domains: ['state'] }), task('B', { parallel_write_domains: ['state'] })] })
    update(graph)
    expect(graph.getConflictProbability('state', 'state')).toBe(1)
  })

  it('different domains are seeded by how common they are, and a single writer is not paired with itself', () => {
    const graph = new TaskGraph({ tasks: [task('A', { parallel_write_domains: ['domain_a'] }), task('B', { parallel_write_domains: ['domain_b'] })] })
    update(graph)
    expect(graph.getConflictProbability('domain_a', 'domain_b')).toBeCloseTo(0.5)
    expect(graph.getConflictProbability('domain_a', 'domain_a')).toBe(0)
  })

  it('tasks with separate write domains run side by side, highest risk first; an empty graph selects nothing', () => {
    const graph = new TaskGraph({ tasks: [task('L', { parallel_write_domains: ['y'] }), task('H', { risk_level: 'HIGH', parallel_write_domains: ['x'] })] })
    graph.setConflictProbability('x', 'y', 0.9)
    const result = selectTask(graph, new ControlState())
    expect([result.task?.id, result.concurrentTask?.id, result.escalate]).toEqual(['H', 'L', false])
    expect(selectTask(new TaskGraph(), new ControlState()).task).toBeNull()
  })
})

describe('parallel branch merge', () => {
  const reconcile = (a: WorldModel, b: WorldModel, graph = new TaskGraph(), pairs?: Array<[string, string]>) =>
    reconcileParallelBranches(
      [{ worldModel: a, controlState: new ControlState() }, { worldModel: b, controlState: new ControlState() }],
      graph, new Diagnostics({ coverage_health: { symptom_coverage: 1, explanation_coverage: 1 } }), new FailureDiagnostics(),
      new EvidenceStore(), new HypothesisSet(), (d, wm, fd) => resolveControlState(d, wm, fd), pairs,
    )

  it('unions by id with the later branch winning, deduplicates assumptions and does not carry the change log', () => {
    const a = new WorldModel({ generation_id: 1, assumptions: ['x', 'y'], completeness_flags: { r: true } })
    const b = new WorldModel({ generation_id: 2, assumptions: ['y', 'z'], completeness_flags: { r: false } })
    a.beliefs.push(belief('b1', 'first'))
    b.beliefs.push(belief('b1', 'second'))
    a.environment_change_log.push({ id: 'c', description: '', affected_paths: [], timestamp: '' })
    const merged = mergeWorldModels(a, b)
    expect(merged.beliefs.map((x) => x.statement)).toEqual(['second'])
    expect(merged.assumptions).toEqual(['x', 'y', 'z'])
    expect(merged.completeness_flags).toEqual({ r: false })
    expect(merged.environment_change_log).toEqual([])
  })

  it('lowers the probability of a pair that merged cleanly by a tenth and stamps the merged generation', () => {
    const graph = new TaskGraph()
    graph.setConflictProbability('shared', 'shared', 1)
    const result = reconcile(
      new WorldModel({ generation_id: 2 }), new WorldModel({ generation_id: 3 }), graph,
      [['shared', 'shared'], ['a', 'b']],
    )
    expect(graph.getConflictProbability('shared', 'shared')).toBeCloseTo(0.9)
    expect(graph.getConflictProbability('a', 'b')).toBe(0)
    expect(result.worldModel.generation_id).toBe(3)
    expect(result.controlState.generation_id).toBe(3)
  })

  it('a system-breaking contradiction held by a branch denies the merged state without raising', () => {
    const a = new WorldModel({ generation_id: 2 })
    a.contradictions.push({ id: 'c1', type: 'pairwise', severity: 'SYSTEM_BREAKING', scope: 'global', description: '', involved_belief_ids: [] })
    const result = reconcile(a, new WorldModel({ generation_id: 3 }))
    expect(result.worldModel.contradictions.map((c) => c.id)).toEqual(['c1'])
    expect(result.controlState.permission).toBe('DENY')
  })
})

describe('abstraction fit', () => {
  it('force computes the score for an unchanged graph, which otherwise reads 1.0', () => {
    const saved = process.env.HARNESS_LEXICAL_MODE
    process.env.HARNESS_LEXICAL_MODE = 'enabled'
    try {
      const wm = new WorldModel()
      wm.beliefs.push(belief('b1', 'The deployment module is healthy'))
      const graph = new TaskGraph({ tasks: [task('T1', { abstraction_level: 2 })], changed: false })
      expect(checkAbstractionAlignment(graph, wm)).toBe(1)
      expect(checkAbstractionAlignment(graph, wm, true)).toBe(0)
    } finally {
      if (saved === undefined) delete process.env.HARNESS_LEXICAL_MODE
      else process.env.HARNESS_LEXICAL_MODE = saved
    }
  })
})
