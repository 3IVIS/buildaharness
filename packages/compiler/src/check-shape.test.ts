// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { compileMastra } from './mastra'
import { SpecError } from './check-shape'

describe('input the compiler cannot read', () => {
  it.each([
    { nodes: [{ type: 'input' }], edges: [] },
    { nodes: [{ id: 'a' }], edges: [] },
    { nodes: ['a'], edges: [] },
    { nodes: [], edges: {} },
    { nodes: [{ id: 'a', type: 'input' }], edges: [], tools: 'x' },
    { nodes: [{ id: 'a', type: 'input' }], edges: [], agents: [1] },
  ])('rejects %j', (spec) => {
    expect(() => compileMastra(spec as never)).toThrow(SpecError)
  })

  it('answers an empty spec as the Python compiler did', () => {
    expect(compileMastra({ nodes: [], edges: [] })).toEqual({ code: '// Empty spec — no nodes to compile.\n', warnings: [] })
  })

  it('writes a stub and a warning for a node type it does not know', () => {
    const { code, warnings } = compileMastra({ id: 'x', nodes: [{ id: 'a', type: 'annotation' }, { id: 'b', type: 'mystery' }], edges: [] })
    expect(code).toContain('// TODO: implement mystery step')
    expect(code).toContain('// No input node found — chain manually')
    expect(warnings).toEqual(["Node type 'mystery' ('b'): stub step emitted"])
  })
})
