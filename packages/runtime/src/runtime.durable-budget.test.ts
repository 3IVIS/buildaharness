import { describe, it, expect, vi } from 'vitest'
import { BudgetMeter, BudgetExceededError } from './budget'
import { createExecutionContext } from './context'
import { loadFlowRun } from './checkpoint'
import { InMemoryAdapter } from './memory/in-memory'
import { FlowRuntime } from './runtime'
import type { ILLMClient } from './llm-client'

const flow = {
  spec_version: '1.0.0',
  id: 'two-calls',
  name: 'two calls',
  state_schema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } } },
  nodes: [
    { id: 'in', type: 'input' },
    { id: 'first', type: 'llm_call', model: 'm', prompt_template: 'one', output_key: 'a' },
    { id: 'second', type: 'llm_call', model: 'm', prompt_template: 'two', output_key: 'b' },
    { id: 'out', type: 'output' },
  ],
  edges: [
    { type: 'direct', from: 'in', to: 'first' },
    { type: 'direct', from: 'first', to: 'second' },
    { type: 'direct', from: 'second', to: 'out' },
  ],
}

function model(failOnCall: number): ILLMClient {
  let calls = 0
  const answer = vi.fn(async () => {
    if (++calls === failOnCall) throw new Error('down')
    return 'ok'
  })
  return {
    callChat: async function* () {
      yield await answer()
    },
    callChatSync: answer,
    callChatStructured: async () => ({ content: await answer(), toolCalls: [] }),
  } as unknown as ILLMClient
}

describe('a durable run with a budget', () => {
  it('counts what was spent before the restart', async () => {
    const store = new InMemoryAdapter({ scope: 'global', namespace: 'runs' })
    const context = (failOnCall: number) =>
      createExecutionContext({
        llmClient: model(failOnCall),
        checkpoint: { store, runId: 'r1' },
        budget: new BudgetMeter({ scope: 'run', limits: { modelCalls: 2 } }),
      })

    await expect(new FlowRuntime().execute(flow, {}, context(2))).rejects.toThrow()
    expect((await loadFlowRun(store, 'r1'))?.budget?.callsUsed).toBe(2)

    // both calls of the budget are gone, so the fresh process may not make a third
    await expect(new FlowRuntime().resumeRun(flow, context(0))).rejects.toBeInstanceOf(BudgetExceededError)
  })
})
