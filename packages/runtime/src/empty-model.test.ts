import { describe, expect, it } from 'vitest'
import { LLMClient } from './llm-client'
import { OpenAICompatibleLLMClient } from './openai-compatible-client'
import { costOfUsage } from './pricing'

const answered = (body: unknown, sent: string[]) =>
  (async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)).model)
    return new Response(JSON.stringify(body), { status: 200 })
  }) as typeof fetch

describe('a model that was not picked (empty string)', () => {
  it('means the default model, so a structured call through the proxy works', async () => {
    const sent: string[] = []
    const client = new LLMClient({ proxyUrl: 'http://proxy', authToken: 't', fetchImpl: answered({ content: [{ type: 'text', text: 'ok' }] }, sent) })
    await expect(client.callChatStructured([{ role: 'user', content: 'hi' }], undefined, { model: '' })).resolves.toMatchObject({ content: 'ok' })
    expect(sent[0]).toMatch(/^claude-/)
  })

  it('means the configured default on an OpenAI-compatible endpoint', async () => {
    const sent: string[] = []
    const client = new OpenAICompatibleLLMClient({ apiKey: 'k', baseUrl: 'http://api', defaultModel: 'the-default', fetchImpl: answered({ choices: [{ message: { content: 'ok' } }] }, sent) })
    await client.callChatStructured([{ role: 'user', content: 'hi' }], undefined, { model: '' })
    expect(sent).toEqual(['the-default'])
  })

  it('is priced as the default model, not as unknown', () => {
    const usage = { inputTokens: 1000, outputTokens: 1000 }
    expect(costOfUsage(usage, { backend: 'proxy', model: '' }, '')).toBeCloseTo(costOfUsage(usage, { backend: 'proxy' }))
  })

  it('says a refused token is refused, not a passing fault', async () => {
    const client = new LLMClient({ proxyUrl: 'http://proxy', authToken: 'bad', fetchImpl: (async () => new Response('', { status: 401 })) as typeof fetch })
    await expect(client.callChatStructured([{ role: 'user', content: 'hi' }])).rejects.toThrow(/did not accept your key or token \(HTTP 401\)/)
  })
})
