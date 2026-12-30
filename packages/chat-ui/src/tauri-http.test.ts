import { describe, it, expect, vi, beforeEach } from 'vitest'
import { OpenAICompatibleLLMClient, LLMClient } from '@buildaharness/runtime'
import { plainModelFailure } from '@buildaharness/runtime/mail'
import { classifyError, unreadMessage } from '@buildaharness/aielia'

type Send = (event: Record<string, unknown>) => void
let host: (request: Record<string, unknown>, send: Send) => Promise<void>
const calls: [string, Record<string, unknown>][] = []

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  Channel: class { onmessage: (event: unknown) => void = () => {} },
  invoke: (command: string, args: Record<string, unknown>) => {
    calls.push([command, args])
    if (command !== 'http_request') return Promise.resolve()
    const channel = args.onEvent as { onmessage: Send }
    return host(args.request as Record<string, unknown>, (event) => channel.onmessage(event))
  },
}))

const { createTauriFetch } = await import('./tauri-http')
const { listServerModels } = await import('./server-models')

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
const head = (status = 200) => ({ type: 'head', status, statusText: 'OK', headers: [['content-type', 'text/event-stream']], url: 'https://api.openai.com/v1/chat/completions' })

beforeEach(() => {
  calls.length = 0
  host = async (_request, send) => {
    send(head())
    send({ type: 'end' })
  }
})

