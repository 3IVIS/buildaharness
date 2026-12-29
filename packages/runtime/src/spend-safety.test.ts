import { vi, describe, it, expect } from 'vitest'
import { addTurnToSpend, createSpendMeter, EMPTY_SPEND_STATE, SpendBusyError, SpendCapReachedError, SpendNotSavedError, withSpendCap, type SpendStore } from './spend'
import { createCapMeter, createCappedClient } from './parts/capped-client'
import { estimateCostUsd } from './pricing'
import type { ChatOptions, ILLMClient } from './llm-client'

const store = (): SpendStore & { values: Map<string, unknown>; failing: boolean } => {
  const values = new Map<string, unknown>()
  const s = {
    values,
    failing: false,
    getSetting: async (k: string) => structuredClone(values.get(k)),
    setSetting: async (k: string, v: unknown) => {
      if (s.failing) throw new Error('disk full')
      values.set(k, JSON.parse(JSON.stringify(v)))
    },
  }
  return s
}
const sonnet = { backend: 'anthropic', model: 'claude-sonnet-5' } // $3 per million input tokens
const ask = [{ role: 'user' as const, content: 'hi' }]
const later = () => new Promise((r) => setTimeout(r, 5))
/** A client whose every call costs $3. */
const dear = (seen: { calls: number; most: number; now: number } = { calls: 0, most: 0, now: 0 }, answer?: (o?: ChatOptions) => Promise<void>): ILLMClient => {
  const run = async (o?: ChatOptions): Promise<string> => {
    seen.calls++
    seen.most = Math.max(seen.most, ++seen.now)
    await later()
    await answer?.(o)
    o?.onUsage?.({ inputTokens: 1e6, outputTokens: 0 })
    seen.now--
    return 'x'
  }
  return {
    async *callChat(_m, o) { yield await run(o) },
    callChatSync: (_m, o) => run(o),
    callChatStructured: async (_m, _t, o) => ({ content: await run(o) }),
  }
}

