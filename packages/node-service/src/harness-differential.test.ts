// @vitest-environment node
// The 116 Python-captured canvas-node cases (packages/harness/fixtures/canvas-nodes), driven through the HTTP endpoints of the
// service instead of the functions: the starting state is imported with POST /v1/harness/runs, the node runs with POST
// /v1/harness/node (or the gate with /action-gate), and the state is read back with GET /v1/harness/runs/<id>. The run
// store keeps nothing in memory (cacheRuns: 0), so every call reads the run from its file: serialization, the file and the
// run id carry the state, and the outcome must equal what the fixtures record.
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BeliefDepGraph, CallerState, ControlState, deserializeCanvasRun, Diagnostics, EvidenceStore, FailureDiagnostics, HypothesisSet,
  InMemoryExperienceStore, MemoryState, OutputContract, StrategyState, TaskGraph, WorldModel, createCanvasRun, serializeCanvasRun,
  type CanvasRun,
} from '@buildaharness/harness'
import { createRegistry } from '../../nodes/src/index'
import { createNodeService } from './service'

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

const FIXTURE = JSON.parse(readFileSync(join(__dirname, '../../harness/fixtures/canvas-nodes/canvas-nodes.json'), 'utf8')) as { cases: Case[] }

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const BELIEF = /^belief-[0-9a-f]{8}$/

/** The comparison form of run_py_canvas_nodes.py: instants made while the node ran, ids, 9 decimal places. */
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

function buildRun(id: string, c: Case): CanvasRun {
  const run = createCanvasRun(id)
  const s = c.expected.init_state as Record<string, never>
  if (s['world_model']) run.worldModel = WorldModel.fromJSON(s['world_model'])
  if (s['evidence_store']) run.evidenceStore = EvidenceStore.fromJSON(s['evidence_store'])
  if (s['hypothesis_set']) run.hypothesisSet = HypothesisSet.fromJSON(s['hypothesis_set'])
  if (s['diagnostics']) run.diagnostics = Diagnostics.fromJSON(s['diagnostics'])
  if (s['control_state']) run.controlState = ControlState.fromJSON(s['control_state'])
  if (s['task_graph']) run.taskGraph = TaskGraph.fromJSON(s['task_graph'])
  // a recovery node's strategy_order_override may name strategies outside the six the strict schema lists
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

/** Layer details are free text that differs between the two verifiers (a listed difference); the rest is compared. */
function withoutDetails(v: unknown): unknown {
  const o = v as { layer_results?: { layer: string; status: string; detail?: string }[] }
  if (!o || !Array.isArray(o.layer_results)) return v
  return { ...o, layer_results: o.layer_results.map(({ layer, status }) => ({ layer, status })) }
}

const SECRET = 'a-secret-for-the-harness-test'
const AUTH = `Bearer ${SECRET}`

let dir: string
let current: Case | undefined
let prompts: string[] = []
let warnings: string[] = []
let service: ReturnType<typeof createNodeService>

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
  const reply = await service.handle(method, path, AUTH, async () => (body === undefined ? '' : JSON.stringify(body)))
  // what the wire would carry
  return { status: reply.status, body: JSON.parse(JSON.stringify(reply.body)) }
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'harness-differential-'))
  service = createNodeService({
    registry: createRegistry([]),
    secret: SECRET,
    dataDir: dir,
    harness: {
      cacheRuns: 0,
      complete: async (prompt, model) => {
        prompts.push(prompt)
        expect(model).toBe(current!.model)
        if (current!.llm === undefined || current!.llm === 'RAISE') throw new Error('model unavailable')
        return current!.llm
      },
      probeTool: (tool) => (current!.tools_found ?? []).includes(tool),
      warn: (m) => warnings.push(m),
    },
  })
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function stateOf(id: string): Promise<CanvasRun> {
  const read = await call('GET', `/v1/harness/runs/${id}`)
  expect(read.status).toBe(200)
  return deserializeCanvasRun(read.body['run'])
}

describe('the 116 canvas-node cases through the HTTP endpoints', () => {
  it('has the whole fixture', () => {
    expect(FIXTURE.cases).toHaveLength(116)
  })

  it.each(FIXTURE.cases.map((c, i) => [c.name, c, `case-${i}`] as const))('%s', async (_name, c, id) => {
    current = c
    prompts = []
    warnings = []
    const run = buildRun(id, c)
    const before = canon(dump(run, c.state_names), [0, 0]) as Record<string, unknown>
    const imported = await call('POST', '/v1/harness/runs', { protocol: 1, run_id: id, run: serializeCanvasRun(run) })
    expect(imported.status).toBe(200)
    const start = Date.now() / 1000

    let halt: unknown
    if (c.kind === 'action_gate') {
      const gate = await call('POST', '/v1/harness/action-gate', { protocol: 1, run_id: id, node_id: c.node_id })
      expect(gate.status).toBe(200)
      halt = gate.body['halt']
      expect(halt ?? null).toEqual(c.expected.halt ?? null)
    } else {
      const reply = await call('POST', '/v1/harness/node', {
        protocol: 1, run_id: id, node_type: c.type, config: c.config, flow: c.flow, input_key: 'input', appends_observations: c.appends, model: c.model,
      })
      if (c.expected.error) {
        expect(reply.status).toBe(422)
        expect(reply.body['code']).toBe('node_failed')
        // where Python raised the run stops; the service leaves it as it was before the call
        const after = canon(dump(await stateOf(id), c.state_names), [0, 0])
        expect(after).toEqual(before)
        return
      }
      expect(reply.status).toBe(200)
      expect(reply.body['halt']).toBeNull()
      const window: [number, number] = [start, Date.now() / 1000]
      expect(canon(reply.body['flow_state_update'], window)).toEqual(c.expected.flow_state_update)
      const locals = Object.fromEntries(Object.entries(reply.body['locals']).map(([k, v]) => [k, k === 'verify_result' ? withoutDetails(canon(v, window)) : canon(v, window)]))
      const wantLocals = Object.fromEntries(Object.entries(c.expected.locals ?? {}).map(([k, v]) => [k, k === 'verify_result' ? withoutDetails(v) : v]))
      expect(locals).toEqual(wantLocals)
      expect(prompts).toEqual(c.expected.prompts ?? [])
    }
    const window: [number, number] = [start, Date.now() / 1000]
    const after = canon(dump(await stateOf(id), c.state_names), window) as Record<string, unknown>
    for (const name of c.state_names) {
      const want = name in c.expected.state ? c.expected.state[name] : before[name]
      expect({ [name]: after[name] }).toEqual({ [name]: want })
    }
  })
})
