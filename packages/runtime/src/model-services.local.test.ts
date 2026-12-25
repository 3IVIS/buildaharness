import { describe, expect, it, vi } from 'vitest'
import { createModelClient } from './model-services'
import type { TokenUsage } from './llm-client'

describe('the local backend', () => {
  it('calls the given server with no key and counts its usage as free', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 }))
    const client = createModelClient({ backend: 'local', apiKey: 'sk-provider-secret', proxyUrl: '', authToken: 'tok', localUrl: 'http://box:1234/v1/' }, { fetchImpl: fetchImpl as typeof fetch, claudeCli: () => undefined })
    const usage: TokenUsage[] = []
    await client.callChatStructured([{ role: 'user', content: 'x' }], undefined, { model: 'llama', onUsage: (u) => usage.push(u) })
    expect(fetchImpl.mock.calls[0][0]).toBe('http://box:1234/v1/chat/completions')
    expect(JSON.stringify(fetchImpl.mock.calls[0][1]?.headers)).not.toContain('sk-provider-secret')
    expect(usage[0]).toMatchObject({ inputTokens: 3, costUsd: 0 })
  })
})