describe('a cap under calls made side by side', () => {
  it('holds room before a call, so parallel calls do not all start', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const seen = { calls: 0, most: 0, now: 0 }
    const model = withSpendCap(dear(seen), meter, () => 1)
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => model.callChatSync(ask)))
    expect(seen.calls).toBe(1)
    expect(meter.spentUsd()).toBeCloseTo(3)
    expect(results.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof SpendCapReachedError)).toBe(true)
  })

  it('shares what is held between the per-call wrappers of a capped client', async () => {
    const meter = await createCapMeter(store(), sonnet)
    const seen = { calls: 0, most: 0, now: 0 }
    const model = createCappedClient(dear(seen), meter, { getCapUsd: () => 1 })
    await Promise.allSettled(Array.from({ length: 10 }, () => model.callChatStructured(ask)))
    expect(seen.calls).toBe(1)
  })

  it('still runs calls side by side when they all fit', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const seen = { calls: 0, most: 0, now: 0 }
    const model = withSpendCap(dear(seen), meter, () => 1000)
    await Promise.all(Array.from({ length: 6 }, () => model.callChatSync(ask)))
    expect(seen.calls).toBe(6)
    expect(seen.most).toBeGreaterThan(1)
  })

  it('does not make a call made from inside a tool wait for the call that runs the tool', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const inner = withSpendCap(dear(), meter, () => 100)
    const outer = withSpendCap(dear(undefined, async (o) => { await o?.onToolExecute?.('t', {}) }), meter, () => 100, { maxWaitMs: 200 })
    await outer.callChatSync(ask, { onToolExecute: async () => inner.callChatSync(ask) })
    expect(meter.spentUsd()).toBeCloseTo(6)
  })

  /** Like `dear`, but a stream reports its usage when it ends, as a provider does. */
  const streaming = (seen?: { calls: number; most: number; now: number }): ILLMClient => {
    const base = dear(seen)
    return {
      ...base,
      async *callChat(_m, o) {
        if (seen) seen.calls++
        await later()
        yield 'x'
        o?.onUsage?.({ inputTokens: 1e6, outputTokens: 0 })
      },
    }
  }
  /** Reads a stream and makes a second call on the same client from inside the loop. */
  const nested = async (model: ILLMClient): Promise<string> => {
    let got = ''
    for await (const _ of model.callChat(ask)) got = await model.callChatSync(ask)
    return got
  }

  it('makes a call from inside a stream loop when it fits beside the stream', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const model = withSpendCap(streaming(), meter, () => 100)
    await model.callChatSync(ask)
    expect(await nested(model)).toBe('x')
    expect(meter.spentUsd()).toBeCloseTo(9)
  })

  it.each([
    ['nothing has been counted yet', 100, 0],
    ['both do not fit', 3.01, 1],
  ])('refuses, and does not hang on, a call from inside a stream loop when %s', async (_name, cap, before) => {
    const meter = await createCapMeter(store(), sonnet)
    const seen = { calls: 0, most: 0, now: 0 }
    const model = createCappedClient(streaming(seen), meter, { getCapUsd: () => cap })
    for (let i = 0; i < before; i++) await model.callChatSync(ask)
    vi.useFakeTimers()
    try {
      const refused = expect(nested(model)).rejects.toBeInstanceOf(SpendBusyError)
      await vi.advanceTimersByTimeAsync(11_000)
      await refused
    } finally {
      vi.useRealTimers()
    }
    // the second call was never started
    expect(seen.calls).toBe(before + 1)
  })

  it('lets a call wait for a stream whose reader only pauses briefly', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const model = withSpendCap(streaming(), meter, () => 100)
    vi.useFakeTimers()
    try {
      const stream = model.callChat(ask)[Symbol.asyncIterator]()
      const first = stream.next()
      await vi.advanceTimersByTimeAsync(10)
      await first
      const second = model.callChatSync(ask)
      await vi.advanceTimersByTimeAsync(9_000)
      await stream.next()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await second).toBe('x')
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up a wait that lasts too long, or when the call is stopped', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    let finish!: () => void
    const held = new Promise<void>((r) => (finish = r))
    const model = withSpendCap(dear(undefined, () => held), meter, () => 100, { maxWaitMs: 30 })
    const first = model.callChatSync(ask)
    await expect(model.callChatSync(ask)).rejects.toBeInstanceOf(SpendBusyError)
    const stop = new AbortController()
    const third = withSpendCap(dear(), meter, () => 100).callChatSync(ask, { signal: stop.signal })
    setTimeout(() => stop.abort(new Error('stopped')), 10)
    await expect(third).rejects.toThrow('stopped')
    finish()
    await first
  })
})

describe('a total that is kept', () => {
  it('adds what each meter on one store spends', async () => {
    const s = store()
    const a = await createSpendMeter(s, sonnet)
    const b = await createSpendMeter(s, sonnet)
    await Promise.all([a, a, b].map((m) => m.record({ inputTokens: 1e6, outputTokens: 0 }, 'chat')))
    const after = await createSpendMeter(s, sonnet)
    expect(after.spentUsd()).toBeCloseTo(9)
    expect(after.snapshot().calls).toBe(3)
    expect(after.byType().chat).toEqual({ usd: after.spentUsd(), calls: 3 })
    // the other meter's spend counts against this one's cap before its next call
    await expect(withSpendCap(dear(), b, () => 8).callChatSync(ask)).rejects.toBeInstanceOf(SpendCapReachedError)
  })

  it('takes the lock the store offers', async () => {
    const s = store()
    const names: string[] = []
    s.withLock = async (name, work) => { names.push(name); return work() }
    await (await createSpendMeter(s, sonnet)).record({ inputTokens: 1, outputTokens: 1 })
    expect(names).toEqual(['buildaharness:spend:spend:total-usd'])
  })

  it('refuses further capped calls after a failed save, and saves the amount once it can', async () => {
    const s = store()
    const meter = await createSpendMeter(s, sonnet)
    const seen = { calls: 0, most: 0, now: 0 }
    const model = withSpendCap(dear(seen), meter, () => 100)
    s.failing = true
    await expect(model.callChatSync(ask)).resolves.toBe('x')
    await expect(model.callChatSync(ask)).rejects.toBeInstanceOf(SpendNotSavedError)
    expect(seen.calls).toBe(1)
    // without a cap there is nothing to rely on the figure for
    await withSpendCap(dear(), meter, () => undefined).callChatSync(ask)
    s.failing = false
    await model.callChatSync(ask)
    expect((await createSpendMeter(s, sonnet)).spentUsd()).toBeCloseTo(9)
  })
})

