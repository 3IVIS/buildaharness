// Conditional edges and bounded loops, in flows without harness_meta.
import { describe, it, expect } from 'vitest'
import { createExecutionContext, ToolRegistry } from './context'
import { FlowRuntime, MAX_RUNS_OF_A_STEP } from './runtime'
import { InMemoryAdapter } from './memory/in-memory'
import { GraphCycleError } from './errors'
import type { ILLMClient } from './llm-client'

const llm: ILLMClient = {
  async *callChat() {
    yield 'x'
  },
  callChatSync: async () => 'x',
  callChatStructured: async () => ({ content: 'x' }),
}

/** `work` counts its own runs and says it is done after `enough` of them. */
function setup(enough: number, store?: InMemoryAdapter) {
  let count = 0
  let failAt: number | undefined
  const tools = new ToolRegistry()
  tools.register('work', {
    name: 'work',
    execute: async () => {
      if (count + 1 === failAt) {
        failAt = undefined
        throw new Error('broke')
      }
      count++
      return { done: count >= enough ? 'yes' : 'no' }
    },
  })
  const context = () => createExecutionContext({ llmClient: llm, toolRegistry: tools, ...(store ? { checkpoint: { store, runId: 'r' } } : {}) })
  return { context, count: () => count, failOn: (n: number) => (failAt = n) }
}

const work = { id: 'work', type: 'tool_invoke', tool_id: 'work', output_map: { done: 'done' } }
const done = { type: 'expr', expr: "$.state.done == 'yes'" }
const direct = (from: string, to: string) => ({ type: 'direct', from, to })

const withEdge = {
  spec_version: '1.0.0',
  id: 'edge-loop',
  nodes: [{ id: 'input', type: 'input' }, work, { id: 'output', type: 'output' }],
  edges: [direct('input', 'work'), { type: 'conditional', from: 'work', branches: [{ condition: done, to: 'output' }], default_target: 'work' }],
}
const withNode = {
  spec_version: '1.0.0',
  id: 'node-loop',
  nodes: [
    { id: 'input', type: 'input' },
    work,
    { id: 'check', type: 'condition', branches: [{ condition: done, target: 'output' }], default_target: 'work' },
    { id: 'output', type: 'output' },
  ],
  edges: [direct('input', 'work'), direct('work', 'check'), direct('check', 'work'), direct('check', 'output')],
}

describe('conditional edges', () => {
  it('goes where the first matching branch says, else to the default', async () => {
    const spec = {
      spec_version: '1.0.0',
      id: 'route-flow',
      nodes: [
        { id: 'input', type: 'input' },
        { id: 'low', type: 'transform', mode: 'mapping', output_map: { went: '$.state.low' } },
        { id: 'high', type: 'transform', mode: 'mapping', output_map: { went: '$.state.high' } },
        { id: 'output', type: 'output' },
      ],
      edges: [
        { type: 'conditional', from: 'input', branches: [{ condition: { type: 'expr', expr: '$.state.n > 5' }, to: 'high' }], default_target: 'low' },
        direct('low', 'output'),
        direct('high', 'output'),
      ],
    }
    const run = async (n: number) => (await new FlowRuntime().execute(spec, { n, low: 'low', high: 'high' }, setup(1).context())).get('went')
    expect(await run(9)).toBe('high')
    expect(await run(1)).toBe('low')
  })

  it('refuses a node with a conditional edge and another way out', async () => {
    const spec = { ...withEdge, edges: [...withEdge.edges, direct('work', 'output')] }
    await expect(new FlowRuntime().execute(spec, {}, setup(1).context())).rejects.toThrow('has a conditional edge and another edge out')
  })
})

describe('loops', () => {
  it.each([
    ['a conditional edge', withEdge],
    ['a condition node', withNode],
  ])('goes round until %s leaves', async (_what, spec) => {
    const { context, count } = setup(3)
    const state = await new FlowRuntime().execute(spec, {}, context())
    expect(count()).toBe(3)
    expect(state.get('done')).toBe('yes')
  })

  it.each([
    ['a conditional edge', withEdge],
    ['a condition node', withNode],
  ])('stops a loop with %s that never leaves', async (_what, spec) => {
    const { context, count } = setup(1000)
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow('step "work" ran 25 times: the flow loops without end')
    expect(count()).toBe(MAX_RUNS_OF_A_STEP)
  })

  it('stops a loop written only in a condition target', async () => {
    const spec = { ...withNode, edges: [direct('input', 'work'), direct('work', 'check'), direct('check', 'output')] }
    const { context, count } = setup(1000)
    await expect(new FlowRuntime().execute(spec, {}, context())).rejects.toThrow('ran 25 times')
    expect(count()).toBe(MAX_RUNS_OF_A_STEP)
  })

  it('refuses a loop that nothing could leave, also one beside a condition elsewhere', async () => {
    const spec = {
      ...withNode,
      nodes: [...withNode.nodes, { id: 'again', type: 'transform', mode: 'mapping' }],
      edges: [direct('input', 'check'), direct('check', 'work'), direct('check', 'output'), direct('work', 'again'), direct('again', 'work')],
    }
    await expect(new FlowRuntime().execute(spec, {}, setup(1).context())).rejects.toThrow(GraphCycleError)
  })

  it('keeps count across a resume', async () => {
    const store = new InMemoryAdapter()
    const { context, count, failOn } = setup(1000, store)
    failOn(10)
    await expect(new FlowRuntime().execute(withEdge, {}, context())).rejects.toThrow('node "work"')
    await expect(new FlowRuntime().resumeRun(withEdge, context(), { interrupted: { work: { action: 'rerun' } } })).rejects.toThrow('ran 25 times')
    // the run that broke counts: it was entered
    expect(count()).toBe(MAX_RUNS_OF_A_STEP)
  })
})
