import { buildAnthropicMessages, withOpenAiImages } from './anthropic-message-shape'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { AnthropicLLMClient } from './anthropic-client'
import { ANTHROPIC_DEFAULT_MODEL } from './model-defaults'
import { FlowExecutionError } from './errors'

const API_KEY = 'test-api-key'

function makeSSEStream(lines: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line + '\n'))
      controller.close()
    },
  })
}

function mockFetchOk(sseLines: string[]): ReturnType<typeof vi.fn> {
  const mockFetch = vi.fn().mockResolvedValue(
    new Response(makeSSEStream(sseLines), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  )
  vi.stubGlobal('fetch', mockFetch)
  return mockFetch
}

function mockFetchJson(body: Record<string, unknown>, status = 200): ReturnType<typeof vi.fn> {
  const mockFetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  )
  vi.stubGlobal('fetch', mockFetch)
  return mockFetch
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AnthropicLLMClient', () => {
  describe('callChat (streaming)', () => {
    it('yields tokens in order from an Anthropic SSE stream', async () => {
      mockFetchOk([
        'data: {"delta":{"text":"hello"}}',
        'data: {"delta":{"text":" world"}}',
        'data: [DONE]',
      ])
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      const tokens: string[] = []
      for await (const token of client.callChat([{ role: 'user', content: 'hi' }])) tokens.push(token)

      expect(tokens).toEqual(['hello', ' world'])
    })

    it('always sends the anthropic-dangerous-direct-browser-access header', async () => {
      const mockFetch = mockFetchOk(['data: [DONE]'])
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      for await (const _ of client.callChat([{ role: 'user', content: 'hi' }])) {
        // drain
      }

      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://api.anthropic.com/v1/messages')
      const headers = init.headers as Record<string, string>
      expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true')
      expect(headers['x-api-key']).toBe(API_KEY)
      expect(headers['anthropic-version']).toBe('2023-06-01')
    })

    it('always includes max_tokens, even when none is requested (Anthropic requires it)', async () => {
      const mockFetch = mockFetchOk(['data: [DONE]'])
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      for await (const _ of client.callChat([{ role: 'user', content: 'hi' }])) {
        // drain
      }

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string)
      expect(typeof body.max_tokens).toBe('number')
    })

    it('reports usage from message_start/message_delta events', async () => {
      mockFetchOk([
        'data: {"type":"message_start","message":{"usage":{"input_tokens":42,"output_tokens":0}}}',
        'data: {"delta":{"text":"hi"}}',
        'data: {"type":"message_delta","delta":{},"usage":{"output_tokens":7}}',
        'data: [DONE]',
      ])
      const client = new AnthropicLLMClient({ apiKey: API_KEY })
      const onUsage = vi.fn()

      for await (const _ of client.callChat([{ role: 'user', content: 'hi' }], { onUsage })) {
        // drain
      }

      expect(onUsage).toHaveBeenCalledWith({ inputTokens: 42, outputTokens: 7 })
    })

    it('throws FlowExecutionError with the API error message on a non-2xx response', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401 })
        )
      )
      const client = new AnthropicLLMClient({ apiKey: 'bad-key' })

      let caught: unknown
      try {
        for await (const _ of client.callChat([{ role: 'user', content: 'hi' }])) {
          // consume
        }
      } catch (e) {
        caught = e
      }

      expect(caught).toBeInstanceOf(FlowExecutionError)
      expect((caught as FlowExecutionError).message).toContain('invalid x-api-key')
      expect(((caught as FlowExecutionError).cause as { status: number }).status).toBe(401)
    })
  })

  describe('callChatSync', () => {
    it('returns concatenated tokens as a single string', async () => {
      mockFetchOk([
        'data: {"delta":{"text":"Hello"}}',
        'data: {"delta":{"text":", world"}}',
        'data: [DONE]',
      ])
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      const result = await client.callChatSync([{ role: 'user', content: 'hi' }])
      expect(result).toBe('Hello, world')
    })
  })

  describe('callChatStructured', () => {
    it('parses text and tool_use blocks from the response', async () => {
      mockFetchJson({
        content: [
          { type: 'text', text: 'Let me check that file.' },
          { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'notes.txt' } },
        ],
      })
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      const result = await client.callChatStructured([{ role: 'user', content: 'read notes.txt' }])

      expect(result.content).toBe('Let me check that file.')
      expect(result.toolCalls).toEqual([{ id: 'toolu_1', name: 'read_file', input: { path: 'notes.txt' } }])
    })

    it('includes tool definitions in the request body when tools are supplied', async () => {
      const mockFetch = mockFetchJson({ content: [{ type: 'text', text: 'ok' }] })
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      await client.callChatStructured(
        [{ role: 'user', content: 'hi' }],
        [{ name: 'read_file', description: 'reads a file', input_schema: { type: 'object' } }],
      )

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string)
      expect(body.tools).toEqual([{ name: 'read_file', description: 'reads a file', input_schema: { type: 'object' } }])
    })

    it('reports usage from the response body via onUsage', async () => {
      mockFetchJson({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 100, output_tokens: 25 } })
      const client = new AnthropicLLMClient({ apiKey: API_KEY })
      const onUsage = vi.fn()

      await client.callChatStructured([{ role: 'user', content: 'hi' }], undefined, { onUsage })

      expect(onUsage).toHaveBeenCalledWith({ inputTokens: 100, outputTokens: 25 })
    })

    it('throws FlowExecutionError with the API error message on a non-2xx response', async () => {
      mockFetchJson({ error: { type: 'overloaded_error', message: 'Overloaded' } }, 529)
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      await expect(client.callChatStructured([{ role: 'user', content: 'hi' }])).rejects.toThrow('Overloaded')
    })

    it('falls back to the HTTP status when the error body has no message', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })))
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      await expect(client.callChatStructured([{ role: 'user', content: 'hi' }])).rejects.toThrow('HTTP 500')
    })

    it('uses the default model when none is specified', async () => {
      const mockFetch = mockFetchJson({ content: [{ type: 'text', text: 'ok' }] })
      const client = new AnthropicLLMClient({ apiKey: API_KEY })

      await client.callChatStructured([{ role: 'user', content: 'hi' }])

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string)
      expect(body.model).toBe(ANTHROPIC_DEFAULT_MODEL)
    })
  })
})

