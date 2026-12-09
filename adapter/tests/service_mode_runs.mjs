// Used by test_harness_service_mode.py: turns the starting state of each canvas-node case (Python-shaped, in
// packages/harness/fixtures/canvas-nodes/canvas-nodes.json) into a serialized run that POST /v1/harness/runs imports.
// Writes {"<case index>": <serialized run>} as JSON on stdout. Needs packages/harness built.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BeliefDepGraph, CallerState, ControlState, Diagnostics, EvidenceStore, FailureDiagnostics, HypothesisSet, InMemoryExperienceStore,
  MemoryState, OutputContract, StrategyState, TaskGraph, WorldModel, createCanvasRun, serializeCanvasRun,
} from '@buildaharness/harness'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, '../../packages/harness/fixtures/canvas-nodes/canvas-nodes.json'), 'utf8'))

function buildRun(id, c) {
  const run = createCanvasRun(id)
  const s = c.expected.init_state
  if (s.world_model) run.worldModel = WorldModel.fromJSON(s.world_model)
  if (s.evidence_store) run.evidenceStore = EvidenceStore.fromJSON(s.evidence_store)
  if (s.hypothesis_set) run.hypothesisSet = HypothesisSet.fromJSON(s.hypothesis_set)
  if (s.diagnostics) run.diagnostics = Diagnostics.fromJSON(s.diagnostics)
  if (s.control_state) run.controlState = ControlState.fromJSON(s.control_state)
  if (s.task_graph) run.taskGraph = TaskGraph.fromJSON(s.task_graph)
  // a recovery node's strategy_order_override may name strategies outside the six the strict schema lists
  if (s.strategy_state) run.strategyState = new StrategyState(s.strategy_state)
  if (s.failure_diagnostics) run.failureDiagnostics = FailureDiagnostics.fromJSON(s.failure_diagnostics)
  if (s.memory_state) run.memoryState = MemoryState.fromJSON(s.memory_state)
  if (s.belief_dep_graph) run.beliefDepGraph = BeliefDepGraph.fromJSON(s.belief_dep_graph)
  if (s.caller_state) run.callerState = CallerState.fromJSON(s.caller_state)
  if (s.output_contract) run.outputContract = OutputContract.fromJSON(s.output_contract)
  if ('pending_reviewer_verdict' in s) run.pendingReviewerVerdict = s.pending_reviewer_verdict ?? null
  if ('process_concept_id' in s) run.processConceptId = s.process_concept_id ?? null
  if ('tool_manifest' in s) run.toolManifest = s.tool_manifest ?? null
  const store = c.init.experience_store
  if (store === 'unavailable') {
    run.attachedExperienceStore = { ...new InMemoryExperienceStore(), available: false }
  } else if (store) {
    const mem = new InMemoryExperienceStore()
    for (const [k, v] of Object.entries(store.strategy_weights ?? {})) mem.setStrategyWeight(k, v)
    for (const [k, v] of Object.entries(store.class_priors ?? {})) mem.setClassPrior(k, v)
    run.attachedExperienceStore = mem
  }
  return run
}

const out = {}
fixture.cases.forEach((c, i) => {
  out[i] = serializeCanvasRun(buildRun(`case-${i}`, c))
})
process.stdout.write(JSON.stringify(out))
