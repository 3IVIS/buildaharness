// @vitest-environment node
// What the exports accept of a map_nodes step, and what each of them generates for it. The generated code is run by
// adapter/tests/test_export_review_example.py.
import { describe, it, expect } from 'vitest'
import { compileSpec, CompileError, RUNTIMES } from './compile'
import type { CatalogueNode, NodeCatalogue } from './registered-nodes'

const support = { langgraph: 'full', crewai: 'full', mastra: 'full', microsoft_agent_framework: 'full' }
const strings = { type: 'array', items: { type: 'string', enum: ['yes', 'no'] } }
const model: CatalogueNode = {
  id: 'test.judge',
  version: 1,
  kind: 'model',
  support,
  prompts: { system: { text: 'Judge it.{{extra}}', slots: ['extra'] } },
  answer: { system: 'system', user: 'text', list: 'verdicts', output: 'verdicts', maxTokens: 100 },
  input: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
  output: { type: 'object', properties: { verdicts: strings } },
}
const code: CatalogueNode = { id: 'test.save', version: 1, kind: 'code', support }
const catalogue: NodeCatalogue = { nodes: [model, code] }

const judge = { id: 'judge', node_id: 'test.judge', node_version: 1, input_map: { text: '$.item.text' } }
const save = { id: 'save', node_id: 'test.save', node_version: 1, input_map: { verdicts: '$.steps.judge.verdicts' } }
const map = { id: 'each', type: 'map_nodes', over: '$.state.items', output_key: 'results', steps: [judge, save] }
const flow = (node: Record<string, unknown> = map) => ({
  spec_version: '1.0.0',
  id: 'judge-flow',
  state_schema: { type: 'object', properties: { items: { type: 'array' }, results: { type: 'array' } } },
  nodes: [{ id: 'input', type: 'input' }, node, { id: 'output', type: 'output' }],
  edges: [
    { type: 'direct', from: 'input', to: 'each' },
    { type: 'direct', from: 'each', to: 'output' },
  ],
})

const refusal = (spec: unknown, runtime: string, nodes = catalogue): string => {
  try {
    compileSpec(spec, runtime, nodes)
  } catch (error) {
    expect(error).toBeInstanceOf(CompileError)
    return (error as CompileError).message
  }
  throw new Error('it compiled')
}

const withModel = (change: Partial<CatalogueNode>): NodeCatalogue => ({ nodes: [{ ...model, ...change }, code] })

describe.each(RUNTIMES)('map_nodes in %s', (runtime) => {
  it('generates the model step and calls the node service for the code step', () => {
    const { code: out, warnings } = compileSpec(flow(), runtime, catalogue)
    expect(out).toContain('Judge it.')
    expect(out).not.toContain('{{extra}}')
    expect(out).toContain('test.save')
    expect(out).toContain('test.judge@1: the answer held no usable entry')
    expect(warnings.filter((w) => w.includes('one item at a time'))).toEqual([])
  })

  it('says that it runs one item at a time', () => {
    expect(compileSpec(flow({ ...map, concurrency: 4 }), runtime, catalogue).warnings).toContainEqual(expect.stringContaining('one item at a time'))
  })

  it('is refused when its wiring cannot be exported', () => {
    expect(refusal(flow({ ...map, over: '$.item' }), runtime)).toContain('over must be')
    expect(refusal(flow({ ...map, output_key: 'elsewhere' }), runtime)).toContain('state_schema.properties')
    expect(refusal(flow({ ...map, steps: [] }), runtime)).toContain('at least one step')
    expect(refusal(flow({ ...map, steps: [judge, { ...save, id: 'judge' }] }), runtime)).toContain('an id of its own')
    expect(refusal(flow({ ...map, steps: [save, judge] }), runtime)).toContain('earlier $.steps path')
    expect(refusal(flow({ ...map, steps: [{ ...judge, config: { a: 1 } }] }), runtime)).toContain('config is not exported')
  })

  it('is refused when a node cannot be generated faithfully', () => {
    expect(refusal(flow(), runtime, { nodes: [] })).toContain('there is no registered node test.judge@1')
    expect(refusal(flow(), runtime, withModel({ answer: undefined }))).toContain('how its answer is read')
    const formatted = { type: 'object', properties: { verdicts: { type: 'array', items: { type: 'string', format: 'email' } } } }
    expect(refusal(flow(), runtime, withModel({ output: formatted }))).toContain('uses format')
    expect(refusal(flow(), runtime, withModel({ input: { type: 'object', additionalProperties: true } }))).toContain('keeps unknown fields')
    const patterned = { type: 'object', properties: { verdicts: { type: 'array', items: { type: 'string', pattern: '^a' } } } }
    expect(refusal(flow(), runtime, withModel({ output: patterned }))).toContain('uses pattern')
    expect(refusal(flow(), runtime, withModel({ support: { ...support, [runtime]: 'missing' } }))).toContain('does not support')
  })
})

describe.each(RUNTIMES)('length limits of an answer in %s', (runtime) => {
  const limited = { type: 'object', properties: { verdicts: { type: 'array', maxItems: 2, items: { type: 'object', required: ['id'], properties: { id: { type: 'string', maxLength: 5 }, tags: { type: 'array', maxItems: 3, items: { type: 'string' } } } } } } }

  it('accepts maxLength and maxItems and writes a check for each', () => {
    const { code: out } = compileSpec(flow(), runtime, withModel({ output: limited }))
    expect(out).toMatch(/too long/)
    expect(out).toMatch(/too many elements/)
  })
})
