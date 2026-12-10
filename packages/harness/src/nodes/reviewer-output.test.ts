// The three reviewer lenses' exact findings, the verdict they leave behind, and final output validation.
import { describe, it, expect } from 'vitest'
import { WorldModel, BeliefDepGraph, DepGraphBudget, type Belief, type Contradiction } from '../state/world-model.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { TaskGraph, type Task, type TaskStatus } from '../state/task-graph.js'
import { Diagnostics } from '../state/diagnostics.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { OutputContract } from '../state/output-contract.js'
import { CallerState } from '../state/caller-state.js'
import { reviewerPass, type ReviewPassResult, type SemanticCriterionCoverage, type CriterionCheckable } from './reviewer-pass.js'
import { outputValidation, OutputContractError } from './output-validation.js'

const belief = (id: string, statement: string, confidence = 0.8, derived_from = ['init']): Belief => ({
  id, statement, confidence, derived_from, recorded_at: new Date().toISOString(),
})
const contradiction = (severity: Contradiction['severity'], ids: string[], description = 'd', n = 0): Contradiction => ({
  id: `c-${severity}-${ids.join('-')}-${n}`, type: 'pairwise', severity, scope: 'local', description, involved_belief_ids: ids,
})
const task = (id: string, status: TaskStatus, abstraction_level = 0): Task => ({
  id, description: 'do something', status, risk_level: 'LOW', depends_on: [], parallel_write_domains: [], abstraction_level, assigned_strategy: null,
})

interface PassInput {
  wm?: WorldModel
  criteria?: string[]
  graph?: BeliefDepGraph
  fd?: FailureDiagnostics
  tg?: TaskGraph
  diagnostics?: Diagnostics
  adversarial?: boolean
  coverage?: SemanticCriterionCoverage
  checkable?: CriterionCheckable
}
const pass = (i: PassInput = {}): Promise<ReviewPassResult> =>
  reviewerPass(
    i.wm ?? new WorldModel(), i.criteria ?? [], i.fd ?? new FailureDiagnostics(), i.graph ?? new BeliefDepGraph(), new DepGraphBudget(),
    new HypothesisSet(), i.tg ?? new TaskGraph(), i.diagnostics ?? new Diagnostics(), new EvidenceStore(), { reopenedTaskIds: [] },
    i.adversarial ?? true, i.coverage, i.checkable,
  )

/** The adversarial lens challenges each seeded high-confidence belief that is contradicted, so this lists the seeds. */
const seeds = async (beliefs: Belief[], criteria: string[], edges: Array<[string, string]> = []) => {
  const wm = new WorldModel({ beliefs, contradictions: [contradiction('LOW', beliefs.map((b) => b.id))] })
  const graph = new BeliefDepGraph({ derived_from_edges: edges.map(([from, to]) => ({ from, to, confidence: 1, verified: true })) })
  const result = await pass({ wm, criteria, graph })
  return result.adversarial_findings.map((f) => f.split('"')[1])
}

describe('adversarial prior', () => {
  const unsourced = (id: string, statement = `${id} says nothing`) => belief(id, statement, 0.9, [])

  it('starts at beliefs near the goal and follows edges in both directions', async () => {
    const beliefs = [unsourced('orphan'), unsourced('far'), belief('derived', 'sourced belief', 0.9), unsourced('named', 'the export job finishes')]
    // only a sourced belief starts the walk (naming the criterion no longer does); 'orphan' joins by its edge, 'far' and 'named' stay out
    expect(await seeds(beliefs, ['the export job finishes'], [['orphan', 'derived']])).toEqual(['derived', 'orphan'])
  })

  it('walks at most three hops and seeds at most ten beliefs', async () => {
    const chain = [belief('b0', 'goal text', 0.9), ...[1, 2, 3, 4, 5].map((i) => unsourced(`b${i}`))]
    const edges = [0, 1, 2, 3, 4].map((i): [string, string] => [`b${i}`, `b${i + 1}`])
    expect(await seeds(chain, ['goal text'], edges)).toEqual(['b0', 'b1', 'b2', 'b3'])
    expect(await seeds(Array.from({ length: 30 }, (_, i) => belief(`s${i}`, `s ${i}`, 0.9)), [])).toHaveLength(10)
  })

})

