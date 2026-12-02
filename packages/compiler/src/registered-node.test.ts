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

describe('code steps imported into the Mastra export (code_nodes)', () => {
  const imported = { mode: 'import' as const, module: './steps.mjs' }
  const map = {
    id: 'each',
    type: 'map_nodes',
    over: '$.state.names',
    output_key: 'total',
    steps: [{ id: 'one', node_id: 'test.counter', node_version: 1, input_map: { name: '$.item' } }],
  }
  const mapFlow = () => ({ ...flow(map), state_schema: { type: 'object', properties: { names: { type: 'array' }, total: { type: 'array' } } } })

  it('is the default to call the service; the option replaces the call by an import', () => {
    const service = compileSpec(flow(), 'mastra', catalogue).code
    const { code } = compileSpec(flow(), 'mastra', catalogue, imported)
    expect(service).toContain('/v1/run')
    expect(service).not.toContain('_codeNodes')
    expect(code).toContain('import * as _codeNodes from "./steps.mjs"')
    expect(code).toContain('"test.counter@1": "test_counter"')
    expect(code).not.toContain('/v1/run')
    expect(code).not.toContain('NODE_SERVICE')
  })

  it('names the export per node, by id and version', () => {
    const named = (exports: Record<string, string>) => compileSpec(flow(), 'mastra', catalogue, { ...imported, exports }).code
    expect(named({ 'test.counter': 'counter' })).toContain('"test.counter@1": "counter"')
    expect(named({ 'test.counter': 'a', 'test.counter@1': 'b' })).toContain('"test.counter@1": "b"')
  })

  it('imports for a map_nodes code step too', () => {
    const { code } = compileSpec(mapFlow(), 'mastra', catalogue, imported)
    expect(code).toContain('import * as _codeNodes')
    expect(code).not.toContain('/v1/run')
  })

  it('writes no import when the flow has no code step', () => {
    const none = { ...flow(), nodes: [{ id: 'input', type: 'input' }, { id: 'output', type: 'output' }], edges: [{ type: 'direct', from: 'input', to: 'output' }] }
    expect(compileSpec(none, 'mastra', catalogue, imported).code).not.toContain('_codeNodes')
  })

  it('refuses other targets, a bad option, and a map step that needs approval', () => {
    const refused = (runtime: string, option: unknown, nodes = catalogue) => {
      try {
        compileSpec(flow(), runtime, nodes, option)
      } catch (error) {
        return (error as CompileError).message
      }
      throw new Error('it compiled')
    }
    for (const runtime of ['langgraph', 'crewai', 'microsoft_agent_framework']) expect(refused(runtime, imported)).toContain('only exported for mastra')
    expect(refused('mastra', 'import')).toContain('code_nodes must be an object')
    expect(refused('mastra', { mode: 'import' })).toContain('code_nodes.module')
    expect(refused('mastra', { ...imported, module: './a\nb' })).toContain('code_nodes.module')
    expect(refused('mastra', { ...imported, exports: { 'test.counter': 'a-b' } })).toContain('must be an identifier')
    const approving = { nodes: [{ ...catalogue.nodes[0]!, approval: 'required' }] }
    expect(() => compileSpec(mapFlow(), 'mastra', approving, imported)).toThrow(/needs approval, which a step imported into a map cannot ask for/)
  })

  it('suspends before a step that needs approval, and runs it only when resumed with approved: true', () => {
    const approving = { nodes: [{ ...catalogue.nodes[0]!, approval: 'required' }] }
    const { code } = compileSpec(flow(), 'mastra', approving, imported)
    expect(code).toContain('await suspend({ approval: { node: "test.counter@1", step: "count", input } })')
    expect(code).toContain('resumeData.approved !== true')
    expect(code).toContain('input, {}, "count", true)')
    // a step that needs none is not gated, and the service call has no gate either
    expect(compileSpec(flow(), 'mastra', catalogue, imported).code).not.toContain('suspend({ approval')
    expect(compileSpec(flow(), 'mastra', approving).code).not.toContain('suspend({ approval')
  })

  it('writes a hostile module specifier as a string, not as code', () => {
    const { code } = compileSpec(flow(), 'mastra', catalogue, { ...imported, module: './x"; process.exit(1); //' })
    expect(code).toContain('from "./x\\"; process.exit(1); //"')
  })
})
