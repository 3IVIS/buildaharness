import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { createRegistry, defineNode, flowBuilder, greet, validateFlow, createNodeHost } from './index'
import type { NodeDeclaration } from './contract'

const base: Omit<NodeDeclaration, 'id'> = {
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
}

const count = defineNode({
  ...base,
  id: 'test.count',
  failure: 'closed',
  input: z.object({ text: z.string() }),
  output: z.object({ words: z.number().int() }),
  ports: [],
  run: async ({ text }) => ({ words: text.split(' ').length }),
})
const double = defineNode({
  ...base,
  id: 'test.double',
  failure: 'closed',
  input: z.object({ value: z.number(), note: z.string().optional() }),
  output: z.object({ value: z.number() }),
  ports: ['clock'],
  run: async ({ value }) => ({ value: value * 2 }),
})
const registry = createRegistry([greet, count, double])

const step = (id: string, node_id: string, input_map?: Record<string, string>, extra: object = {}) => ({
  id,
  type: 'registered_node',
  node_id,
  node_version: 1,
  input_map,
  ...extra,
})
const flow = (steps: ReturnType<typeof step>[], properties: object = { name: { type: 'string' } }) => {
  const ids = ['input', ...steps.map((s) => s.id), 'output']
  return {
    spec_version: '1.0.0',
    id: 'test-flow',
    state_schema: { type: 'object', properties },
    nodes: [{ id: 'input', type: 'input' }, ...steps, { id: 'output', type: 'output' }],
    edges: ids.slice(1).map((to, i) => ({ type: 'direct', from: ids[i], to })),
  }
}

describe('wiring checks', () => {
  it('accepts one node feeding another, including without output_map', () => {
    expect(
      validateFlow(flow([step('c', 'test.count', { text: '$.state.name' }), step('d', 'test.double', { value: '$.state.c.words' })]), registry),
    ).toEqual([])
  })

  it.each([
    ['an unknown node', [step('a', 'test.none')], 'there is no node "test.none" version 1 (no node of that id is registered)'],
    ['an unknown version', [step('a', 'test.count', {}, { node_version: 7 })], 'registered versions of it: 1'],
    ['no node reference', [step('a', 'test.count', {}, { node_id: undefined })], 'needs node_id (text) and node_version (whole number)'],
    ['bad config', [step('a', 'example.greet', { name: '$.state.name' }, { config: { greeting: 3 } })], 'config does not fit example.greet@1 (greeting:'],
    ['a map that is not a map', [step('a', 'test.count', { text: '$.state.name' }, { output_map: 'n' })], 'output_map must map names to text'],
    ['a constant as input',[step('a', 'test.count', { text: 'hello' })], 'must be a state reference'],
    ['a key nothing provides', [step('a', 'test.count', { text: '$.state.other' })], '"other" is not in state_schema'],
    ['a wrong type from state', [step('a', 'test.double', { value: '$.state.name' })], 'takes number, but $.state.name holds string'],
    [
      'a wrong type from an earlier node',
      [step('c', 'test.count', { text: '$.state.name' }, { output_map: { words: 'n' } }), step('g', 'example.greet', { name: '$.state.n' })],
      'takes string, but $.state.n holds integer',
    ],
    [
      'a key written only later',
      [step('d', 'test.double', { value: '$.state.n' }), step('c', 'test.count', { text: '$.state.name' }, { output_map: { words: 'n' } })],
      '"n" is not in state_schema',
    ],
    ['an unknown output', [step('c', 'test.count', { text: '$.state.name' }, { output_map: { letters: 'n' } })], 'has no output "letters" (it gives: words)'],
    ['an output of the wrong type for its key', [step('c', 'test.count', { text: '$.state.name' }, { output_map: { words: 'name' } })], 'writes integer to "name", which state_schema declares as string'],
  ])('refuses %s', (_what, steps, message) => {
    const problems = validateFlow(flow(steps), registry)
    expect(problems.join('\n')).toContain(message)
  })

  it('reports a port the run does not supply', () => {
    const spec = flow([step('d', 'test.double', { value: '$.state.n' })], { n: { type: 'number' } })
    expect(createNodeHost(registry).check(spec)).toEqual(['node "d": test.double@1 needs port(s) clock, which this run does not supply'])
  })

  it('refuses a node registered twice', () => {
    expect(() => createRegistry([greet, greet])).toThrow('example.greet@1 is registered twice')
  })
})

describe('the flow builder', () => {
  const start = () => flowBuilder('typed-flow', z.object({ name: z.string(), maybe: z.string().optional() }))

  it('chains nodes through state', () => {
    const spec = start()
      .step('c', count, { input: { text: 'name' }, output: { words: 'n' } })
      .step('d', double, { input: { value: 'n', note: 'name' }, output: { value: 'result' } })
      .build()
    expect(validateFlow(spec, registry)).toEqual([])
    expect(spec.state_schema.properties.result).toEqual({ type: 'number' })
  })

  // Never called: these lines are checked by `npm run typecheck`, which fails if one of them stops being an error.
  it('makes a wiring mistake a type error', () => {
    const wrong = () => {
      // @ts-expect-error a key that is not in state
      start().step('c', count, { input: { text: 'nope' }, output: {} })
      // @ts-expect-error a number input wired to a string key
      start().step('d', double, { input: { value: 'name' }, output: {} })
      // @ts-expect-error a required input left out
      start().step('c', count, { input: {}, output: {} })
      // @ts-expect-error an input the node does not have
      start().step('c', count, { input: { text: 'name', extra: 'name' }, output: {} })
      // @ts-expect-error an output the node does not have
      start().step('c', count, { input: { text: 'name' }, output: { letters: 'n' } })
      // @ts-expect-error a required input wired to a key that may be absent
      start().step('c', count, { input: { text: 'maybe' }, output: {} })
      // @ts-expect-error config of the wrong type
      start().step('g', greet, { input: { name: 'name' }, output: {}, config: { greeting: 1 } })
    }
    expect(wrong).toBeTypeOf('function')
  })

  it('refuses a step id twice', () => {
    expect(() => start().step('input', count, { input: { text: 'name' }, output: {} })).toThrow('step id "input" is taken')
  })
})