describe('reviewer pass findings', () => {
  it('names each uncovered criterion, unless it is semantically covered or not checkable', async () => {
    const wm = () => new WorldModel({ beliefs: [belief('b', 'the report was generated')] })
    expect((await pass({ wm: wm(), criteria: ['report was generated', 'emails were sent'] })).implementer_findings)
      .toEqual(['Success criterion not covered by any belief: "report was generated"', 'Success criterion not covered by any belief: "emails were sent"'])
    expect((await pass({ wm: wm(), criteria: ['report was generated', 'emails were sent'], coverage: async (c) => c === 'report was generated' })).implementer_findings)
      .toEqual(['Success criterion not covered by any belief: "emails were sent"'])
    expect((await pass({ wm: wm(), criteria: ['emails were sent'], coverage: async () => true })).implementer_findings).toEqual([])
    expect((await pass({ wm: wm(), criteria: ['emails were sent'], checkable: () => false })).implementer_findings).toEqual([])
  })

  it('the reviewer lens reports serious contradictions and a majority of weak beliefs', async () => {
    const wm = new WorldModel({
      beliefs: [belief('a', 'a', 0.1), belief('b', 'b', 0.2), belief('c', 'c', 0.9)],
      contradictions: [contradiction('HIGH', ['c'], 'c fights a'), contradiction('LOW', ['a'], 'minor')],
    })
    expect((await pass({ wm })).reviewer_findings)
      .toEqual(['Unresolved HIGH contradiction: c fights a', 'More than half of beliefs have LOW confidence (2/3)'])
  })

  it('the adversarial lens challenges contradicted strong beliefs and likely failure classes, and can be skipped', async () => {
    const wm = () => new WorldModel({ beliefs: [belief('solid', 'solid claim', 0.9)], contradictions: [contradiction('LOW', ['solid'])] })
    const fd = new FailureDiagnostics()
    fd.failure_mode_library.class_priors = { SCOPE_CREEP: 0.72, OTHER: 0.4 }
    expect((await pass({ wm: wm(), fd })).adversarial_findings).toEqual([
      'Adversarial challenge: HIGH-reliability belief "solid" is contradicted',
      'High prior probability (0.72) for failure class "SCOPE_CREEP"',
    ])
    expect((await pass({ wm: wm(), fd, adversarial: false })).adversarial_findings).toEqual([])
  })

  it('reopens only finished tasks a finding names, leaving the status change to the caller', async () => {
    const wm = new WorldModel({ beliefs: [belief('b1', 'x', 0.9)], contradictions: [contradiction('HIGH', ['b1'], 'output of T_DONE, T_PENDING and T_FAILED is inconsistent')] })
    const tg = new TaskGraph({ tasks: [task('T_DONE', 'COMPLETE'), task('T_PENDING', 'PENDING'), task('T_FAILED', 'FAILED')] })
    expect((await pass({ wm, tg })).reopened_task_ids).toEqual(['T_DONE'])
    expect(tg.getTask('T_DONE')?.status).toBe('COMPLETE')
  })

  it('an empty world has no findings, nothing to reopen and no verdict', async () => {
    expect(await pass()).toEqual({
      implementer_findings: [], reviewer_findings: [], adversarial_findings: [], reopened_task_ids: [], pending_verdict: null,
    })
  })

  it('runs contradiction detection on the world model', async () => {
    const wm = new WorldModel({ beliefs: [belief('p', 'config.yaml sets debug=false', 0.9, ['config.yaml'])] })
    wm.environment_change_log.push({ id: 'change1', description: 'config.yaml edited', affected_paths: ['config.yaml'], timestamp: new Date(Date.now() + 60_000).toISOString() })
    await pass({ wm })
    expect(wm.contradictions.map((c) => c.type)).toContain('temporal')
  })

  it('keeps the highest-severity finding as the verdict, the first of them on a tie', async () => {
    const wm = new WorldModel({ beliefs: [belief('b1', 'x', 0.9)], contradictions: [contradiction('HIGH', ['b1'], 'boom')] })
    // implementer MEDIUM, reviewer HIGH, adversarial HIGH
    expect((await pass({ wm, criteria: ['never covered'] })).pending_verdict)
      .toEqual({ severity: 'HIGH', lens: 'reviewer', summary: 'Unresolved HIGH contradiction: boom' })
    expect((await pass({ criteria: ['never covered'] })).pending_verdict)
      .toEqual({ severity: 'MEDIUM', lens: 'implementer', summary: 'Success criterion not covered by any belief: "never covered"' })
  })
})

describe('outputValidation', () => {
  const violations = (result: unknown, contract: OutputContract, caller = new CallerState()) => {
    try {
      outputValidation(result, contract, caller)
      return []
    } catch (error) {
      if (!(error instanceof OutputContractError)) throw error
      return error.violations
    }
  }

  it('names a missing required section', () => {
    expect(violations({ status: 'ok' }, new OutputContract({ required_sections: ['conclusion'] })))
      .toEqual(['required_sections: missing field "conclusion"'])
  })

  it('checks the JSON format, field rules and interface constraints', () => {
    const contract = new OutputContract({ format: 'json', validation_rules: ['total: must be positive'], interface_constraints: { ok: true } })
    const rule = 'validation_rules: rule "total: must be positive" references missing field "total"'
    expect(violations('not json', contract)).toEqual(['format: expected JSON, got non-parseable string', rule])
    expect(violations({ ok: false }, contract)).toEqual(['interface_constraints: field "ok" expected true, got false', rule])
    expect(violations('{"a": 1}', new OutputContract({ format: 'json' }))).toEqual([])
    expect(violations('anything', new OutputContract({ format: 'any' }))).toEqual([])
  })

  it('passes when everything holds', () => {
    const contract = new OutputContract({ required_sections: ['status', 'summary'], interface_constraints: { status: 'done' } })
    expect(outputValidation({ status: 'done', summary: 'all tasks complete' }, contract, new CallerState())).toEqual({ passed: true, violations: [] })
  })
})
