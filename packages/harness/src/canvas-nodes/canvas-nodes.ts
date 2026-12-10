// The harness canvas node types (gather_evidence ... process_concept) as TypeScript functions on a run's harness
// state. Each function reproduces what the Python text of the compiler's former local-mode harness-nodes.ts (the node's
// own code) plus harness-wiring.ts (the code around it: seeding the world model on turn 2+, applying the result to the
// run, what the node adds to the flow state) did, so a flow is served without Python (local mode was retired 2026-12-10). The node-level proof is
// fixtures/canvas-nodes (captured from running that Python text) and canvas-nodes.test.ts.
import { HarnessRunState } from '../harness-run-state.js'
import { initializeHarness } from '../nodes/initialize.js'
import { WorldModel, BeliefDepGraph, DepGraphBudget, type Belief } from '../state/world-model.js'
import { EvidenceStore, type Evidence, type Reliability } from '../state/evidence-store.js'
import { Diagnostics } from '../state/diagnostics.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { StrategyState, DEFAULT_STRATEGY_ORDER, type StrategyType } from '../state/strategy-state.js'
import { FailureDiagnostics, FailureModeLibrary, DEFAULT_FAILURE_MODE_ENTRIES } from '../state/failure-diagnostics.js'
import { MemoryState } from '../state/memory-state.js'
import { ControlState, riskSummary } from '../state/control-state.js'
import type { TaskGraph, Task } from '../state/task-graph.js'
import type { ExperienceStore } from '../state/experience-store.js'
import { validateTaskGraph } from '../nodes/initialize.js'
import { recomputeBeliefHealth } from '../nodes/update-world-model.js'
import { generateUpdateHypotheses, computeSourceEntropy } from '../nodes/generate-update-hypotheses.js'
import { resolveControlState } from '../nodes/resolve-control-state.js'
import { verify } from '../nodes/verify.js'
import { reviewerPass, type ReviewerVerdict } from '../nodes/reviewer-pass.js'
import { actionGate } from '../nodes/policy-gates.js'
import { LAYER_TIER } from '../_core-generated.js'
import { DEFAULT_REGISTRY, type ProcessRegistry } from '../process-registry.js'
import { isPlainObject, isoOrNow, newUuid, pyFloat, pyGet, pyOr, pyRepr, pyStr, pyTruthy } from './py-compat.js'

export const CANVAS_NODE_TYPES = [
  'gather_evidence', 'apply_tool_reliability', 'update_world_model', 'world_model', 'hypothesis_set', 'control_state',
  'task_graph_node', 'verification_gate', 'recovery_node', 'evidence_store_node', 'experience_store_node', 'reviewer_pass',
  'process_concept',
] as const
export type CanvasNodeType = (typeof CANVAS_NODE_TYPES)[number]

export const isCanvasNodeType = (t: string): t is CanvasNodeType => (CANVAS_NODE_TYPES as readonly string[]).includes(t)

/** What the tool-availability manifest holds (Python `ToolAvailabilityManifest.to_dict()`). */
export interface CanvasToolManifest {
  entries: Record<string, { tool_name: string; available: boolean; fallback_tool: string | null }>
}

/**
 * The harness state of one run as the canvas nodes see it: the 13 structures of `HarnessRunState` plus the four slots
 * the generated code reaches by attribute (`tool_manifest`, `pending_reviewer_verdict`, `process_concept_id`, the
 * experience store). Python's run state starts with no tool manifest and no experience store; so does this.
 */
export class CanvasRun extends HarnessRunState {
  runId = ''
  toolManifest: CanvasToolManifest | null = null
  pendingReviewerVerdict: ReviewerVerdict | null = null
  processConceptId: string | null = null
  /** Python `_harness_state.experience_store`: None unless a host attaches one. The inherited `experienceStore` is the checkpointed copy and is not read by the node. */
  attachedExperienceStore: ExperienceStore | null = null
}

