// How the model services compose: hedging, the spend cap, and cost in budgets.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { BudgetMeter, meteredModel } from './budget'
import { withSideCallPolicy } from './hedging'
import type { ChatOptions, ILLMClient, TokenUsage } from './llm-client'
import { createModelServices } from './model-services'
import { estimateCostUsd } from './pricing'
import { checkSpendCap, createSpendMeter, EMPTY_SPEND_STATE, SpendCapReachedError } from './spend'

afterEach(() => { vi.useRealTimers() })

const structured = { structuredOutput: { schema: {} } }
const store = () => {
  const values = new Map<string, unknown>()
  return { values, getSetting: async (k: string) => values.get(k), setSetting: async (k: string, v: unknown) => void values.set(k, v) }
}

/** The nth request answers after `delays[n]` ms, reporting `usage`. */
function slowModel(delays: number[], usage: TokenUsage = { inputTokens: 10, outputTokens: 5 }): ILLMClient & { requests: ChatOptions[] } {
  const requests: ChatOptions[] = []
  const answer = async (o: ChatOptions = {}) => {
    const delay = delays[Math.min(requests.length, delays.length - 1)]
    requests.push(o)
    await new Promise((resolve) => setTimeout(resolve, delay))
    o.onUsage?.(usage)
    return 'ok'
  }
  return {
    requests,
    nativeToolCalls: false,
    async *callChat(_m, o) { yield await answer(o) },
    callChatSync: (_m, o) => answer(o),
    callChatStructured: async (_m, _t, o) => ({ content: await answer(o) }),
  }
}

describe('hedging', () => {
  it('sends at most two requests when two policies are stacked, on the outer delay', async () => {
    vi.useFakeTimers()
    const inner = slowModel([60_000, 60_000])
    const client = withSideCallPolicy(withSideCallPolicy(inner, { hedgeAfterMs: 10 }), { hedgeAfterMs: 1_000 })
    const answered = client.callChatStructured([], undefined, structured)
    await vi.advanceTimersByTimeAsync(999)
    expect(inner.requests).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(120_000)
    await answered
    expect(inner.requests).toHaveLength(2)
    expect(client.nativeToolCalls).toBe(false)
  })

  it('counts a hedged call as one budget call and the tokens of both attempts', async () => {
    vi.useFakeTimers()
    const meter = new BudgetMeter({ scope: 'run', limits: { modelCalls: 1 } })
    const inner = slowModel([5_000, 100])
    const client = meteredModel(createModelServices(inner, { hedge: { hedgeAfterMs: 1_000 } }), meter)
    const answered = client.callChatStructured([], undefined, structured)
    await vi.advanceTimersByTimeAsync(10_000)
    await answered
    expect(inner.requests).toHaveLength(2)
    expect(meter.toJSON()).toMatchObject({ callsUsed: 1, tokensUsed: 30 })
  })
})

describe('createModelServices with a spend cap', () => {
  it('counts what both attempts cost and starts no call once the cap is reached', async () => {
    vi.useFakeTimers()
    const inner = slowModel([5_000, 100], { inputTokens: 10, outputTokens: 5, costUsd: 0.6 })
    const meter = await createSpendMeter(store(), {})
    const client = createModelServices(inner, { hedge: { hedgeAfterMs: 1_000 }, spendCap: { meter, getCap: () => 1 } })
    const answered = client.callChatStructured([], undefined, structured)
    await vi.advanceTimersByTimeAsync(10_000)
    await answered
    expect(meter.spentUsd()).toBeCloseTo(1.2)
    await expect(client.callChatSync([])).rejects.toBeInstanceOf(SpendCapReachedError)
    expect(inner.requests).toHaveLength(2)
  })

  it('keeps its totals under its own keys unless a product names others', async () => {
    const kept = store()
    const client = createModelServices(slowModel([0], { inputTokens: 1, outputTokens: 1, costUsd: 0.5 }), { spendCap: { meter: await createSpendMeter(kept, {}), getCap: () => undefined } })
    await client.callChatSync([])
    expect(kept.values.get('spend:total-usd')).toBe(0.5)
  })
})

describe('a spend cap and a slow store', () => {
  it('has the total saved by the time each kind of call returns, so a stop right after loses nothing', async () => {
    for (const call of ['sync', 'structured', 'stream'] as const) {
      const values = new Map<string, unknown>()
      const slow = { getSetting: async (k: string) => values.get(k), setSetting: async (k: string, v: unknown) => { await new Promise((r) => setTimeout(r, 30)); values.set(k, v) } }
      const client = createModelServices(slowModel([0], { inputTokens: 1, outputTokens: 1, costUsd: 0.5 }), { spendCap: { meter: await createSpendMeter(slow, {}), getCap: () => undefined } })
      if (call === 'sync') await client.callChatSync([])
      else if (call === 'structured') await client.callChatStructured([], undefined, structured)
      else for await (const token of client.callChat([])) void token
      expect(values.get('spend:total-usd'), call).toBe(0.5)
    }
  })
})

describe('cost in a budget', () => {
  it('prices a call that reports tokens only by its own model and stops at the limit', async () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 }
    const price = estimateCostUsd('claude-haiku-4', usage)!
    const meter = new BudgetMeter({ scope: 'run', limits: { costUsd: price } })
    const client = meteredModel(slowModel([0], usage), meter)
    await client.callChatSync([], { model: 'claude-haiku-4' })
    expect(meter.toJSON().costUsed).toBeCloseTo(price)
    await expect(client.callChatSync([])).rejects.toMatchObject({ dimension: 'costUsd' })
  })

  it('does not let a model missing from the price table run for free, and takes a node price from its run', async () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 }
    const run = new BudgetMeter({ scope: 'run', pricing: { model: 'claude-haiku-4' } })
    const node = new BudgetMeter({ scope: 'node', parent: run })
    await meteredModel(slowModel([0], usage), node).callChatSync([], { model: 'something-new' })
    expect(run.toJSON().costUsed).toBeCloseTo(estimateCostUsd('claude-haiku-4', usage)!)
  })
})

describe('checkSpendCap', () => {
  it('appends what the surface says to do, and nothing without it', () => {
    const state = { ...EMPTY_SPEND_STATE, cumulativeCostUsd: 2 }
    const plain = checkSpendCap(state, { sessionCostLimitUsd: 1 })
    expect(plain).toEqual({ allowed: false, reason: 'Session cost ceiling reached: $2.0000 spent, ceiling is $1.0000.' })
    expect(checkSpendCap(state, { sessionCostLimitUsd: 1 }, { cost: 'Do X.' })).toMatchObject({ reason: expect.stringContaining('$1.0000. Do X.') })
  })
})
