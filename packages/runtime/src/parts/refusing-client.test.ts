import { describe, expect, it, vi } from 'vitest'
import { createModelClient, NO_KEY_MESSAGE } from '../model-services'
import { createRefusingClient } from './sample-mode'

async function drain(stream: AsyncIterable<string>): Promise<void> {
  for await (const _ of stream) void _
}

describe('a client with no model behind it', () => {
  it('fails every kind of call, a stream included, with the message', async () => {
    const client = createRefusingClient('add a key')
    // a `yield*` over a stream that was only a rejected promise used to say "... is not async iterable"
    const delegated = (async function* () { yield* client.callChat([]) })()
    await expect(drain(delegated)).rejects.toThrow('add a key')
    await expect(client.callChatSync([])).rejects.toThrow('add a key')
    await expect(client.callChatStructured([])).rejects.toThrow('add a key')
  })

  it.each(['anthropic', 'openai', 'openrouter', 'deepseek'] as const)('is what %s without a key gets, and nothing is requested', async (backend) => {
    const fetchImpl = vi.fn()
    const client = createModelClient({ backend, apiKey: ' ', proxyUrl: '', authToken: '' }, { fetchImpl, claudeCli: () => undefined })
    await expect(client.callChatStructured([])).rejects.toThrow(NO_KEY_MESSAGE)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
