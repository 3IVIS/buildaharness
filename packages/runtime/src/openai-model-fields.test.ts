import { describe, expect, it } from 'vitest'
import { OpenAICompatibleLLMClient } from './openai-compatible-client'
import { OPENAI_DEFAULT_MODEL } from './model-defaults'
import { estimateCostUsd } from './pricing'

/** The body of the one request a structured call sends. */
async function sent(baseUrl: string, model: string, maxTokens?: number): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> = {}
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    body = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })
  }) as typeof fetch
  await new OpenAICompatibleLLMClient({ apiKey: 'k', baseUrl, defaultModel: model, fetchImpl }).callChatStructured([{ role: 'user', content: 'hi' }], [], maxTokens ? { maxTokens } : {})
  return body
}

describe('requests to OpenAI', () => {
  it('turns reasoning off and uses the newer token limit for current models', async () => {
    const body = await sent('https://api.openai.com/v1', OPENAI_DEFAULT_MODEL, 100)
    expect(body).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'none', max_completion_tokens: 100 })
    expect(body).not.toHaveProperty('max_tokens')
  })
  it('runs the default in place of a model that was shut down', async () => {
    expect((await sent('https://api.openai.com/v1', 'gpt-5-mini')).model).toBe(OPENAI_DEFAULT_MODEL)
  })
  it('leaves other servers as they were', async () => {
    const body = await sent('http://localhost:11434/v1', 'gpt-5-mini', 100)
    expect(body).toMatchObject({ model: 'gpt-5-mini', max_tokens: 100 })
    expect(body).not.toHaveProperty('reasoning_effort')
  })
  it('has a price for the default, so a spending cap can count it', () => {
    expect(estimateCostUsd(OPENAI_DEFAULT_MODEL, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(0.6)
  })
})
