// The node-level differential for the harness canvas nodes: every case in fixtures/canvas-nodes/canvas-nodes.json was
// captured by running the Python text of that node (the compiler's former local-mode harness-nodes.ts + harness-wiring.ts) on Python harness state
// (frozen, see fixtures/canvas-nodes/README.md). Here the TypeScript node starts from the same state and flow state and must end in the same one.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorldModel } from '../state/world-model.js'
import { EvidenceStore } from '../state/evidence-store.js'
import { HypothesisSet } from '../state/hypothesis-set.js'
import { Diagnostics } from '../state/diagnostics.js'
import { ControlState } from '../state/control-state.js'
import { TaskGraph } from '../state/task-graph.js'
import { StrategyState } from '../state/strategy-state.js'
import { FailureDiagnostics } from '../state/failure-diagnostics.js'
import { MemoryState } from '../state/memory-state.js'
import { BeliefDepGraph } from '../state/world-model.js'
import { CallerState } from '../state/caller-state.js'
import { OutputContract } from '../state/output-contract.js'
import { InMemoryExperienceStore } from '../state/experience-store.js'
import { canvasActionGate, createCanvasRun, runCanvasNode, type CanvasNodeType, type CanvasRun } from './canvas-nodes.js'

interface Expected {
  init_state: Record<string, unknown>
  state: Record<string, unknown>
  flow_state_update?: Record<string, unknown>
  locals?: Record<string, unknown>
  error?: string
  halt?: unknown
  prompts?: string[]
}
interface Case {
  name: string
  type: string
  kind: 'node' | 'action_gate'
  config: Record<string, unknown>
  flow: Record<string, unknown>
  appends: boolean
  model: string
  llm?: string
  tools_found?: string[]
  node_id?: string
  init: Record<string, unknown>
  state_names: string[]
  expected: Expected
}

const FIXTURE = JSON.parse(readFileSync(join(__dirname, '../../fixtures/canvas-nodes/canvas-nodes.json'), 'utf8')) as { cases: Case[] }

// ── the comparison form (the same as canon() in run_py_canvas_nodes.py) ──────────────────────────────────────────────
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const BELIEF = /^belief-[0-9a-f]{8}$/

