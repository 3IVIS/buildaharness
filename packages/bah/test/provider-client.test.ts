// @vitest-environment node
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ChatOptions, ILLMClient } from '@buildaharness/runtime'
import { main } from '../src/cli.js'
import { createProviderClient, trackCost } from '../src/provider-client.js'

const fake = (cost?: number): ILLMClient & { seen: ChatOptions[] } => {
  const seen: ChatOptions[] = []
  return {
    seen,
    nativeToolCalls: true,
    callChat: async function* () { yield '' },
    callChatSync: async (_m, o) => (seen.push(o ?? {}), o?.onUsage?.({ inputTokens: 1000, outputTokens: 1000, ...(cost !== undefined ? { costUsd: cost } : {}) }), 'ok'),
    callChatStructured: async () => ({ content: '' }),
  }
}

describe('cost tracking', () => {
  it('adds up the cost the provider reports, falls back to the model\'s price, and names the model on every call', async () => {
    const reported = trackCost(fake(0.25), { model: 'gpt-4.1-mini' })
    await reported.callChatSync([])
    await reported.callChatSync([])
    expect(reported.totalCostUsd).toBeCloseTo(0.5)
    expect(reported.calls).toBe(2)
    const priced = fake()
    const estimated = trackCost(priced, { model: 'gpt-4.1-mini' })
    await estimated.callChatSync([])
    expect(estimated.totalCostUsd).toBeGreaterThan(0)
    expect(priced.seen[0]!.model).toBe('gpt-4.1-mini')
  })

  it('starts no call once the limit is reached', async () => {
    const c = trackCost(fake(0.6), { model: 'gpt-4.1-mini', maxCostUsd: 1 })
    await c.callChatSync([])
    await c.callChatSync([])
    await expect(c.callChatSync([])).rejects.toThrow('cost limit of $1 is reached')
    expect(c.calls).toBe(2)
  })
})

describe('a provider client from the environment', () => {
  it('needs the key, names the variable but never a value, and refuses a model whose price is not known', () => {
    const none = createProviderClient('openai', { env: {} })
    expect(none.ok).toBe(false)
    if (none.ok) return
    expect(none.message).toContain('OPENAI_API_KEY is not set')
    const unpriced = createProviderClient('openai', { env: { OPENAI_API_KEY: 'sk-secret-value-123456' }, model: 'some-unknown-model' })
    expect(unpriced.ok).toBe(false)
    if (unpriced.ok) return
    expect(unpriced.message).toContain('price of the model "some-unknown-model" is not known')
    expect(unpriced.message).not.toContain('sk-secret')
    const fine = createProviderClient('openai', { env: { OPENAI_API_KEY: 'sk-secret-value-123456' }, model: 'gpt-4.1-mini', maxCostUsd: 1 })
    expect(fine.ok && fine.model).toBe('gpt-4.1-mini')
    expect(createProviderClient('anthropic', { env: { ANTHROPIC_API_KEY: 'sk-ant-secret-value-12345' } }).ok).toBe(true)
    // the runtime's own default OpenAI model has no price in its table, so it is refused until it has one
    expect(createProviderClient('openai', { env: { OPENAI_API_KEY: 'sk-secret-value-123456' } }).ok).toBe(false)
  })
})

const REPO = resolve(import.meta.dirname, '../../..')
describe.skipIf(!existsSync(join(REPO, 'packages/doc-triage-reference/design/doc-triage.app.json')))('bah measure with a provider', () => {
  const run = async (...argv: string[]) => {
    let out = ''
    let err = ''
    const code = await main(argv, (t) => void (out += t), (t) => void (err += t))
    return { code, out, err }
  }
  it('refuses an unknown backend, and says which variable is missing without a key', async () => {
    expect((await run('measure', 'x.bah', '--backend', 'nonsense')).code).toBe(2)
    const saved = process.env.OPENAI_API_KEY
    delete process.env.OPENAI_API_KEY
    try {
      const r = await run('measure', join(REPO, 'packages/doc-triage-reference'), '--backend', 'openai')
      expect(r.code).toBe(1)
      expect(r.err + r.out).toContain('OPENAI_API_KEY is not set')
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved
    }
  })
})
