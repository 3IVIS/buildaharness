import { describe, expect, it } from 'vitest'
import { askChecked, ANSWER_UNREADABLE } from './parts/ask-and-apply'
import { needsConnection } from './parts/error-classes'
import { modelHttpErrorMessage } from './model-error'
import { postModelRequest, readModelJson } from './model-request'

const post = (fetchImpl: typeof fetch) => postModelRequest({ fetchImpl, url: 'http://x', headers: {}, body: {}, timeoutMs: 1000, nodeId: 'n' })

describe('a model call that gets no usable reply says so plainly', () => {
  it('says the service could not be reached, and is still known as a connection fault', async () => {
    const failed = await post((() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch).catch((e: unknown) => e)
    expect((failed as Error).message).toMatch(/^Could not reach the model service/)
    expect(needsConnection(failed)).toBe(true)
  })

  it('says a reply that is not JSON could not be read', async () => {
    await expect(readModelJson(new Response('<html>'), 1000, 'n')).rejects.toThrow('could not be read')
  })

  it('names an empty account on 402', () => {
    expect(modelHttpErrorMessage(402)).toMatch(/no credit left/)
  })

  it('does not show a parser error for a reply that holds no JSON', async () => {
    const reply = async () => ({ content: '' })
    const got = await askChecked({ client: { callChatStructured: reply, callChatSync: async () => '', callChat: async function* () {} }, callType: 't', system: 's', input: 'i', schema: {}, read: (p) => p })
    expect(got).toEqual({ ok: false, reason: ANSWER_UNREADABLE })
  })
})
