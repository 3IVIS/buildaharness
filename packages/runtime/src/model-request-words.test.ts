import { describe, expect, it } from 'vitest'
import { postModelRequest, readModelJson } from './model-request'
import { saysWhatToDo, UNREADABLE_MESSAGE } from './model-error'
import { failureTextWith } from './parts/write-view'

const post = (fetchImpl: typeof fetch): Promise<Response> => postModelRequest({ fetchImpl, url: 'http://x', headers: {}, body: {}, timeoutMs: 1000, nodeId: 'n' })

describe('a model call that fails says so in plain words', () => {
  it('a service that cannot be reached says to check the connection, stays a TypeError, and gets no key advice', async () => {
    const err = await post(async () => { throw new TypeError('Failed to fetch') }).then(() => undefined, (e: unknown) => e as Error)
    expect(err).toBeInstanceOf(TypeError)
    expect(err?.message).toContain('Check your internet connection')
    expect(err?.message.toLowerCase()).toContain('failed to fetch')
    expect(saysWhatToDo(err!.message)).toBe(true)
    expect(failureTextWith(() => 'Check your key.', 'It failed', err)).not.toContain('Check your key.')
  })

  it('an abort passes through unchanged', async () => {
    const abort = new DOMException('stopped', 'AbortError')
    await expect(post(async () => { throw abort })).rejects.toBe(abort)
  })

  it('a reply that is not JSON is not reported in the words of the parser', async () => {
    await expect(readModelJson(new Response('<html>oops</html>'), 1000, 'n')).rejects.toThrow(UNREADABLE_MESSAGE)
  })
})