describe('createTauriFetch', () => {
  it('sends the request to the host, with the key only as the placeholder it was given', async () => {
    await createTauriFetch({ modelEndpoint: true })('https://api.openai.com/v1/x', { method: 'POST', headers: { Authorization: 'Bearer keychain:apiKey' }, body: '{}' })
    expect(calls[0][1].request).toMatchObject({ url: 'https://api.openai.com/v1/x', method: 'POST', headers: [['authorization', 'Bearer keychain:apiKey']], body: '{}', followRedirects: true, modelEndpoint: true })
    await createTauriFetch()('https://example.com/', { redirect: 'manual' })
    expect(calls[1][1].request).toMatchObject({ method: 'GET', body: null, followRedirects: false, modelEndpoint: false })
  })

  it('streams a model reply through the real client as the pieces arrive', async () => {
    let send: Send = () => {}
    host = (_request, s) => {
      send = s
      s(head())
      return new Promise<void>(() => {})
    }
    const client = new OpenAICompatibleLLMClient({ apiKey: 'keychain:apiKey', baseUrl: 'https://api.openai.com/v1', defaultModel: 'm', fetchImpl: createTauriFetch() })
    const stream = client.callChat([{ role: 'user', content: 'hi' }])[Symbol.asyncIterator]()
    const first = stream.next()
    // A multi-byte character split across two pieces still decodes.
    const bytes = Buffer.from('data: {"choices":[{"delta":{"content":"é"}}]}\n', 'utf8')
    const cut = bytes.indexOf(0xc3) + 1
    await vi.waitFor(() => expect(calls.length).toBe(1))
    send({ type: 'chunk', data: bytes.subarray(0, cut).toString('base64') })
    send({ type: 'chunk', data: bytes.subarray(cut).toString('base64') })
    expect((await first).value).toBe('é')
    send({ type: 'chunk', data: b64('data: [DONE]\n') })
    send({ type: 'end' })
    expect((await stream.next()).done).toBe(true)
  })

  it('rejects with the reason the host gave, and fails the body on a later error', async () => {
    host = () => Promise.reject('The request was not sent: no apiKey is saved.')
    await expect(createTauriFetch()('https://api.openai.com/')).rejects.toThrow('no apiKey is saved')
    host = async (_request, send) => {
      send(head())
      send({ type: 'error', message: 'connection reset' })
    }
    const response = await createTauriFetch()('https://example.com/')
    await expect(response.text()).rejects.toThrow('connection reset')
  })

  it('keeps a refusal as it is and a failed connection as a network error', async () => {
    host = () => Promise.reject('The request was not sent: no apiKey is saved.')
    const refused = await createTauriFetch()('https://api.openai.com/').catch((e: unknown) => e)
    expect(refused).not.toBeInstanceOf(TypeError)
    host = () => Promise.reject('error sending request')
    await expect(createTauriFetch()('https://api.openai.com/')).rejects.toBeInstanceOf(TypeError)
  })

  // Email's words for a failed call come from plainModelFailure (else the error's own), Chat's from classifyError: both must name the cause.
  it.each([
    ['a refused token', async (send: Send) => { send(head(401)); send({ type: 'chunk', data: b64('{"error":"unauthorized"}') }); send({ type: 'end' }) }, /did not accept your/],
    ['a refusal to send', () => Promise.reject('The request was not sent: the saved authToken may not be sent to http://x.'), /may not be sent to/],
    ['a keychain that will not open', () => Promise.reject('The request was not sent: the saved authToken could not be read from the keychain (status 36).'), /keychain/],
    ['an address the guard refuses', () => Promise.reject('error sending request: client error (Connect): dns error: box is at 10.0.0.2, an address on this computer or the local network that may not be reached from here'), /may not be reached from here/],
    ['a token that cannot be a header', () => Promise.reject('builder error: failed to parse header value'), /character that cannot be sent/],
    ['nothing listening', () => Promise.reject('error sending request: client error (Connect): Connection refused'), /(could not be reached|couldn't reach)/i],
  ])('names %s as the cause, in Email and in Chat alike', async (_name, answer, words) => {
    host = async (_request, send) => { await answer(send) }
    const client = new LLMClient({ proxyUrl: 'http://localhost:8788', authToken: 'keychain:authToken', fetchImpl: createTauriFetch({ modelEndpoint: true }) })
    const error = (await client.callChatSync([{ role: 'user', content: 'hi' }]).catch((e: unknown) => e)) as Error
    for (const said of [plainModelFailure(error) ?? error.message, classifyError(error, 'proxy').message]) {
      expect(said).toMatch(words)
      if (_name !== 'nothing listening') expect(said).not.toMatch(/internet connection|couldn't reach/i)
    }
  })

  it('does not call a key with a stray character a network failure', async () => {
    const error = await createTauriFetch()('https://example.com/', { headers: { Authorization: 'Bearer a\nb' } }).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(TypeError)
    expect((error as Error).message).toMatch(/character that cannot be sent/)
    expect(calls).toEqual([])
  })

  it('names a declined endpoint as the person’s own choice, through the real model client', async () => {
    host = () => Promise.reject('declined_by_user: You declined sending to http://127.0.0.1:9 in the system dialog, so nothing was sent.')
    const client = new OpenAICompatibleLLMClient({ apiKey: '', baseUrl: 'http://127.0.0.1:9/v1', defaultModel: 'm', fetchImpl: createTauriFetch({ modelEndpoint: true }) })
    const error = await client.callChatStructured([{ role: 'user', content: 'hi' }], []).catch((e: unknown) => e)
    const said = 'You declined sending to http://127.0.0.1:9 in the system dialog, so nothing was sent.'
    expect(classifyError(error, 'local')).toEqual({ message: said, retryable: false })
    expect(unreadMessage(error, 'local')).toBe(`Aielia could not read your message, so nothing was changed. ${said}`)
    await expect(listServerModels('http://127.0.0.1:9/v1')).rejects.toThrow(said)
  })

  it('fails a reply that cannot be a Response instead of waiting for ever', async () => {
    host = async (_request, send) => send(head(999))
    await expect(createTauriFetch()('https://example.com/')).rejects.toThrow()
    expect(calls.at(-1)?.[0]).toBe('http_cancel')
  })

  it('cancels the host request when aborted, before and after the response started', async () => {
    host = () => new Promise<void>(() => {})
    const before = new AbortController()
    const pending = createTauriFetch()('https://example.com/', { signal: before.signal })
    before.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls.at(-1)).toEqual(['http_cancel', { id: (calls[0][1].request as { id: string }).id }])

    host = (_request, send) => {
      send(head())
      return new Promise<void>(() => {})
    }
    const during = new AbortController()
    const response = await createTauriFetch()('https://example.com/', { signal: during.signal })
    const text = response.text()
    during.abort()
    await expect(text).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls.at(-1)?.[0]).toBe('http_cancel')
  })
})
