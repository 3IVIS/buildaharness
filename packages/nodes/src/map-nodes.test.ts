// map_nodes: a chain of registered nodes for each item of a list, in the browser runtime.
import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { AbortedError, BudgetExceededError, BudgetMeter, createExecutionContext, FlowRuntime, type ILLMClient } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode, validateFlow, type NodeDeclaration } from './index'

const support = { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' } as const
const base: Omit<NodeDeclaration, 'id'> = {
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 0, timeMs: 1000 },
  events: [],
  support: { ...support },
}

const seen: string[] = []
const double = defineNode({
  ...base,
  id: 'test.double',
  input: z.object({ n: z.number() }),
  output: z.object({ doubled: z.number() }),
  failure: 'closed',
  ports: [],
  run: async ({ n }) => {
    if (n < 0) throw new Error(`no: ${n}`)
    await new Promise((resolve) => setTimeout(resolve, n % 2 ? 5 : 1))
    return { doubled: n * 2 }
  },
})
const note = defineNode({
  ...base,
  id: 'test.note',
  input: z.object({ value: z.number(), label: z.string() }),
  output: z.object({ line: z.string() }),
  failure: 'closed',
  ports: [],
  run: async ({ value, label }) => {
    seen.push(`${label}${value}`)
    return { line: `${label}${value}` }
  },
})
const registry = createRegistry([double, note])

const map = {
  id: 'each',
  type: 'map_nodes',
  over: '$.state.items',
  output_key: 'results',
  concurrency: 3,
  steps: [
    { id: 'double', node_id: 'test.double', node_version: 1, input_map: { n: '$.item.n' } },
    { id: 'note', node_id: 'test.note', node_version: 1, input_map: { value: '$.steps.double.doubled', label: '$.state.label' } },
  ],
}
const flow = (node: Record<string, unknown> = map) => ({
  spec_version: '1.0.0',
  id: 'map-flow',
  name: 'map',
  state_schema: { type: 'object', properties: { items: { type: 'array' }, label: { type: 'string' }, results: { type: 'array' } } },
  nodes: [{ id: 'input', type: 'input' }, node, { id: 'output', type: 'output' }],
  edges: [
    { type: 'direct', from: 'input', to: 'each' },
    { type: 'direct', from: 'each', to: 'output' },
  ],
})

const context = (extra: Partial<Parameters<typeof createExecutionContext>[0]> = {}) =>
  createExecutionContext({ llmClient: {} as ILLMClient, nodes: createNodeHost(registry), ...extra })
const run = async (items: { n: number }[], ctx = context()) => (await new FlowRuntime().execute(flow(), { items, label: 'x' }, ctx)).toJSON()

describe('map_nodes', () => {
  it('runs the steps for each item and keeps the item order, whatever finishes first', async () => {
    const state = await run([{ n: 1 }, { n: 2 }, { n: 3 }])
    expect(state.results).toEqual([2, 4, 6].map((v) => ({ status: 'ok', outputs: { double: { doubled: v }, note: { line: `x${v}` } } })))
  })

  it('records a failing item and carries on with the others, not running its later steps', async () => {
    seen.length = 0
    const state = await run([{ n: 1 }, { n: -5 }, { n: 3 }])
    expect((state.results as { status: string; error?: string }[]).map((r) => r.status)).toEqual(['ok', 'error', 'ok'])
    expect((state.results as { error: string }[])[1]!.error).toContain('no: -5')
    expect(seen.sort()).toEqual(['x2', 'x6'])
  })

  it('stops the run when the budget is used up rather than calling it a failed item', async () => {
    const budget = new BudgetMeter({ scope: 'run', limits: { timeMs: 0 } })
    await expect(run([{ n: 1 }], context({ budget }))).rejects.toBeInstanceOf(BudgetExceededError)
  })

  it('ends when stopped', async () => {
    const ctx = context()
    const running = run([{ n: 1 }, { n: 3 }, { n: 5 }, { n: 7 }], ctx)
    setTimeout(() => ctx.abortController.abort(), 2)
    await expect(running).rejects.toBeInstanceOf(AbortedError)
  })

  it('is refused before it runs when its wiring is wrong', async () => {
    const wrong = (patch: Record<string, unknown>) => validateFlow(flow({ ...map, ...patch }), registry).join('\n')
    expect(validateFlow(flow(), registry)).toEqual([])
    expect(wrong({ over: '$.state.nothing' })).toContain('over must be')
    expect(wrong({ steps: [{ id: 'a', node_id: 'test.none', node_version: 1 }] })).toContain('there is no node')
    expect(wrong({ steps: [map.steps[1], map.steps[0]] })).toContain('not an earlier step')
    expect(wrong({ steps: [{ ...map.steps[0], input_map: {} }] })).toContain('requires input "n"')
    expect(wrong({ steps: [map.steps[0], map.steps[0]] })).toContain('id of its own')
    await expect(new FlowRuntime().execute(flow({ ...map, over: '$.state.nothing' }), {}, context())).rejects.toThrow('mis-wired')
  })
})
