// @vitest-environment node
// What the exports accept of a registered_node, and that each of them calls the node service for it.
import { describe, it, expect } from 'vitest'
import { compileSpec, CompileError, RUNTIMES } from './compile'
import type { NodeCatalogue } from './registered-nodes'

const support = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' }
const catalogue: NodeCatalogue = { nodes: [{ id: 'test.counter', version: 1, kind: 'code', support }] }

const step = { id: 'count', type: 'registered_node', node_id: 'test.counter', node_version: 1, input_map: { name: '$.state.name' }, output_map: { total: 'total' } }
const flow = (node: Record<string, unknown> = step) => ({
  spec_version: '1.0.0',
  id: 'count-flow',
  state_schema: { type: 'object', properties: { name: { type: 'string' }, total: { type: 'number' } } },
  nodes: [{ id: 'input', type: 'input' }, node, { id: 'output', type: 'output' }],
  edges: [
    { type: 'direct', from: 'input', to: 'count' },
    { type: 'direct', from: 'count', to: 'output' },
  ],
})

const refusal = (spec: unknown, runtime: string, nodes = catalogue): string => {
  try {
    compileSpec(spec, runtime, nodes)
  } catch (error) {
    expect(error).toBeInstanceOf(CompileError)
    expect((error as CompileError).status).toBe(422)
    return (error as CompileError).message
  }
  throw new Error('it compiled')
}

describe.each(RUNTIMES)('registered_node in %s', (runtime) => {
  it('is exported as a call to the node service', () => {
    const { code } = compileSpec(flow(), runtime, catalogue)
    expect(code).toContain('test.counter')
    expect(code).toContain(runtime === 'mastra' ? '/v1/run' : 'from buildaharness_nodes import call_node')
  })

  it('is refused when the node is unknown, not code, or does not support the target', () => {
    expect(refusal(flow(), runtime, { nodes: [] })).toContain('there is no registered node test.counter@1')
    expect(refusal(flow(), runtime, { nodes: [{ ...catalogue.nodes[0]!, kind: 'model' }] })).toContain('only code nodes')
    expect(refusal(flow(), runtime, { nodes: [{ ...catalogue.nodes[0]!, support: { ...support, [runtime]: 'missing' } }] })).toContain('does not support')
  })

  it('is refused when its wiring cannot be exported', () => {
    expect(refusal(flow({ ...step, input_map: { name: 'literal' } }), runtime)).toContain('$.state path')
    expect(refusal(flow({ ...step, output_map: undefined }), runtime)).toContain('needs an output_map')
    expect(refusal(flow({ ...step, output_map: { total: 'elsewhere' } }), runtime)).toContain('state_schema.properties')
  })
})