describe('request timeout (a stalled request must not freeze a turn)', () => {
  const user = [{ role: 'user' as const, content: 'hi' }]
  const never = (() => new Promise(() => {})) as unknown as typeof fetch
  const make = (fetchImpl: typeof fetch) => new AnthropicLLMClient({ apiKey: API_KEY, fetchImpl, requestTimeoutMs: 600, structuredRequestTimeoutMs: 40 })

  it('rejects a call whose fetch never resolves, with the short bound for a structuredOutput call', async () => {
    // The long bound is far past the test's own time limit, so only the short one can end this in time (no stopwatch to fail on a busy machine).
    const client = new AnthropicLLMClient({ apiKey: API_KEY, fetchImpl: never, requestTimeoutMs: 600_000, structuredRequestTimeoutMs: 40 })
    await expect(client.callChatStructured(user, undefined, { structuredOutput: { schema: {} } })).rejects.toBeInstanceOf(FlowExecutionError)
  })

  it('rejects a body that never finishes', async () => {
    const stalled = new Response(new ReadableStream<Uint8Array>({ start() {} }), { status: 200 })
    await expect(make((async () => stalled) as unknown as typeof fetch).callChatStructured(user, undefined, { timeoutMs: 40 })).rejects.toThrow(/timed out/)
  })

  it('rejects a streamed reply that stalls after its first chunk', async () => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"par"}}\n')) } })
    const client = new AnthropicLLMClient({ apiKey: API_KEY, fetchImpl: (async () => new Response(stream, { status: 200 })) as unknown as typeof fetch, requestTimeoutMs: 40 })
    const run = (async () => { for await (const _ of client.callChat(user)) { /* drain */ } })()
    await expect(run).rejects.toThrow(/timed out/)
  })

  it('leaves a call that answers in time alone', async () => {
    const body = { content: [{ type: 'text', text: 'ok' }] }
    await expect(make((async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch).callChatStructured(user)).resolves.toMatchObject({ content: 'ok' })
  })
})

describe('prompt caching', () => {
  const reply = { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 900, cache_creation_input_tokens: 90 } }
  const msgs = [{ role: 'system' as const, content: 'sys' }, { role: 'user' as const, content: 'q' }, { role: 'assistant' as const, content: '', toolCalls: [{ id: 't1', name: 'search', input: {} }] }, { role: 'tool' as const, content: 'r', toolCallId: 't1' }]

  it('marks the system text and the last block when cachePrompt is set, and reports cached and written tokens inside inputTokens', async () => {
    const f = mockFetchJson(reply)
    const onUsage = vi.fn()
    await new AnthropicLLMClient({ apiKey: API_KEY }).callChatStructured(msgs, [{ name: 'search', input_schema: {} }], { cachePrompt: true, onUsage })
    const body = JSON.parse(f.mock.calls[0][1].body as string)
    expect(body.system).toEqual([{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }])
    const last = body.messages[body.messages.length - 1].content
    expect(last[last.length - 1].cache_control).toEqual({ type: 'ephemeral' })
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 1000, outputTokens: 5, cachedInputTokens: 900, cacheWriteTokens: 90 })
  })

  it('sends no cache markers by default', async () => {
    const f = mockFetchJson({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5 } })
    const onUsage = vi.fn()
    await new AnthropicLLMClient({ apiKey: API_KEY }).callChatStructured(msgs, undefined, { onUsage })
    expect(JSON.stringify(JSON.parse(f.mock.calls[0][1].body as string))).not.toContain('cache_control')
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 10, outputTokens: 5 })
  })
})

describe('pictures on a user message', () => {
  const message = { role: 'user' as const, content: 'what is this', images: [{ mediaType: 'image/png', data: 'AAAA' }] }

  it('become image blocks for Anthropic and data URLs for OpenAI-shaped APIs', () => {
    expect(buildAnthropicMessages([message]).messages[0]!.content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'what is this' }])
    expect(withOpenAiImages(message).content).toEqual([{ type: 'text', text: 'what is this' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }])
    expect(withOpenAiImages({ role: 'user', content: 'plain' })).toEqual({ role: 'user', content: 'plain' })
  })
})

describe('AnthropicLLMClient streamed usage', () => {
  it('counts cached and written tokens, as a non-streamed call does', async () => {
    const lines = [
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20}}}',
      'data: {"type":"message_delta","usage":{"output_tokens":7}}',
    ]
    const fetchImpl = (async () => new Response(lines.join('\n') + '\n', { status: 200 })) as typeof fetch
    const usage: unknown[] = []
    await new AnthropicLLMClient({ apiKey: 'k', fetchImpl }).callChatSync([{ role: 'user', content: 'hi' }], { onUsage: (u) => usage.push(u) })
    expect(usage).toEqual([{ inputTokens: 125, outputTokens: 7, cachedInputTokens: 100, cacheWriteTokens: 20 }])
  })
})
