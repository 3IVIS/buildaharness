import { describe, it, expect, vi, afterEach } from 'vitest'
import { Budget } from '@buildaharness/harness'
import { BudgetMeter, BudgetExceededError, meteredModel } from './budget'
import { createExecutionContext } from './context'
import { FlowRuntime } from './runtime'
import type { ChatOptions, ILLMClient } from './llm-client'

afterEach(() => { vi.useRealTimers() })

/** Answers every call, reporting `tokens` input tokens and one output token. */
function model(tokens = 9, delayMs = 0): ILLMClient & { options: ChatOptions[] } {
  const options: ChatOptions[] = []
  const answer = async (o: ChatOptions = {}) => {
    options.push(o)
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
    o.onUsage?.({ inputTokens: tokens, outputTokens: 1 })
    return 'ok'
  }
  return {
    options,
    async *callChat(_m, o) { yield await answer(o) },
    callChatSync: (_m, o) => answer(o),
    callChatStructured: async (_m, _t, o) => ({ content: await answer(o) }),
  }
}

describe('BudgetMeter', () => {
  it('stops at its call limit without counting the refused call', async () => {
    const meter = new BudgetMeter({ scope: 'run', limits: { modelCalls: 2 } })
    const client = meteredModel(model(), meter)
    await client.callChatSync([])
    await client.callChatSync([])
    await expect(client.callChatSync([])).rejects.toThrow('run: its budget of 2 model call(s) is used up')
    expect(meter.toJSON().callsUsed).toBe(2)
  })

  it('makes no further call once the reported tokens reach the limit', async () => {
    const inner = model(9)
    const meter = new BudgetMeter({ scope: 'run', limits: { tokens: 15 } })
    const client = meteredModel(inner, meter)
    await client.callChatSync([])
    await client.callChatStructured([])
    await expect(client.callChatSync([])).rejects.toMatchObject({ dimension: 'tokens', limit: 15 })
    expect(inner.options).toHaveLength(2)
  })

  it('charges a child up the chain, and the tightest limit on the chain stops it', async () => {
    const run = new BudgetMeter({ scope: 'run', limits: { modelCalls: 2 } })
    const first = meteredModel(model(), new BudgetMeter({ scope: 'a', limits: { modelCalls: 5 }, parent: run }))
    const second = meteredModel(model(), new BudgetMeter({ scope: 'b', limits: { modelCalls: 5 }, parent: run }))
    await first.callChatSync([])
    await second.callChatSync([])
    await expect(second.callChatSync([])).rejects.toMatchObject({ scope: 'run', dimension: 'modelCalls' })
    expect(run.toJSON().tokensUsed).toBe(20)
  })

  it('charges once when a metered client is metered again under a child meter', async () => {
    const run = new BudgetMeter({ scope: 'run' })
    const outer = new BudgetMeter({ scope: 'a', parent: run })
    const inner = new BudgetMeter({ scope: 'b', parent: outer })
    await meteredModel(meteredModel(model(), outer), inner).callChatSync([])
    expect(run.toJSON().callsUsed).toBe(1)
    expect(outer.toJSON().callsUsed).toBe(1)
  })

  it('keeps an unrelated meter that was already on the client', async () => {
    const session = new BudgetMeter({ scope: 'session' })
    const node = new BudgetMeter({ scope: 'node' })
    await meteredModel(meteredModel(model(), session), node).callChatSync([])
    expect([session.toJSON().callsUsed, node.toJSON().callsUsed]).toEqual([1, 1])
  })

  it('goes on from what a saved budget had spent, in the harness Budget shape', async () => {
    const first = new BudgetMeter({ scope: 'run', limits: { modelCalls: 2 } })
    await meteredModel(model(), first).callChatSync([])
    const saved = JSON.parse(JSON.stringify(first.toJSON()))
    expect(Budget.fromJSON(saved).remaining('calls')).toBe(1)
    const resumed = meteredModel(model(), new BudgetMeter({ scope: 'run', limits: { modelCalls: 2 }, used: saved }))
    await resumed.callChatSync([])
    await expect(resumed.callChatSync([])).rejects.toBeInstanceOf(BudgetExceededError)
  })

  it('does not count a pause as time', () => {
    let now = 1000
    const meter = new BudgetMeter({ scope: 'run', limits: { timeMs: 100 }, clock: () => now })
    meter.start()
    now += 40
    meter.pause()
    now += 5000
    meter.resume()
    now += 40
    expect(meter.timeLeft()).toBe(20)
    expect(() => meter.assertWithin()).not.toThrow()
    now += 20
    expect(() => meter.assertWithin()).toThrow('run: its budget of 100 ms is used up')
  })
})