/** A run seeded the way Python `build_harness_run_state` seeds one (the TS `initializeHarness` state; no caller state, control state or output contract of its own). */
export function createCanvasRun(runId = ''): CanvasRun {
  const init = initializeHarness('')
  const run = new CanvasRun({
    worldModel: init.worldModel,
    diagnostics: init.diagnostics,
    taskGraph: init.taskGraph,
    hypothesisSet: init.hypothesisSet,
    evidenceStore: init.evidenceStore,
    strategyState: init.strategyState,
    memoryState: init.memoryState,
    failureDiagnostics: init.failureDiagnostics,
  })
  run.runId = runId
  return run
}

export interface CanvasHalt {
  reason: 'blocked_state'
  missing_info: string[]
  current_task_summary: string
}

export interface CanvasNodeDeps {
  /** One model call for `integration_mode: infer_beliefs` (Python `_make_llm` + `_invoke_with_trace`): the prompt in, the reply text out. Absent: no beliefs are inferred (Python's own failure path, which ignores the error). */
  complete?: (prompt: string, model: string) => Promise<string>
  /** `shutil.which(tool) is not None` for the evidence_store_node's manifest. Absent: no tool is found. */
  probeTool?: (tool: string) => boolean
  /** Python `logging.warning`: a process_concept names a concept that is not registered. */
  warn?: (message: string) => void
  /** The concepts a process_concept node can load (default: the four bundled ones). */
  processRegistry?: ProcessRegistry
}

export interface CanvasNodeOptions {
  /** `harness_meta.input_key`: where gather_evidence looks when the flow state has no tool_output. Default 'input'. */
  inputKey?: unknown
  /** Whether the flow state itself appends to `observations` (LangGraph's reducer): then update_world_model returns only the new ones; otherwise the whole list. Default true (as the LangGraph compiler emits). */
  appendsObservations?: boolean
  /** The model of an infer_beliefs call (the spec's `model_defaults.model`). Default 'gpt-4o-mini'. */
  model?: string
  deps?: CanvasNodeDeps
}

export interface CanvasNodeResult {
  /** What the node adds to the flow state. */
  flowStateUpdate: Record<string, unknown>
  /** The named values the node's code leaves in its local scope (`wm_snapshot`, `hypothesis_result`, `control_state`, `task_graph_result`, `verify_result`, `warm_start_result`, `reviewer_result`): Python-shaped, not part of the flow state. */
  locals: Record<string, unknown>
}

type Cfg = Record<string, unknown>
type Flow = Record<string, unknown>

interface Ctx {
  run: CanvasRun
  flow: Flow
  cfg: Cfg
  opts: CanvasNodeOptions
  deps: CanvasNodeDeps
  worldModel: WorldModel
  evidenceStore: EvidenceStore
  hypothesisSet: HypothesisSet
  diagnostics: Diagnostics
  taskGraph: TaskGraph
  strategyState: StrategyState | null
  toolManifest: CanvasToolManifest | null
  toolOutput: unknown
  result: unknown
  assumptions: string[]
  locals: Record<string, unknown>
  newObs: { id: string; content: string; source: string }[]
}

// ─── Tool reliability envelopes (Python tool_reliability.get_envelope: a fixed table, not the store's) ──────────────

const ENVELOPE_CAP: Record<string, Reliability> = {
  grep: 'LOW',
  linter: 'MEDIUM',
  type_checker: 'MEDIUM',
  unit_test_runner: 'HIGH',
  integration_test_runner: 'HIGH',
}
const RANK: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }
const FROM_RANK: Reliability[] = ['LOW', 'MEDIUM', 'HIGH']

const envelopeCap = (source: unknown): Reliability | null => (typeof source === 'string' && Object.prototype.hasOwnProperty.call(ENVELOPE_CAP, source) ? ENVELOPE_CAP[source]! : null)

const cget = (cfg: Cfg, key: string, fallback: unknown): unknown => pyGet(cfg, key, fallback)

// ─── gather_evidence ─────────────────────────────────────────────────────────

