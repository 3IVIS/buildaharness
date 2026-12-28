import { describe, it, expect } from 'vitest'
import { createSpendMeter, withSpendCap, SpendCapReachedError } from './spend'
import { createCapMeter, createCappedClient } from './parts/capped-client'
import type { ILLMClient } from './llm-client'

const store = () => {
  const values = new Map<string, unknown>()
  return { getSetting: async (k: string) => values.get(k), setSetting: async (k: string, v: unknown) => { values.set(k, v) } }
}
/** A client of someone's own that never calls `onUsage`. */
const silent: ILLMClient = {
  async *callChat() { yield 'a'.repeat(400); yield 'b'.repeat(400) },
  callChatSync: async () => 'x'.repeat(800),
  callChatStructured: async () => ({ content: 'x'.repeat(800) }),
}
const ask = [{ role: 'user' as const, content: 'q'.repeat(400) }]
const sonnet = { backend: 'anthropic', model: 'claude-sonnet-5-5' }

describe('a client that reports no usage', () => {
  it('is counted by size, so the cap still stops it', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const model = withSpendCap(silent, meter, () => 0.000001)
    await model.callChatSync(ask)
    expect(meter.snapshot()).toMatchObject({ inputTokens: 100, outputTokens: 200, estimatedInputTokens: 100, calls: 1 })
    expect(meter.spentUsd()).toBeGreaterThan(0)
    await expect(model.callChatSync(ask)).rejects.toBeInstanceOf(SpendCapReachedError)
    await expect(model.callChatStructured(ask)).rejects.toBeInstanceOf(SpendCapReachedError)
  })

  it('counts a stream, also one the caller stops reading early', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    for await (const _ of withSpendCap(silent, meter, () => undefined).callChat(ask)) break
    expect(meter.snapshot()).toMatchObject({ calls: 1, outputTokens: 100 })
  })

  it('does not count a call that failed before answering', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const broken: ILLMClient = { ...silent, callChatSync: async () => { throw new Error('no network') } }
    await expect(withSpendCap(broken, meter, () => 1).callChatSync(ask)).rejects.toThrow('no network')
    expect(meter.snapshot().calls).toBe(0)
  })

  it('counts a call that reports usage once, at the reported figure', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const reporting: ILLMClient = { ...silent, callChatSync: async (_m, o) => { o?.onUsage?.({ inputTokens: 7, outputTokens: 3 }); return 'ok' } }
    await withSpendCap(reporting, meter, () => 1).callChatSync(ask)
    expect(meter.snapshot()).toEqual({ usd: meter.spentUsd(), inputTokens: 7, outputTokens: 3, calls: 1, cachedTokens: undefined })
  })

  it('on a model with no known price goes on until the cap, counted at the highest price', async () => {
    const meter = await createCapMeter(store(), { backend: 'openai', model: 'some-new-model' })
    const model = createCappedClient(silent, meter, { getCapUsd: () => 0.02 })
    await model.callChatSync(ask)
    await model.callChatSync(ask)
    expect(meter.unpricedModels()).toEqual([])
    await expect((async () => { for (let i = 0; i < 100; i++) await model.callChatSync(ask) })()).rejects.toBeInstanceOf(SpendCapReachedError)
  })

  it('leaves a local server free, and lets it go on under a cap', async () => {
    const meter = await createCapMeter(store(), { backend: 'local', model: 'llama3' })
    const model = createCappedClient(silent, meter, { getCapUsd: () => 0.000001 })
    await model.callChatSync(ask)
    await model.callChatSync(ask)
    expect(meter.spentUsd()).toBe(0)
    expect(meter.unpricedModels()).toEqual([])
  })
})