describe('a usage report that cannot be used', () => {
  it.each([{ outputTokens: 5 }, { inputTokens: NaN, outputTokens: 5 }, { inputTokens: -1e9, outputTokens: 0 }])('is counted by size and does not switch the cap off (%o)', async (report) => {
    const s = store()
    const meter = await createSpendMeter(s, sonnet)
    await meter.record({ inputTokens: 1e6, outputTokens: 0 })
    const bad: ILLMClient = { ...dear(), callChatSync: async (_m, o) => { o?.onUsage?.(report as never); return 'x'.repeat(400) } }
    await withSpendCap(bad, meter, () => 100).callChatSync(ask)
    expect(meter.spentUsd()).toBeGreaterThan(3)
    expect(Number.isFinite(meter.spentUsd())).toBe(true)
    expect((await createSpendMeter(s, sonnet)).spentUsd()).toBe(meter.spentUsd())
  })

  it('is counted when the call then fails, and leaves a ledger usable', async () => {
    const meter = await createSpendMeter(store(), sonnet)
    const bad: ILLMClient = { ...dear(), callChatSync: async (_m, o) => { o?.onUsage?.({} as never); throw new Error('bad reply') } }
    await expect(withSpendCap(bad, meter, () => 100).callChatSync([{ role: 'user', content: 'q'.repeat(4000) }])).rejects.toThrow('bad reply')
    expect(meter.spentUsd()).toBeGreaterThan(0)
    expect(addTurnToSpend(EMPTY_SPEND_STATE, { inputTokens: NaN, outputTokens: 1 }, sonnet).cumulativeCostUsd).toBeGreaterThanOrEqual(0)
  })
})

describe('the price of a listed model', () => {
  it('is not given to a longer name', () => {
    const usage = { inputTokens: 1e6, outputTokens: 1e6 }
    for (const id of ['gpt-6-luna-pro', 'gpt-4.1-nano-2', 'gpt-4o-audio-preview', 'gpt-4o-mini-realtime-preview']) expect(estimateCostUsd(id, usage)).toBeUndefined()
    for (const id of ['gpt-4o', 'openai/gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o:free', 'gpt-4.1-mini-2025-04-14']) expect(estimateCostUsd(id, usage)).toBeDefined()
  })
})

describe('a page that may not take a lock', () => {
  it('still saves the total, and allows the next capped call', async () => {
    vi.stubGlobal('navigator', { locks: { request: () => Promise.reject(new Error('SecurityError')) } })
    try {
      const saved = new Map<string, unknown>()
      const store = { getSetting: async (k: string) => saved.get(k), setSetting: async (k: string, v: unknown) => void saved.set(k, v) }
      const meter = await createSpendMeter(store, { inputPerMTok: 1, outputPerMTok: 1 } as never)
      await meter.record({ inputTokens: 10, outputTokens: 10, costUsd: 0.25 }, 'x')
      expect(saved.get('spend:total-usd')).toBe(0.25)
      expect(() => meter.assertWithinCap(1)).not.toThrow()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