function gatherEvidenceNode(c: Ctx): void {
  const source = cget(c.cfg, 'source_tool', '')
  const evidenceType = cget(c.cfg, 'evidence_type', 'OBSERVATION')
  const override = cget(c.cfg, 'reliability_override', null)
  const cap = envelopeCap(source)
  const reliability = pyTruthy(override) ? override : (cap ?? 'HIGH')
  if (evidenceType === 'SYSTEM_ERROR' && reliability !== 'HIGH') throw new Error('SYSTEM_ERROR evidence must have reliability=HIGH')
  const evidence = {
    id: newUuid(),
    obs: pyStr(c.toolOutput),
    reliability,
    source,
    evidence_type: evidenceType,
    freshness: new Date().toISOString(),
  } as Evidence
  c.evidenceStore.observations.push(evidence)
}

// ─── apply_tool_reliability ──────────────────────────────────────────────────

function applyToolReliabilityNode(c: Ctx): void {
  const inferencesOnly = cget(c.cfg, 'apply_to', 'inferences_only') === 'inferences_only'
  const next: Evidence[] = []
  for (const e of [...c.evidenceStore.observations]) {
    if (inferencesOnly && e.evidence_type !== 'INFERENCE') {
      next.push(e)
      continue
    }
    const cap = envelopeCap(e.source)
    if (cap !== null) {
      const cur = RANK[e.reliability]
      if (cur === undefined) throw new Error(`KeyError: ${pyStr(e.reliability)}`)
      const capRank = RANK[cap]!
      next.push(cur > capRank ? { ...e, reliability: FROM_RANK[capRank]! } : e)
    } else {
      next.push(e)
    }
  }
  c.evidenceStore.observations = next
  // Python then sets verification_health.feasibility only `if isinstance(diagnostics, dict)`; a run's diagnostics is a Diagnostics object, so nothing happens
}

// ─── update_world_model ──────────────────────────────────────────────────────

const stripFences = (raw: string): string => raw.replace(/```\w*|```/g, '').trim()

async function inferBeliefs(c: Ctx): Promise<void> {
  if (!c.newObs.length) return
  const complete = c.deps.complete
  if (!complete) return
  const model = c.opts.model ?? 'gpt-4o-mini'
  const obsText = c.newObs.map((o) => `- [${o.id}] ${o.content ?? ''}`).join('\n')
  const prompt =
    'From these observations, infer up to 3 high-confidence beliefs ' +
    'directly and reliably derivable from them. Each belief must cite the observation ' +
    'ID(s) it comes from.\n\n' +
    `Observations:\n${obsText}\n\n` +
    'Respond with JSON only: {"beliefs": [{"statement": "...", "confidence": 0.0, "derived_from": ["obs-id"]}]}'
  try {
    const raw = stripFences(String((await complete(prompt, model)) ?? '').trim())
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainObject(parsed)) throw new TypeError('not an object')
    const beliefs = pyOr(parsed['beliefs'], []) as unknown[]
    for (const ib of beliefs) {
      if (!isPlainObject(ib)) throw new TypeError('belief is not an object')
      const src = pyOr(ib['derived_from'], []) as unknown
      if (pyTruthy(ib['statement']) && pyTruthy(src)) {
        const confidence = pyFloat(Object.prototype.hasOwnProperty.call(ib, 'confidence') ? ib['confidence'] : 0.6)
        const belief: Belief = {
          id: `belief-${newUuid().replace(/-/g, '').slice(0, 8)}`,
          statement: ib['statement'] as string,
          confidence,
          derived_from: src as string[],
          supporting_evidence: [],
          reliability: '',
          recorded_at: new Date().toISOString(),
          applied_contradiction_ids: [],
          pending_sweep: false,
        }
        c.worldModel.addBelief(belief)
      }
    }
  } catch {
    // the generated code ignores any failure of the call, the parse or an addition
  }
}

