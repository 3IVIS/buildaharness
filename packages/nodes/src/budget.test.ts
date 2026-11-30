// A node's own budget counted under the run's, when a flow or a caller supplies one.
import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { BudgetMeter, createExecutionContext, FlowRuntime, type BudgetLimits, type ILLMClient } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode } from './index'
import { scriptedModel } from './testkit'

const ask = defineNode({
  id: 'test.ask',
  version: 1,
  description: 'asks twice',
  kind: 'code',
  effects: { level: 'none', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 2, timeMs: 1000 },
  events: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
  input: z.object({}),
  output: z.object({ text: z.string() }),
  failure: 'closed',
  ports: ['model'],
  run: async (_input, { ports }) => {
    await ports.model.callChatSync([])
    return { text: await ports.model.callChatSync([]) }
  },
})

const flow = {
  spec_version: '1.0.0',
  id: 'node-budget',
  nodes: [
    { id: 'input', type: 'input' },
    { id: 'step', type: 'registered_node', node_id: 'test.ask', node_version: 1, input_map: {}, output_map: { text: 'text' } },
    { id: 'output', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'input', to: 'step' },
    { type: 'direct', from: 'step', to: 'output' },
  ],
}

function run(budget: BudgetMeter, model: ILLMClient, nodeLimits?: Record<string, BudgetLimits>) {
  const nodes = createNodeHost(createRegistry([ask]), { ports: { model } })
  return new FlowRuntime().execute(flow, {}, createExecutionContext({ llmClient: model, nodes, budget, nodeLimits }))
}

describe('a registered node under a budget', () => {
  it('charges its model calls to the run, once each', async () => {
    const budget = new BudgetMeter({ scope: 'run' })
    await run(budget, scriptedModel(['a', 'b']))
    expect(budget.toJSON().callsUsed).toBe(2)
  })

  it('is stopped by the run budget before its own', async () => {
    const model = scriptedModel(['a', 'b'])
    await expect(run(new BudgetMeter({ scope: 'run', limits: { modelCalls: 1 } }), model)).rejects.toMatchObject({ scope: 'run', dimension: 'modelCalls' })
    expect(model.calls).toHaveLength(1)
  })

  it('is stopped by a limit the flow run puts on that flow node', async () => {
    await expect(run(new BudgetMeter({ scope: 'run' }), scriptedModel(['a', 'b']), { step: { modelCalls: 1 } })).rejects.toMatchObject({ scope: 'node "step"' })
  })

  it('does not count the wait for approval against the run time', async () => {
    let now = 0
    const budget = new BudgetMeter({ scope: 'run', limits: { timeMs: 100 }, clock: () => now })
    budget.start()
    const gated = defineNode({ ...ask.spec, id: 'test.gated', approval: 'required' })
    await gated({}, { ports: { model: scriptedModel(['a', 'b']) }, budget, approve: async () => ((now += 60_000), true) })
    expect(budget.timeLeft()).toBe(100)
  })
})
