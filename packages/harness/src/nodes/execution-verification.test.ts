// Risk and value-of-information arithmetic, review bookkeeping, execution records and verification thresholds.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { WorldModel } from '../state/world-model.js'
import { TaskGraph, type Task } from '../state/task-graph.js'
import { Diagnostics } from '../state/diagnostics.js'
import { HypothesisSet, type Hypothesis } from '../state/hypothesis-set.js'
import { EvidenceStore, type Evidence, type ToolAvailability } from '../state/evidence-store.js'
import { MemoryState } from '../state/memory-state.js'
import { OutputContract } from '../state/output-contract.js'
import { CallerState } from '../state/caller-state.js'
import { estimateRisk, type RiskableAction } from './estimate-risk.js'
import { estimateVOI } from './estimate-voi.js'
import { reviewProposedChange, applyReviewOutcome, type DimensionResult } from './review-proposed-change.js'
import { execute, type ProposedExecutionChange } from './execute.js'
import { verify, type VerificationLayer } from './verify.js'
import { contractShadowCheck } from './policy-gates.js'
import { outputValidation, OutputContractError } from './output-validation.js'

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
  id, description: 'task', status: 'PENDING', risk_level: 'LOW', depends_on: [], parallel_write_domains: [],
  abstraction_level: 0, assigned_strategy: null, ...over,
})
const hypotheses = (n: number) => new HypothesisSet({
  active: Array.from({ length: n }, (_, i): Hypothesis => ({
    id: `h${i}`, explanation: 'e', confidence: 0.5, predicted_observations: [], discriminating_evidence: [], generation_sources: [], diversity_score: 0,
  })),
})

describe('estimateRisk', () => {
  const action = (over: Partial<RiskableAction> = {}): RiskableAction => ({ module_type: 'business_logic', metadata: {}, ...over })
  const graph = new TaskGraph({ tasks: [task('t', { parallel_write_domains: ['core/engine.py'] })] })

  it('a test module stays LOW however large the change', () => {
    expect(estimateRisk(action({ module_type: 'test', lines_affected: 10_000, functions_affected: 500 }), graph, new WorldModel())).toBe('LOW')
  })

  it('scores business logic from change size and file centrality: LOW, MEDIUM, HIGH', () => {
    expect(estimateRisk(action(), graph, new WorldModel())).toBe('LOW')
    expect(estimateRisk(action({ lines_affected: 250, functions_affected: 10 }), graph, new WorldModel())).toBe('MEDIUM')
    expect(estimateRisk(action({ affected_files: ['core/engine.py'], lines_affected: 500, functions_affected: 20 }), graph, new WorldModel())).toBe('HIGH')
  })
})

describe('estimateVOI', () => {
  const estimate = (strength: number, n: number, manifest: Record<string, ToolAvailability>) => {
    const diagnostics = new Diagnostics()
    diagnostics.verification_health.strength = strength
    return { diagnostics, result: estimateVOI(diagnostics, new WorldModel(), hypotheses(n), manifest) }
  }
  const tool = (available: boolean, fallback_tool: string | null = null): ToolAvailability => ({ available, fallback_tool })

  it('is uncertainty reduction times decision impact, and 0 with a single hypothesis', () => {
    expect(estimate(0.2, 4, {}).result.voi).toBeCloseTo(0.75 * 0.8)
    expect(estimate(0.2, 4, {}).result.should_gather_evidence).toBe(true)
    expect(estimate(0.2, 1, {}).result.voi).toBe(0)
  })

  it('asks for nothing when verification is strong and every tool is there', () => {
    expect(estimate(0.95, 3, { linter: tool(true), pytest: tool(true) }).result).toMatchObject({
      should_gather_evidence: false, adequacy_shortfall: 0, adequacy_unresolvable: false, updated_verification_strength: null,
    })
  })

  it('gathers and reports the shortfall when few tools are available, without calling it unresolvable', () => {
    const { result } = estimate(1, 1, { a: tool(true), b: tool(false, 'alt'), c: tool(false), d: tool(false) })
    expect(result.should_gather_evidence).toBe(true)
    expect(result.adequacy_shortfall).toBeCloseTo(0.05)
    expect(result.adequacy_unresolvable).toBe(false)
  })

  it('with nothing available and no fallback, lowers verification strength to the adequacy', () => {
    const { result, diagnostics } = estimate(1, 1, { linter: tool(false), pytest: tool(false) })
    expect(result.adequacy_unresolvable).toBe(true)
    expect(result.updated_verification_strength).toBe(0)
    expect(diagnostics.verification_health.strength).toBe(0)
  })
})