async function updateWorldModelNode(c: Ctx): Promise<void> {
  const threshold = RANK[String(cget(c.cfg, 'reliability_threshold', 'HIGH'))] ?? 2
  const before = c.worldModel.observations.length
  // integrate_evidence: every stored entry at or above the threshold whose id is not yet an observation (the set of known ids is taken once)
  const known = new Set(c.worldModel.observations.map((o) => o.id))
  for (const entry of c.evidenceStore.observations) {
    if ((RANK[entry.reliability] ?? 0) >= threshold && !known.has(entry.id)) {
      c.worldModel.observations.push({ id: entry.id, content: entry.obs, source: entry.source, recorded_at: isoOrNow(entry.freshness) })
    }
  }
  // recompute_belief_health(world_model, Diagnostics()) writes into a throwaway Diagnostics: nothing to do
  c.worldModel.generation_id += 1 // bump_generation
  c.newObs = c.worldModel.observations.slice(before).map((o) => ({ id: o.id, content: o.content, source: o.source }))
  if (cget(c.cfg, 'integration_mode', '') === 'infer_beliefs') await inferBeliefs(c)
  recomputeBeliefHealth(c.worldModel, c.diagnostics) // the wiring's own `_recompute_belief_health(world_model, diagnostics)`
}

// ─── world_model, hypothesis_set, control_state, task_graph_node ─────────────────────────────────────────────────

function worldModelNode(c: Ctx): void {
  const max = Number(cget(c.cfg, 'max_beliefs_shown', 10))
  c.locals['wm_snapshot'] = {
    generation_id: c.worldModel.generation_id,
    belief_count: c.worldModel.beliefs.length,
    observation_count: c.worldModel.observations.length,
    contradiction_count: c.worldModel.contradictions.length,
    beliefs: c.worldModel.beliefs.slice(0, pySliceEnd(max, c.worldModel.beliefs.length)),
  }
}

/** The end index of a Python `[:n]` slice (a negative n counts from the end). */
const pySliceEnd = (n: number, length: number): number => (n < 0 ? Math.max(0, length + n) : n)

function hypothesisSetNode(c: Ctx): void {
  const max = Number(cget(c.cfg, 'max_hypotheses_shown', 5))
  const failures = new FailureDiagnostics({ failure_mode_library: new FailureModeLibrary([...DEFAULT_FAILURE_MODE_ENTRIES]) })
  generateUpdateHypotheses(c.worldModel, c.evidenceStore, c.hypothesisSet, failures, new MemoryState())
  c.locals['hypothesis_result'] = {
    active_count: c.hypothesisSet.active.length,
    eliminated_count: c.hypothesisSet.eliminated.length,
    diversity_score: computeSourceEntropy(c.hypothesisSet),
    top_hypotheses: c.hypothesisSet.active.slice(0, pySliceEnd(max, c.hypothesisSet.active.length)),
  }
}

function controlStateNode(c: Ctx): void {
  // the node's own code resolves with what the diagnostics and world model alone say ...
  resolveControlState(c.diagnostics, c.worldModel, new FailureDiagnostics())
  // ... and the wiring resolves once more with what only the run holds: failure matches and a reviewer's pending finding
  const cs = resolveControlState(c.diagnostics, c.worldModel, c.run.failureDiagnostics, undefined, c.run.pendingReviewerVerdict)
  c.run.pendingReviewerVerdict = null
  c.run.controlState = cs
  c.locals['control_state'] = cs
}

function taskGraphNode(c: Ctx): void {
  c.locals['task_graph_result'] = {
    validation_errors: validateTaskGraph(c.taskGraph),
    next_task: c.taskGraph.selectUnblockedLeaf(),
  }
}

// ─── verification_gate ───────────────────────────────────────────────────────

function enabledLayers(config: Cfg): Set<string> | null {
  const enabled = cget(config, 'enabled_layers', null)
  if (enabled === null) return null
  if (!pyTruthy(enabled)) return new Set()
  if (typeof enabled === 'string') return new Set([...enabled])
  if (Array.isArray(enabled)) return new Set(enabled.map(String))
  throw new TypeError('verification_gate enabled_layers must be a list')
}

