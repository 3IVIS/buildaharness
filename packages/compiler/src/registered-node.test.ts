// @vitest-environment node
// No export implements registered_node yet: each compiler must say so and write no code.
import { describe, it, expect } from 'vitest'
import { compileSpec, CompileError, RUNTIMES } from './compile'

const spec = {
  spec_version: '1.0.0',
  id: 'greet-flow',
  nodes: [
    { id: 'input', type: 'input', output_schema: { type: 'object', properties: { name: { type: 'string' } } } },
    { id: 'hello', type: 'registered_node', node_id: 'example.greet', node_version: 1, input_map: { name: '$.state.name' } },
    { id: 'output', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'input', to: 'hello' },
    { type: 'direct', from: 'hello', to: 'output' },
  ],
}

describe('registered_node is refused by every export', () => {
  it.each(RUNTIMES)('%s', (runtime) => {
    let error: unknown
    try {
      compileSpec(spec, runtime)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(CompileError)
    expect((error as CompileError).status).toBe(422)
    expect((error as CompileError).message).toContain("node 'hello': registered_node cannot be exported yet")
  })
})
