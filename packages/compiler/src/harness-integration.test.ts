// @vitest-environment node
// What each compiler does with a harness-enabled flow: a function (or task, or step) per harness node, wired to the
// run's harness state, and none of that for a flow without harness nodes.
import { describe, it, expect } from 'vitest'
import { compileLangGraph } from './langgraph'
import { compileCrewAI } from './crewai'
import { compileMaf } from './maf'
import { compileMastra } from './mastra'
import type { RawSpec } from './types'

const NODE_TYPES: Array<[string, Record<string, unknown>]> = [
  ['gather_evidence', { source_tool: 'linter', evidence_type: 'OBSERVATION' }],
  ['apply_tool_reliability', { apply_to: 'inferences_only' }],
  ['update_world_model', { reliability_threshold: 'HIGH' }],
  ['world_model', { display_mode: 'summary', max_beliefs_shown: 10 }],
  ['hypothesis_set', { max_hypotheses_shown: 5 }],
  ['control_state', {}],
  ['task_graph_node', {}],
  ['verification_gate', {}],
  ['recovery_node', {}],
  ['evidence_store_node', {}],
  ['experience_store_node', {}],
  ['reviewer_pass', {}],
]

const harnessSpec = (type: string, harness_config: Record<string, unknown>, id = 'wm-1'): RawSpec => ({
  spec_version: '1.0.0',
  id: 'harness-test-flow',
  name: 'Harness Test Flow',
  harness_meta: { harness_version: '1.0.0', enabled: true },
  nodes: [{ id: 'in', type: 'input', output_schema: {} }, { id, type, harness_config }, { id: 'out', type: 'output' }],
  edges: [{ id: 'e1', type: 'direct', from: 'in', to: id }, { id: 'e2', type: 'direct', from: id, to: 'out' }],
  state_schema: { properties: { tool_output: { type: 'string' }, result: { type: 'object' } } },
})

const plainSpec = (): RawSpec => ({
  spec_version: '1.0.0',
  id: 'plain-flow',
  name: 'Plain Flow',
  nodes: [{ id: 'in', type: 'input', output_schema: {} }, { id: 'out', type: 'output' }],
  edges: [{ id: 'e1', type: 'direct', from: 'in', to: 'out' }],
  state_schema: { properties: { input: { type: 'string' } } },
})

const worldModel = () => harnessSpec('world_model', { display_mode: 'summary', max_beliefs_shown: 10 })

/**
 * The Python-target compilers: where the run's harness state is built, how a node shows up in the code, and what shows that a
 * node of a given type was compiled as a harness node.
 */
const PYTHON = [
  {
    runtime: 'LangGraph', compile: compileLangGraph, unit: ['def node_wm_1('],
    setup: 'def _harness_start(state) -> dict:',
    nodeMark: (_type: string) => '_hn = _harness_node(',
  },
  {
    runtime: 'CrewAI', compile: compileCrewAI, unit: ['task_wm_1', 'Task('],
    setup: 'def _new_harness_state():',
    // control_state is carried out in Python (a call to the service); the other harness nodes are tasks for a model
    nodeMark: (type: string) => (type === 'control_state' ? '_hn = _harness_node(' : `Harness ${type} node executed`),
  },
  {
    runtime: 'Microsoft Agent Framework', compile: compileMaf, unit: ['wm_1'],
    setup: 'def _harness_run_of_flow() -> str:',
    nodeMark: (_type: string) => '_hn = _harness_node(',
  },
]

describe.each(PYTHON)('$runtime harness flows', ({ compile, unit, setup, nodeMark }) => {
  it('sets up the run through the node service client and gives the harness node its own unit', () => {
    const code = compile(worldModel()).code
    expect(code).toContain('from buildaharness_harness_client import')
    expect(code).not.toContain('from harness.')
    for (const expected of [setup, ...unit]) expect(code).toContain(expected)
  })

  it('adds no harness code to a flow without harness nodes', () => {
    const code = compile(plainSpec()).code
    expect(code).not.toContain('_harness_state')
    expect(code).not.toContain('HarnessRunState')
    expect(code).not.toContain('buildaharness_harness_client')
  })

  it.each(NODE_TYPES)('compiles a %s node as a harness node', (type, config) => {
    const code = compile(harnessSpec(type, config, `node-${type}`)).code
    expect(code).toContain('buildaharness_harness_client')
    expect(code).toContain(nodeMark(type))
  })
})

describe('Mastra harness flows', () => {
  it('turns a harness node into a step that passes the state through', () => {
    const code = compileMastra(worldModel()).code
    expect(code).toContain('const wm1Step = createStep(')
    expect(code).toContain('.then(wm1Step)')
    expect(code.toLowerCase()).toContain('harness')
  })

  it('adds no harness API to a flow without harness nodes', () => {
    expect(compileMastra(plainSpec()).code).not.toContain('HARNESS_API_URL')
  })

  it.each(NODE_TYPES)('compiles a %s node into a harness step', (type, config) => {
    const code = compileMastra(harnessSpec(type, config, `node-${type}`)).code
    expect(code).toContain(`node-${type}`)
    expect(code).toContain(`// Harness node: ${type} `)
  })
})
