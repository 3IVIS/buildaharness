import { describe, it, expect } from 'vitest'
import { nodeLevel, matrixModule, outputs } from './gen-support.mjs'

const support = {
  runtimes: ['langgraph'],
  nodes: { llm_call: { claim: { langgraph: 'full' }, result: { langgraph: 'weak' } } },
}

describe('support tables', () => {
  it('claims a level only as far as the export test showed it', () => {
    expect(nodeLevel('full', 'pass')).toBe('full')
    expect(nodeLevel('partial', 'pass')).toBe('partial')
    expect(nodeLevel('full', 'weak')).toBe('partial')
    expect(nodeLevel('full', 'fail')).toBe('missing')
    expect(() => nodeLevel('full', undefined)).toThrow()
  })

  it('writes the measured level into the table', () => {
    expect(matrixModule(support)).toContain("llm_call:                { langgraph: 'partial' },")
  })

  it('writes a node type no export implements as missing', () => {
    expect(matrixModule({ ...support, not_exported: { registered_node: 'why' } })).toContain("registered_node:         { langgraph: 'missing' },")
  })

  it('names every file it generates', () => {
    expect(outputs().map(([path]) => path)).toEqual(['spec/support-matrix.ts', 'adapter/_support_generated.py', 'packages/compiler/src/support-generated.ts'])
  })
})