function verificationGateNode(c: Ctx): void {
  const resultKey = cget(c.cfg, 'result_key', 'result')
  if (resultKey !== 'result') c.result = pyOr(pyGet(c.flow, String(resultKey), null), c.result)
  // as the harness runtime does: every layer may run, and one without an input to check is skipped (an empty manifest assumes every tool is there)
  const full = verify(c.result, [], c.assumptions, new EvidenceStore(), undefined as never, c.evidenceStore, c.worldModel)
  const layers = enabledLayers(c.cfg)
  if (layers === null) {
    c.locals['verify_result'] = full
    return
  }
  const filtered = full.layer_results.filter((lr) => layers.has(lr.layer))
  const failed = filtered.filter((lr) => lr.status === 'FAIL')
  const tiers = [...new Set(failed.map((lr) => (LAYER_TIER as Record<string, string>)[lr.layer] ?? 'mechanical'))].sort()
  c.locals['verify_result'] = {
    layer_results: filtered,
    has_critical_failure: failed.length > 0,
    adversarial_passed: full.adversarial_passed,
    critical_failure_tiers: tiers,
  }
}

// ─── recovery_node ───────────────────────────────────────────────────────────

/** Python `switch_strategy`: a new state advanced to the next strategy of `order` (the last one is terminal); it does not carry `recovery_strategy_order`. */
function switchStrategy(s: StrategyState, reason: string, failureClass: string, order: string[]): StrategyState {
  const idx = order.indexOf(s.current_strategy)
  const next = order[Math.min(idx + 1, order.length - 1)] as StrategyType
  return new StrategyState({
    current_strategy: next,
    switch_count: s.switch_count + 1,
    switch_triggers: [...s.switch_triggers, reason],
    prior_strategy_weights: { ...s.prior_strategy_weights },
    completion_history: [...s.completion_history],
    risk_state_history: [...s.risk_state_history],
    stall_reason: s.stall_reason,
    recovery_was_used: true,
    last_failure_class: failureClass,
  })
}

const failedLayersOf = (flow: Flow): unknown[] => {
  const vr = pyOr(pyGet(flow, 'verification_result', null), {}) as Record<string, unknown>
  return pyOr(pyGet(vr, 'failed_layers', null), []) as unknown[]
}

function recoveryNode(c: Ctx): void {
  const strategy = c.strategyState
  if (pyTruthy(cget(c.cfg, 'read_only', false))) {
    if (strategy === null) c.strategyState = new StrategyState()
    return
  }
  const override = cget(c.cfg, 'strategy_order_override', null)
  const order: string[] = pyTruthy(override) ? ([...(override as Iterable<string>)] as string[]) : [...DEFAULT_STRATEGY_ORDER]
  if (strategy === null || !order.includes(strategy.current_strategy)) {
    c.strategyState = new StrategyState({ current_strategy: order[0] as StrategyType })
    return
  }
  const failed = failedLayersOf(c.flow)
  if (failed.length) c.strategyState = switchStrategy(strategy, failed.map(String).join('; '), 'verification_failure', order)
}

// ─── evidence_store_node, experience_store_node ──────────────────────────────

const DEFAULT_TOOLS = ['grep', 'pylint', 'mypy', 'pytest', 'ruff', 'pyright']
const DEFAULT_FALLBACKS: Record<string, string> = { pylint: 'ruff', mypy: 'pyright' }

/** Python `build_manifest()`: availability is whether the host finds the tool (default: none). */
export function buildToolManifest(probe: (tool: string) => boolean = () => false): CanvasToolManifest {
  const entries: CanvasToolManifest['entries'] = {}
  for (const tool of DEFAULT_TOOLS) {
    let available = false
    try {
      available = Boolean(probe(tool))
    } catch {
      available = false
    }
    entries[tool] = { tool_name: tool, available, fallback_tool: DEFAULT_FALLBACKS[tool] ?? null }
  }
  return { entries }
}

function evidenceStoreNode(c: Ctx): void {
  if (c.toolManifest === null) c.toolManifest = buildToolManifest(c.deps.probeTool)
}

