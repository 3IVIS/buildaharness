import { describe, it, expect } from 'vitest'
import type { ChatOptions, ILLMClient, TokenUsage } from '../llm-client'
import { SpendCapReachedError } from '../spend'
import { callTypeByOpening, createCapMeter, createCappedClient, textModelOf, UnpricedModelError, withCallType } from './capped-client'
import { createMemorySettingsStore } from './settings-store'

function client(usage: TokenUsage, seen: (ChatOptions | undefined)[] = []): ILLMClient {
  const record = (o?: ChatOptions): void => { seen.push(o); o?.onUsage?.(usage) }
  return {
    async *callChat(_m, o) { record(o); yield 'x' },
    callChatSync: async (_m, o) => { record(o); return 'x' },
    callChatStructured: async (_m, _t, o) => { record(o); return { content: 'x' } },
  }
}
const priced = { inputTokens: 10, outputTokens: 10, costUsd: 0.6 }
const noCost = { inputTokens: 1000, outputTokens: 1000 }

describe('call types', () => {
  it('records the name the caller gave, else the classified one, and the name never reaches the backend', async () => {
    const seen: (ChatOptions | undefined)[] = []
    const store = createMemorySettingsStore()
    const meter = await createCapMeter(store, {}, { keys: { total: 't', byType: 'b' } })
    const capped = createCappedClient(client(priced, seen), meter, { getCapUsd: () => undefined, classify: () => 'guessed', cachedTypes: ['named'] })
    await withCallType(capped, 'named').callChatStructured([], undefined, { model: 'claude-sonnet-5-5' })
    await capped.callChatSync([])
    for await (const _ of withCallType(withCallType(capped, 'outer'), 'inner').callChat([])) { /* drain */ }
    expect(Object.keys(meter.byType()).sort()).toEqual(['guessed', 'inner', 'named'])
    expect(seen[0]?.cachePrompt).toBe(true)
    expect(seen[1]?.cachePrompt).toBeUndefined()
    for (const o of seen) expect(Object.getOwnPropertySymbols(o ?? {})).toEqual([])
    expect(await store.getSetting('t')).toBeCloseTo(1.8)
  })

  it('finds a type by the opening of the system prompt only', () => {
    const types = [{ id: 'a', label: 'A', marker: 'You sort' }]
    expect(callTypeByOpening([{ role: 'system', content: 'You sort mail.' }], types)?.id).toBe('a')
    expect(callTypeByOpening([{ role: 'system', content: 'Please: You sort' }], types)).toBeUndefined()
    expect(callTypeByOpening([{ role: 'user', content: 'You sort' }], types)).toBeUndefined()
  })
})

describe('cap', () => {
  it('refuses once reached, in every call form', async () => {
    const meter = await createCapMeter(createMemorySettingsStore(), {})
    const capped = createCappedClient(client(priced), meter, { getCapUsd: () => 0.5 })
    await capped.callChatSync([])
    await expect(capped.callChatSync([])).rejects.toBeInstanceOf(SpendCapReachedError)
    await expect(textModelOf(capped)('s', 'u')).rejects.toBeInstanceOf(SpendCapReachedError)
    await expect(capped.callChatStructured([])).rejects.toBeInstanceOf(SpendCapReachedError)
    await expect(capped.callChat([])[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(SpendCapReachedError)
  })

  it('refuses a model with no known price after its first call, only while a cap is set, per model', async () => {
    const meter = await createCapMeter(createMemorySettingsStore(), { backend: 'proxy', model: 'mystery-1' })
    let cap: number | undefined = 5
    const capped = createCappedClient(client(noCost), meter, { getCapUsd: () => cap })
    await capped.callChatSync([])
    expect(meter.unpricedModels()).toEqual(['mystery-1'])
    await expect(capped.callChatSync([])).rejects.toBeInstanceOf(UnpricedModelError)
    expect(() => meter.assertWithinCap(cap)).toThrow('No price is known for the model "mystery-1"')
    await capped.callChatSync([], { model: 'claude-haiku-5' })
    cap = undefined
    await capped.callChatSync([])
    cap = 5
    meter.reset()
    await capped.callChatSync([])
  })

  it('counts an unpriced model at the highest known price, so even under allow the cap trips on the first call', async () => {
    const meter = await createCapMeter(createMemorySettingsStore(), { backend: 'proxy', model: 'mystery-1' }, { unpriced: 'allow' })
    const capped = createCappedClient(client({ inputTokens: 1_000_000, outputTokens: 1_000_000 }), meter, { getCapUsd: () => 5 })
    await capped.callChatSync([])
    expect(meter.spentUsd()).toBeGreaterThan(5)
    await expect(capped.callChatSync([])).rejects.toBeInstanceOf(SpendCapReachedError)
  })

  it('does not refuse when told to allow, when the backend reports a cost, or for the claude CLI', async () => {
    for (const [pricing, usage, unpriced] of [
      [{ model: 'mystery' }, noCost, 'allow'],
      [{ model: 'mystery' }, priced, 'refuse'],
      [{ backend: 'claude-cli', model: 'mystery' }, noCost, 'refuse'],
    ] as const) {
      const meter = await createCapMeter(createMemorySettingsStore(), pricing, { unpriced })
      const capped = createCappedClient(client(usage), meter, { getCapUsd: () => 100 })
      await expect(capped.callChatSync([]), pricing.model).resolves.toBeDefined()
      // the second call is the one a refusal would stop: the first has left an unpriced or priced record behind
      await expect(capped.callChatSync([]), pricing.model).resolves.toBeDefined()
    }
  })
})

describe('textModelOf options', () => {
  it('passes max tokens, temperature and signal when given, and nothing when not', async () => {
    const seen: (ChatOptions | undefined)[] = []
    const model = textModelOf(client(priced, seen))
    await model('s', 'u')
    expect(seen[0]).toBeUndefined()
    const signal = new AbortController().signal
    await textModelOf(client(priced, seen), { temperature: 0, maxTokens: 100 })('s', 'u', { maxTokens: 50, signal })
    expect(seen[1]).toEqual({ temperature: 0, maxTokens: 50, signal })
  })
})