function canon(value: unknown, window: [number, number]): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isInteger(value) ? value : Number(value.toFixed(9))
  if (typeof value === 'string') {
    if (UUID.test(value)) return '<uuid>'
    if (BELIEF.test(value)) return '<belief-id>'
    if (ISO.test(value)) {
      const t = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`)
      if (!Number.isNaN(t)) return t / 1000 >= window[0] - 2 && t / 1000 <= window[1] + 2 ? '<now>' : new Date(t).toISOString()
    }
    return value
  }
  if (Array.isArray(value)) return value.map((v) => canon(v, window))
  if (typeof value === 'object') {
    const o = value as { toJSON?: () => unknown }
    const plain = typeof o.toJSON === 'function' ? o.toJSON() : value
    return Object.fromEntries(Object.entries(plain as Record<string, unknown>).map(([k, v]) => [k, canon(v, window)]))
  }
  throw new TypeError(`cannot project ${typeof value}`)
}

/** The Python-only keys that no TypeScript structure has (a belief's `contradicts`, a task's extras). */
function pruneToTs(value: unknown): unknown {
  return value
}

// ── building and reading a run ───────────────────────────────────────────────────────────────────────────────────────
function buildRun(c: Case): CanvasRun {
  const run = createCanvasRun('run-1')
  const s = c.expected.init_state as Record<string, never>
  if (s['world_model']) run.worldModel = WorldModel.fromJSON(s['world_model'])
  if (s['evidence_store']) run.evidenceStore = EvidenceStore.fromJSON(s['evidence_store'])
  if (s['hypothesis_set']) run.hypothesisSet = HypothesisSet.fromJSON(s['hypothesis_set'])
  if (s['diagnostics']) run.diagnostics = Diagnostics.fromJSON(s['diagnostics'])
  if (s['control_state']) run.controlState = ControlState.fromJSON(s['control_state'])
  if (s['task_graph']) run.taskGraph = TaskGraph.fromJSON(s['task_graph'])
  // not fromJSON: a recovery_node's strategy_order_override may name strategies outside the six the schema lists
  if (s['strategy_state']) run.strategyState = new StrategyState(s['strategy_state'])
  if (s['failure_diagnostics']) run.failureDiagnostics = FailureDiagnostics.fromJSON(s['failure_diagnostics'])
  if (s['memory_state']) run.memoryState = MemoryState.fromJSON(s['memory_state'])
  if (s['belief_dep_graph']) run.beliefDepGraph = BeliefDepGraph.fromJSON(s['belief_dep_graph'])
  if (s['caller_state']) run.callerState = CallerState.fromJSON(s['caller_state'])
  if (s['output_contract']) run.outputContract = OutputContract.fromJSON(s['output_contract'])
  if ('pending_reviewer_verdict' in s) run.pendingReviewerVerdict = (s['pending_reviewer_verdict'] as never) ?? null
  if ('process_concept_id' in s) run.processConceptId = (s['process_concept_id'] as never) ?? null
  if ('tool_manifest' in s) run.toolManifest = (s['tool_manifest'] as never) ?? null
  const store = c.init['experience_store']
  if (store === 'unavailable') {
    run.attachedExperienceStore = { ...new InMemoryExperienceStore(), available: false } as never
  } else if (store) {
    const mem = new InMemoryExperienceStore()
    const spec = store as { strategy_weights?: Record<string, number>; class_priors?: Record<string, number> }
    for (const [k, v] of Object.entries(spec.strategy_weights ?? {})) mem.setStrategyWeight(k, v)
    for (const [k, v] of Object.entries(spec.class_priors ?? {})) mem.setClassPrior(k, v)
    run.attachedExperienceStore = mem
  }
  return run
}

function dump(run: CanvasRun, names: string[]): Record<string, unknown> {
  const all: Record<string, unknown> = {
    world_model: run.worldModel, evidence_store: run.evidenceStore, hypothesis_set: run.hypothesisSet, diagnostics: run.diagnostics,
    control_state: run.controlState, task_graph: run.taskGraph, strategy_state: run.strategyState, failure_diagnostics: run.failureDiagnostics,
    memory_state: run.memoryState, belief_dep_graph: run.beliefDepGraph, caller_state: run.callerState, output_contract: run.outputContract,
    process_concept_id: run.processConceptId, pending_reviewer_verdict: run.pendingReviewerVerdict, tool_manifest: run.toolManifest,
  }
  return Object.fromEntries(names.map((n) => [n, all[n]]))
}

/** Layer details are free text that differs between the two verifiers (a known, listed difference); the rest is compared. */
function withoutDetails(v: unknown): unknown {
  const o = v as { layer_results?: { layer: string; status: string; detail?: string }[] }
  if (!o || !Array.isArray(o.layer_results)) return v
  return { ...o, layer_results: o.layer_results.map(({ layer, status }) => ({ layer, status })) }
}

describe('harness canvas nodes against the Python text they replace', () => {
  it('has a case for every node type and the action gate', () => {
    const types = new Set(FIXTURE.cases.map((c) => c.type))
    expect([...types].sort()).toEqual([
      'action_gate', 'apply_tool_reliability', 'control_state', 'evidence_store_node', 'experience_store_node', 'gather_evidence',
      'hypothesis_set', 'process_concept', 'recovery_node', 'reviewer_pass', 'task_graph_node', 'update_world_model',
      'verification_gate', 'world_model',
    ])
  })

  it.each(FIXTURE.cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const run = buildRun(c)
    const before = canon(dump(run, c.state_names), [0, 0]) as Record<string, unknown>
    const prompts: string[] = []
    const start = Date.now() / 1000

    if (c.kind === 'action_gate') {
      const halt = canvasActionGate(run, c.node_id as string)
      const window: [number, number] = [start, Date.now() / 1000]
      expect(halt).toEqual(c.expected.halt)
      expectState(run, c, before, window)
      return
    }

    const warnings: string[] = []
    const outcome = runCanvasNode(c.type as CanvasNodeType, run, c.config, c.flow, {
      inputKey: 'input',
      appendsObservations: c.appends,
      model: c.model,
      deps: {
        complete: async (prompt, model) => {
          prompts.push(prompt)
          expect(model).toBe(c.model)
          if (c.llm === undefined || c.llm === 'RAISE') throw new Error('model unavailable')
          return c.llm
        },
        probeTool: (tool) => (c.tools_found ?? []).includes(tool),
        warn: (m) => warnings.push(m),
      },
    })
    if (c.expected.error) {
      await expect(outcome).rejects.toThrow()
      return
    }
    const result = await outcome
    const window: [number, number] = [start, Date.now() / 1000]
    expect(canon(result.flowStateUpdate, window)).toEqual(c.expected.flow_state_update)
    const locals = Object.fromEntries(Object.entries(result.locals).map(([k, v]) => [k, k === 'verify_result' ? withoutDetails(canon(v, window)) : canon(v, window)]))
    const wantLocals = Object.fromEntries(Object.entries(c.expected.locals ?? {}).map(([k, v]) => [k, k === 'verify_result' ? withoutDetails(v) : v]))
    expect(locals).toEqual(wantLocals)
    expect(prompts).toEqual(c.expected.prompts ?? [])
    expectState(run, c, before, window)
  })
})

function expectState(run: CanvasRun, c: Case, before: Record<string, unknown>, window: [number, number]): void {
  const after = canon(dump(run, c.state_names), window) as Record<string, unknown>
  for (const name of c.state_names) {
    const want = name in c.expected.state ? c.expected.state[name] : before[name]
    expect({ [name]: pruneToTs(after[name]) }).toEqual({ [name]: pruneToTs(want) })
  }
}

// The ready-made envelope table of adapter/harness/tool_reliability.py (TOOL_RELIABILITY_ENVELOPES, get_envelope): the
// fixture above only has grep, so this runs the node on a HIGH observation of every source of the table, and of a tool
// that has no envelope. Values captured from the Python table on 2026-12-10 (adapter/tests/test_harness_p1.py T07, T08).
describe('apply_tool_reliability: the ready-made envelopes', () => {
  const PYTHON_CAPS: [string, string][] = [
    ['grep', 'LOW'],
    ['linter', 'MEDIUM'],
    ['type_checker', 'MEDIUM'],
    ['unit_test_runner', 'HIGH'],
    ['integration_test_runner', 'HIGH'],
    ['completely_unknown_custom_tool', 'HIGH'],
  ]
  it.each(PYTHON_CAPS)('a HIGH observation from %s ends at %s', async (source, expected) => {
    const run = createCanvasRun('run-env')
    run.evidenceStore = EvidenceStore.fromJSON({
      observations: [{ id: 'a', obs: 'o', reliability: 'HIGH', source, evidence_type: 'OBSERVATION', freshness: '2025-01-01T00:00:00+00:00' }],
      tool_reliability_envelopes: {},
      tool_availability_manifest: {},
    })
    await runCanvasNode('apply_tool_reliability', run, { apply_to: 'all' }, {}, {
      inputKey: 'input',
      appendsObservations: false,
      model: '',
      deps: { complete: async () => '', probeTool: () => false, warn: () => undefined },
    })
    expect(run.evidenceStore.observations.map((e) => e.reliability)).toEqual([expected])
  })
})