function experienceStoreNode(c: Ctx): void {
  const store = c.run.attachedExperienceStore
  if (store === null || !store.available || c.strategyState === null) {
    c.locals['warm_start_result'] = { loaded: false, decompositions_seeded: 0, tool_workflows_seeded: 0, verification_plans_seeded: 0, recovery_sequences_seeded: 0, strategy_weights_loaded: false, class_priors_loaded: false }
    return
  }
  // warm_start(store, strategy_state, None, None, None, None): no failure diagnostics and no decay budget are passed,
  // so a store that holds class priors or weights makes Python raise; an empty store only re-orders the strategies
  const strategy = c.strategyState
  const weights = store.getStrategyWeights()
  for (const [key, weight] of Object.entries(weights)) {
    const type = key.split(':')[0] as StrategyType
    if (DEFAULT_STRATEGY_ORDER.includes(type)) strategy.prior_strategy_weights[type] = (strategy.prior_strategy_weights[type] ?? 0) + weight
  }
  if (Object.keys(store.getClassPriors()).length) throw new TypeError("'NoneType' object has no attribute 'failure_mode_library'")
  const total = Object.values(weights).reduce((a, b) => a + b, 0)
  if (Object.keys(weights).length && total > 0) throw new TypeError("'NoneType' object has no attribute 'confidence_decay_rate'")
  const values = DEFAULT_STRATEGY_ORDER.map((s) => strategy.prior_strategy_weights[s] ?? 0)
  const max = Math.max(...values)
  const exps = values.map((v) => Math.exp(v - max))
  const sum = exps.reduce((a, b) => a + b, 0)
  const probs = exps.map((e) => e / sum)
  const ordered = DEFAULT_STRATEGY_ORDER.map((s, i) => [s, probs[i]!] as const).sort((a, b) => b[1] - a[1]).map(([s]) => s)
  strategy.recovery_strategy_order = ordered
  c.locals['warm_start_result'] = {
    loaded: true,
    decompositions_seeded: 0,
    tool_workflows_seeded: 0,
    verification_plans_seeded: 0,
    recovery_sequences_seeded: 0,
    strategy_weights_loaded: Object.keys(weights).length > 0,
    class_priors_loaded: false,
  }
}

// ─── reviewer_pass ───────────────────────────────────────────────────────────

async function reviewerPassNode(c: Ctx): Promise<void> {
  const review = await reviewerPass(
    c.worldModel, [], c.run.failureDiagnostics, new BeliefDepGraph(), new DepGraphBudget(), c.hypothesisSet, c.taskGraph,
    c.diagnostics, c.evidenceStore, { reopenedTaskIds: [] },
  )
  c.locals['reviewer_result'] = review
  if (review.pending_verdict !== null) c.run.pendingReviewerVerdict = review.pending_verdict
  for (const task of c.taskGraph.tasks) {
    if (review.reopened_task_ids.includes(task.id)) task.status = 'PENDING'
  }
}

// ─── process_concept ─────────────────────────────────────────────────────────

/** Python `process_tools.load_process`: seeds the graph from a registered concept unless tasks under its namespace exist. */
export function loadProcessConcept(conceptId: string, taskGraph: TaskGraph, registry: ProcessRegistry = DEFAULT_REGISTRY): { concept_id: string; seeded_steps: number } {
  const concept = registry.load(conceptId)
  const prefix = `${conceptId}:`
  if (!taskGraph.tasks.some((t: Task) => t.id.startsWith(prefix))) concept.seedTaskGraph(taskGraph)
  return { concept_id: conceptId, seeded_steps: concept.steps.length }
}

// The agent-driven process helpers (Python harness/process_tools.py), served by the node service (`POST /v1/harness/process`).

/** The first actionable step as `get_current_step` gives it, or null. */
export interface ProcessStep {
  id: string
  description: string
  risk_level: string
  expected_tools: string[]
  success_criteria: string[]
}

/** A helper failed as Python's raised: `ValueError` (a step that does not exist or is already COMPLETE). */
export class ProcessValueError extends Error {
  override name = 'ValueError'
}

/** Python `list_processes(registry)`: summary of every concept, sorted by id. */
export function listProcesses(registry: ProcessRegistry = DEFAULT_REGISTRY): { id: string; name: string; description: string; step_count: number }[] {
  return registry.listAvailable().map((id) => {
    const concept = registry.load(id)
    return { id: concept.id, name: concept.name, description: concept.description, step_count: concept.steps.length }
  })
}

