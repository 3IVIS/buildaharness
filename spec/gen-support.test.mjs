import { describe, it, expect } from 'vitest'
import { nodeLevel, matrixBlock, replaceMatrix, outputs } from './gen-support.mjs'

const support = {
  runtimes: ['langgraph'],
  nodes: { llm_call: { claim: { langgraph: 'full' }, result: { langgraph: 'pass' } }, gone: { claim: { langgraph: 'full' }, result: { langgraph: 'pass' } } },
}

describe('support tables', () => {
  it('claims a level only as far as the export test showed it', () => {
    expect(nodeLevel('full', 'pass')).toBe('full')
    expect(nodeLevel('partial', 'pass')).toBe('partial')
    expect(nodeLevel('full', 'weak')).toBe('partial')
    expect(nodeLevel('full', 'fail')).toBe('missing')
    expect(() => nodeLevel('full', undefined)).toThrow()
  })

  it('replaces the table and its comment, writing only the types that schema copy declares', () => {
    const source = "z.literal('llm_call')\n\n// old note\nexport const NODE_SUPPORT_MATRIX: X = {\n  a: 1,\n}\nexport const after = 1\n"
    const result = replaceMatrix(source, matrixBlock(support, source))
    expect(result).toContain("llm_call:                { langgraph: 'full' },")
    expect(result).not.toContain('gone:')
    expect(result).not.toContain('old note')
    expect(result).toContain('export const after = 1')
  })

  it('names every file it generates', () => {
    expect(outputs().map(([path]) => path)).toEqual(['src/spec/schema.ts', 'packages/canvas/src/spec/schema.ts', 'adapter/_support_generated.py'])
  })
})