describe('review of a proposed change', () => {
  const belief = (statement: string, confidence: number) => {
    const wm = new WorldModel()
    wm.beliefs.push({ id: 'b', statement, confidence, derived_from: ['o'], recorded_at: '' })
    return wm
  }

  it('does not block a change that negates a low-confidence belief', () => {
    const result = reviewProposedChange({ description: 'removes caching is optional' }, null, belief('caching is optional', 0.3), null, null, null, new Map())
    expect(result.passed).toBe(true)
  })

  it('passes a change that removes no required section', () => {
    const contract = new OutputContract({ required_sections: ['user_id'] })
    expect(reviewProposedChange({ description: 'add more user_id metadata to the response' }, null, null, contract, null, null, new Map()).passed).toBe(true)
  })

  it('a passing review resets the consecutive failure count of that task', () => {
    const map = new Map([['t9', 2]])
    const result = reviewProposedChange({ description: 'add logging' }, task('t9'), null, null, null, null, map)
    expect([result.passed, result.consecutive_failures, result.escalation_triggered, map.get('t9')]).toEqual([true, 0, false, 0])
  })

  it('an external outcome carries its failed dimensions and escalates on the second failure', () => {
    const map = new Map<string, number>()
    const finding: DimensionResult = { dimension: 'world_model_consistency', passed: false, reason: 'semantic conflict' }
    const first = applyReviewOutcome('t', false, map, [finding])
    expect([first.consecutive_failures, first.escalation_triggered]).toEqual([1, false])
    expect(first.failed_dimensions).toEqual([finding])
    expect(applyReviewOutcome('t', false, map, [finding]).escalation_triggered).toBe(true)
  })
})

describe('execute', () => {
  async function run(change: ProposedExecutionChange, toolFn: () => unknown) {
    const current = task('t')
    const ctx = {
      worldModel: new WorldModel(), evidenceStore: new EvidenceStore(), taskGraph: new TaskGraph({ tasks: [current] }),
      currentTask: current, memoryState: new MemoryState(),
    }
    return { ...ctx, result: await execute(change, toolFn, ctx) }
  }

  it('picks the reversibility strategy from the change type', async () => {
    const strategy = async (change: ProposedExecutionChange) => (await run(change, () => 'ok')).result.strategy
    expect(await strategy({ change_type: 'read-only' })).toBe('ephemeral')
    expect(await strategy({ change_type: 'schema' })).toBe('snapshot')
    expect(await strategy({ change_type: 'infra' })).toBe('snapshot')
    expect(await strategy({ change_type: 'file_mutation' })).toBe('patch-rollback')
    expect(await strategy({})).toBe('patch-rollback')
  })

  it('records the change, and leaves the task status of a successful run to the driver', async () => {
    const { result, worldModel, taskGraph } = await run({}, () => 'ok')
    expect(result.status).toBe('complete')
    expect(taskGraph.getTask('t')?.status).toBe('PENDING')
    expect(worldModel.environment_change_log).toHaveLength(1)
    const entry = worldModel.environment_change_log[0]
    expect(entry.id.startsWith('change-')).toBe(true)
    expect(entry.description).toBe('execution')
    expect(entry.affected_paths).toEqual([])
    expect(entry.timestamp).toBeTruthy()
  })

  it('a tool error fails the task and adds an observation, never a belief', async () => {
    const { result, worldModel, taskGraph } = await run({}, () => { throw new Error('oops') })
    expect(result.success).toBe(false)
    expect(taskGraph.getTask('t')?.status).toBe('FAILED')
    expect(worldModel.observations.map((o) => o.content)).toEqual(['SYSTEM_ERROR: oops'])
    expect(worldModel.beliefs).toEqual([])
  })
})