const flow = (nodes: Record<string, unknown>[]) => {
  const all = [{ id: 'input', type: 'input' }, ...nodes, { id: 'output', type: 'output' }] as { id: string }[]
  return { spec_version: '1.0.0', id: 'budget-flow', nodes: all, edges: all.slice(1).map((n, i) => ({ type: 'direct', from: all[i].id, to: n.id })) }
}
const ask = (id: string) => ({ id, type: 'llm_call', prompt_template: 'hi', output_key: id })

describe('budgets in a flow run', () => {
  it('stops the run at the run budget, at the node that would go over', async () => {
    const inner = model()
    const budget = new BudgetMeter({ scope: 'run', limits: { modelCalls: 1 } })
    const context = createExecutionContext({ llmClient: inner, budget })
    await expect(new FlowRuntime().execute(flow([ask('first'), ask('second')]), {}, context)).rejects.toMatchObject({ scope: 'run', dimension: 'modelCalls' })
    expect(inner.options).toHaveLength(1)
  })

  it('applies a node limit to that node only, without a run budget', async () => {
    const inner = model()
    const context = createExecutionContext({ llmClient: inner, nodeLimits: { second: { modelCalls: 0 } } })
    await expect(new FlowRuntime().execute(flow([ask('first'), ask('second')]), {}, context)).rejects.toMatchObject({ scope: 'node "second"' })
    expect(inner.options).toHaveLength(1)
  })

  it('counts the retries of a node against one node budget', async () => {
    let tries = 0
    const failing: ILLMClient = {
      ...model(),
      async *callChat() {
        tries++
        throw new TypeError('network')
      },
    }
    const context = createExecutionContext({ llmClient: failing, nodeLimits: { only: { modelCalls: 2 } }, retryConfig: { maxRetries: 5, delayBaseMs: 0 } })
    await expect(new FlowRuntime().execute(flow([ask('only')]), {}, context)).rejects.toMatchObject({ dimension: 'modelCalls' })
    expect(tries).toBe(2)
  })

  it('ends a node that takes longer than its time, and aborts its model call', async () => {
    vi.useFakeTimers()
    const inner = model(9, 10_000)
    const context = createExecutionContext({ llmClient: inner, nodeLimits: { slow: { timeMs: 500 } } })
    const errors: string[] = []
    context.eventBus.subscribe('node:error', (e) => errors.push(e.nodeId))
    const run = new FlowRuntime().execute(flow([ask('slow')]), {}, context)
    const outcome = expect(run).rejects.toMatchObject({ scope: 'node "slow"', dimension: 'timeMs' })
    await vi.advanceTimersByTimeAsync(500)
    await outcome
    expect(inner.options[0].signal?.aborted).toBe(true)
    expect(errors).toContain('slow')
  })

  it('ends the run when the run time is used up', async () => {
    vi.useFakeTimers()
    const inner = model(9, 300)
    const context = createExecutionContext({ llmClient: inner, budget: new BudgetMeter({ scope: 'run', limits: { timeMs: 500 } }) })
    const run = new FlowRuntime().execute(flow([ask('a'), ask('b'), ask('c')]), {}, context)
    const outcome = expect(run).rejects.toMatchObject({ scope: 'run', dimension: 'timeMs' })
    await vi.advanceTimersByTimeAsync(2000)
    await outcome
    expect(inner.options).toHaveLength(2)
  })

  it('does not count a breakpoint wait as run time', async () => {
    vi.useFakeTimers()
    const budget = new BudgetMeter({ scope: 'run', limits: { timeMs: 500 } })
    const context = createExecutionContext({ llmClient: model(), budget })
    const runtime = new FlowRuntime()
    const wait = { id: 'wait', type: 'hitl_breakpoint', prompt: 'ok?', resume_schema: { type: 'object' } }
    const run = runtime.execute(flow([wait, ask('after')]), {}, context)
    await vi.advanceTimersByTimeAsync(60_000)
    runtime.resume('wait', {})
    await expect(run).resolves.toBeDefined()
    expect(budget.toJSON().timeUsed).toBeLessThan(500)
  })

  it('charges the nodes of a subgraph to the run once', async () => {
    const budget = new BudgetMeter({ scope: 'run' })
    const context = createExecutionContext({ llmClient: model(), budget, subgraphRegistry: new Map([['child', flow([ask('inside')])]]) })
    await new FlowRuntime().execute(flow([{ id: 'sub', type: 'subgraph', flow_ref: 'child' }]), {}, context)
    expect(budget.toJSON()).toMatchObject({ callsUsed: 1, tokensUsed: 10 })
  })
})