/** Python `get_current_step(task_graph)`: the next unblocked PENDING task, or null. */
export function getCurrentStep(taskGraph: TaskGraph): ProcessStep | null {
  const task = taskGraph.selectUnblockedLeaf()
  if (task === null) return null
  return { id: task.id, description: task.description, risk_level: task.risk_level, expected_tools: [], success_criteria: [] }
}

/** Python `load_process(concept_id, task_graph, registry)`: seeds the graph unless the concept's tasks are there (idempotent). Throws ProcessConceptNotFoundError for an unknown concept. */
export function loadProcess(conceptId: string, taskGraph: TaskGraph, registry: ProcessRegistry = DEFAULT_REGISTRY): { concept_id: string; seeded_steps: number; first_step: ProcessStep | null } {
  const { concept_id, seeded_steps } = loadProcessConcept(conceptId, taskGraph, registry)
  return { concept_id, seeded_steps, first_step: getCurrentStep(taskGraph) }
}

/** Python `complete_step(step_id, task_graph)`: marks one task COMPLETE and returns the next step. Throws ProcessValueError for an unknown or already COMPLETE step. */
export function completeStep(stepId: string, taskGraph: TaskGraph): { completed: string; next_step: ProcessStep | null } {
  const task = taskGraph.tasks.find((t: Task) => t.id === stepId)
  if (task === undefined) throw new ProcessValueError(`step_id ${pyRepr(stepId)} not found in task graph`)
  if (task.status === 'COMPLETE') throw new ProcessValueError(`step_id ${pyRepr(stepId)} is already COMPLETE`)
  task.status = 'COMPLETE'
  taskGraph.changed = true
  return { completed: stepId, next_step: getCurrentStep(taskGraph) }
}

function processConceptNode(c: Ctx): void {
  const conceptId = cget(c.cfg, 'concept_id', '')
  c.run.processConceptId = conceptId as string
  if (typeof conceptId !== 'string' || !conceptId) return
  const registry = c.deps.processRegistry ?? DEFAULT_REGISTRY
  if (registry.listAvailable().includes(conceptId)) loadProcessConcept(conceptId, c.taskGraph, registry)
  else c.deps.warn?.(`process concept '${conceptId}' is not registered: no tasks added`)
}

// ─── the wiring around a node ────────────────────────────────────────────────

const NODES: Record<CanvasNodeType, (c: Ctx) => void | Promise<void>> = {
  gather_evidence: gatherEvidenceNode,
  apply_tool_reliability: applyToolReliabilityNode,
  update_world_model: updateWorldModelNode,
  world_model: worldModelNode,
  hypothesis_set: hypothesisSetNode,
  control_state: controlStateNode,
  task_graph_node: taskGraphNode,
  verification_gate: verificationGateNode,
  recovery_node: recoveryNode,
  evidence_store_node: evidenceStoreNode,
  experience_store_node: experienceStoreNode,
  reviewer_pass: reviewerPassNode,
  process_concept: processConceptNode,
}

function flowUpdate(type: CanvasNodeType, c: Ctx): Record<string, unknown> {
  if (pyTruthy(cget(c.cfg, 'read_only', false))) return {}
  switch (type) {
    case 'update_world_model': {
      const base: Record<string, unknown> = { ...(pyOr(pyGet(c.flow, 'world_model_state', null), {}) as Record<string, unknown>) }
      Object.assign(base, c.worldModel.toJSON())
      const observations = c.opts.appendsObservations === false ? [...((pyOr(pyGet(c.flow, 'observations', null), []) as unknown[]) ?? []), ...c.newObs] : c.newObs
      return { world_model_state: base, observations }
    }
    case 'control_state':
      return { control_state: riskSummary(c.locals['control_state'] as ControlState) }
    case 'verification_gate': {
      const vr = c.locals['verify_result'] as { has_critical_failure: boolean; layer_results: { layer: string; status: string }[] }
      if ((c.strategyState?.switch_count ?? 0) >= 2) {
        return { verification_result: { passed: true, failed_layers: [], reason: 'Recovery cap — verification bypassed' } }
      }
      const failed = vr.layer_results.filter((lr) => lr.status === 'FAIL').map((lr) => lr.layer)
      return {
        verification_result: {
          passed: !vr.has_critical_failure,
          failed_layers: failed,
          reason: !vr.has_critical_failure ? 'All layers passed' : `Failed: ${failed.join(', ')}`,
        },
      }
    }
    case 'recovery_node': {
      const failed = failedLayersOf(c.flow)
      const switches = c.strategyState?.switch_count ?? 0
      const strategy = c.strategyState?.current_strategy ?? ''
      const hint = failed.length ? `Recovery strategy: ${strategy}. Fix these verification failures: ${failed.map(String).join('; ')}` : ''
      if (switches >= 2 && failed.length) {
        return {
          loop_break_hint: hint,
          recovery_cap_reached: true,
          verification_result: { passed: true, failed_layers: [], reason: 'Recovery cap — accepting response after 2 retries' },
        }
      }
      return { loop_break_hint: hint }
    }
    default:
      return {}
  }
}