describe('verify', () => {
  const LAYERS: VerificationLayer[] = [
    'syntax', 'unit', 'integration', 'consistency', 'requirements', 'assumptions', 'goal_correctness', 'evidence_sufficiency', 'output_contract_partial',
  ]
  const TOOLS = ['linter', 'pytest', 'integration_runner', 'consistency_checker', 'requirements_checker', 'assumption_checker', 'goal_checker', 'evidence_checker', 'contract_checker']
  const manifest = (available: boolean, except: string[] = []) => new EvidenceStore({
    tool_availability_manifest: Object.fromEntries(TOOLS.map((t) => [t, { available: except.includes(t) ? !available : available, fallback_tool: null }])),
  })
  const evidence = (high: number, medium = 0) => new EvidenceStore({
    observations: Array.from({ length: high + medium }, (_, i): Evidence => ({
      id: `e${i}`, obs: 'o', reliability: i < high ? 'HIGH' : 'MEDIUM', source: 's', evidence_type: 'OBSERVATION', freshness: '',
    })),
  })

  it('reports all nine layers by name, in order', () => {
    expect(verify({ key: 'v' }, ['done'], ['stable'], manifest(true), 'LOW', evidence(2)).layer_results.map((l) => l.layer)).toEqual(LAYERS)
  })

  it('with no verification tool available every layer is SKIPPED and nothing is critical', () => {
    const result = verify({ output: 'ok' }, [], [], manifest(false), 'LOW', new EvidenceStore())
    expect(result.layer_results.map((l) => l.status)).toEqual(LAYERS.map(() => 'SKIPPED'))
    expect(result.has_critical_failure).toBe(false)
    expect(result.adversarial_passed).toBeNull()
  })

  it('one missing tool skips that layer without making the result critical', () => {
    const result = verify({ key: 'v' }, [], [], manifest(true, ['linter']), 'LOW', evidence(2))
    expect(result.layer_results.find((l) => l.layer === 'syntax')?.status).toBe('SKIPPED')
    expect(result.has_critical_failure).toBe(false)
  })

  it.each([
    ['global', 3, 1, 'FAIL'], ['global', 3, 2, 'PASS'], ['local', 1, 0, 'FAIL'], ['local', 2, 0, 'PASS'],
  ] as const)('evidence sufficiency, %s scope with %i high and %i medium items: %s', (scope, high, medium, status) => {
    const result = verify({}, [], [], manifest(true), 'LOW', evidence(high, medium), null, null, null, scope)
    expect(result.layer_results.find((l) => l.layer === 'evidence_sufficiency')?.status).toBe(status)
  })
})

describe('output contract checks', () => {
  it('the shadow check names the missing section and only looks at object results', () => {
    const contract = new OutputContract({ required_sections: ['status', 'data'] })
    expect(contractShadowCheck({ status: 'ok' }, contract)).toEqual({ passed: false, violations: ['Missing required field: data'] })
    expect(contractShadowCheck('plain text', contract).passed).toBe(true)
    expect(contractShadowCheck({}, null).passed).toBe(true)
  })

  it('final validation refuses a value that differs from an interface constraint', () => {
    const contract = new OutputContract({ interface_constraints: { count: 3 } })
    let thrown: unknown
    try {
      outputValidation({ count: 4 }, contract, new CallerState())
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(OutputContractError)
    expect((thrown as OutputContractError).violatedDimension).toBe('interface_constraints')
    expect((thrown as OutputContractError).violations).toEqual(['interface_constraints: field "count" expected 3, got 4'])
    expect(outputValidation({ count: 3 }, contract, new CallerState()).passed).toBe(true)
  })
})
