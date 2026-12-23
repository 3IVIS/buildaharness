import { describe, it, expect } from 'vitest'
import { createSpendMeter } from './spend'

describe('spend meter across a reload', () => {
  const store = () => {
    const values = new Map<string, unknown>()
    return { getSetting: async (k: string) => values.get(k), setSetting: async (k: string, v: unknown) => { values.set(k, v) }, values }
  }

  it('keeps the token and call counts with the dollars', async () => {
    const s = store()
    const first = await createSpendMeter(s, { backend: 'anthropic', model: 'claude-sonnet-4-6' })
    await first.record({ inputTokens: 1000, outputTokens: 50, cachedInputTokens: 400 })
    const again = await createSpendMeter(s, { backend: 'anthropic', model: 'claude-sonnet-4-6' })
    expect(again.snapshot()).toEqual(first.snapshot())
    expect(again.snapshot()).toMatchObject({ inputTokens: 1000, outputTokens: 50, cachedTokens: 400, calls: 1 })
    expect(again.spentUsd()).toBeGreaterThan(0)
  })

  it('keeps each app total apart and forgets it on reset', async () => {
    const s = store()
    const a = await createSpendMeter(s, { backend: 'anthropic', model: 'm' }, { total: 'a', byType: 'a-types' })
    await a.record({ inputTokens: 10, outputTokens: 1 })
    const b = await createSpendMeter(s, { backend: 'anthropic', model: 'm' }, { total: 'b', byType: 'b-types' })
    expect(b.snapshot().inputTokens).toBe(0)
  })
})