/**
 * Runs one harness canvas node on a run's harness state: the same steps the generated Python function takes. The run is
 * changed in place (the structures a node writes), and the result is what the node adds to the flow state.
 * `flow` is the flow state as a plain object. Throws where the Python code raises.
 */
export async function runCanvasNode(type: CanvasNodeType, run: CanvasRun, config: Cfg, flow: Flow, opts: CanvasNodeOptions = {}): Promise<CanvasNodeResult> {
  const cfg = isPlainObject(config) ? config : {}
  // Seed the world model from the flow state's snapshot on turn 2+ (the run's own is still empty)
  const snap = pyGet(flow, 'world_model_state', null)
  if (pyTruthy(snap) && isPlainObject(snap) && 'observations' in snap && !run.worldModel.observations.length && !run.worldModel.beliefs.length) {
    run.worldModel = WorldModel.fromJSON({
      generation_id: 0, observations: [], beliefs: [], assumptions: [], contradictions: [], environment_change_log: [],
      completeness_flags: {}, stale_flags: {}, ...snap,
    } as never)
  }
  const c: Ctx = {
    run, flow, cfg, opts, deps: opts.deps ?? {},
    worldModel: run.worldModel,
    evidenceStore: run.evidenceStore,
    hypothesisSet: run.hypothesisSet,
    diagnostics: run.diagnostics,
    taskGraph: run.taskGraph,
    strategyState: run.strategyState,
    toolManifest: run.toolManifest,
    toolOutput: pyOr(pyGet(flow, 'tool_output', null), pyGet(flow, String(opts.inputKey ?? 'input'), '')),
    result: pyGet(flow, 'result', {}),
    assumptions: [...run.worldModel.assumptions],
    locals: {},
    newObs: [],
  }
  await NODES[type](c)
  // write back what the node mutated or re-bound
  run.evidenceStore = c.evidenceStore
  run.hypothesisSet = c.hypothesisSet
  if (c.strategyState !== null) run.strategyState = c.strategyState
  run.worldModel = c.worldModel
  run.taskGraph = c.taskGraph
  run.diagnostics = c.diagnostics
  run.toolManifest = c.toolManifest
  return { flowStateUpdate: flowUpdate(type, c), locals: c.locals }
}

/**
 * The harness's action gate that the generated code calls first in a node that acts, once a flow has a control_state
 * node: while the control state is BLOCKED nothing is done and the run halts. Returns the halt, or null when the node may run.
 */
export function canvasActionGate(run: CanvasRun, nodeId: string): CanvasHalt | null {
  const control = run.controlState
  const resolver = (d: Diagnostics, w: WorldModel, f: FailureDiagnostics): ControlState => resolveControlState(d, w, f, w.generation_id)
  const verdict = actionGate(null, control, run.worldModel, run.diagnostics, run.failureDiagnostics, resolver)
  if (verdict === 'PASS') return null
  return {
    reason: 'blocked_state',
    missing_info: control.block_mask.length
      ? control.block_mask.map((b) => `${b.recovery_action_class} (${b.dimension})`)
      : ['human clarification required'],
    current_task_summary: `node ${pyRepr(nodeId)} was not run: the control state is BLOCKED`,
  }
}
