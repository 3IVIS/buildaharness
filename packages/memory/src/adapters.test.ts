// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { generateText, streamText, stepCountIs, tool, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { createMemory, InMemoryStore, openaiCompatible, type Model } from './index.js'
import { anthropic } from './anthropic.js'
import { memoryMiddleware } from './vercel-ai.js'

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
const stop = { unified: 'stop' as const, raw: undefined }
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }], finishReason: stop, usage, warnings: [] })
const scope = { userId: 'alice', runId: 'now' }

async function remembered() {
  const memory = createMemory({ store: new InMemoryStore() })
  await memory.add([{ role: 'user', content: 'My invoice number is INV-7' }], { userId: 'alice', runId: 'before', facts: [{ claim: 'invoice number is INV-7' }] })
  const said = async () => (await memory.readRecord({ filters: scope })).results.map((m) => [m.role, m.text])
  return { memory, said }
}

describe('the Vercel AI SDK adapter', () => {
  it('puts what is remembered before the request and saves both sides once', async () => {
    const { memory, said } = await remembered()
    const model = new MockLanguageModelV4({ doGenerate: async () => reply('It is INV-7.') })
    await generateText({ model: wrapLanguageModel({ model, middleware: memoryMiddleware(memory, scope) }), system: 'Be brief.', prompt: 'invoice number?' })
    const prompt = model.doGenerateCalls[0]!.prompt
    expect(prompt.map((m) => m.role)).toEqual(['system', 'system', 'user'])
    expect(prompt[1]!.content).toContain('INV-7')
    expect(await said()).toEqual([['user', 'invoice number?'], ['assistant', 'It is INV-7.']])
  })

  it('saves a message once through a tool loop, and records the call', async () => {
    const { memory, said } = await remembered()
    let step = 0
    const model = new MockLanguageModelV4({
      doGenerate: async () =>
        step++ === 0
          ? { content: [{ type: 'tool-call' as const, toolCallId: '1', toolName: 'look', input: '{"q":"x"}' }], finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage, warnings: [] }
          : reply('Found it.'),
    })
    const tools = memory.trackTools({ look: tool({ inputSchema: z.object({ q: z.string() }), execute: async () => 'found' }) }, scope)
    await generateText({ model: wrapLanguageModel({ model, middleware: memoryMiddleware(memory, scope) }), prompt: 'invoice?', tools, stopWhen: stepCountIs(3) })
    expect(await said()).toEqual([['user', 'invoice?'], ['assistant', 'Found it.']])
    expect((await memory.actions({ filters: scope })).results.map((a) => [a.tool, a.outcome])).toEqual([['look', 'succeeded']])
  })

  it('saves a streamed reply when the stream ends', async () => {
    const { memory, said } = await remembered()
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start' as const, id: '1' },
            { type: 'text-delta' as const, id: '1', delta: 'Str' },
            { type: 'text-delta' as const, id: '1', delta: 'eamed.' },
            { type: 'text-end' as const, id: '1' },
            { type: 'finish' as const, finishReason: stop, usage },
          ],
        }),
      }),
    })
    const result = streamText({ model: wrapLanguageModel({ model, middleware: memoryMiddleware(memory, scope) }), prompt: 'hello' })
    expect(await result.text).toBe('Streamed.')
    expect(await said()).toEqual([['user', 'hello'], ['assistant', 'Streamed.']])
  })
})

describe('through the adapter', () => {
  it('a secret is not stored and an inference still waits', async () => {
    const extraction: Model = {
      complete: async (_s, input) => {
        const e = JSON.parse(input).entries?.find((x: { who: string }) => x.who === 'user')
        return { redact: [], claims: e ? [{ claim: 'user may like tea', subject: 'user', attribute: 'drink', from: [e.number], how: 'inferred', stance: 'asserted', direct: true, lasting: true, sensitive: false }] : [] }
      },
    }
    const memory = createMemory({ store: new InMemoryStore(), model: extraction })
    const model = new MockLanguageModelV4({ doGenerate: async () => reply('ok') })
    await generateText({ model: wrapLanguageModel({ model, middleware: memoryMiddleware(memory, scope) }), prompt: 'tea? key sk-abcdefghijklmnopqrstuvwx' })
    await memory.endConversation('now', scope)
    expect(JSON.stringify((await memory.export({ filters: scope })).entries)).not.toContain('sk-abc')
    expect((await memory.pending({ filters: scope })).results.map((m) => m.memory)).toEqual(['user may like tea'])
  })
})

const schema = { type: 'object', properties: { kind: { enum: ['a', 'b'] }, list: { type: 'array', items: { type: 'object', properties: {} } } } }

/** A stand-in for the network: keeps what was sent, answers with `body`. */
function server(body: unknown) {
  const sent: any[] = []
  const send = (async (_url: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body))
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  return { sent, send }
}

describe('the model connectors', () => {
  const claude = (stopReason: string) => {
    const { sent, send } = server({
      id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: '{"ok":true}' }],
    })
    return { sent, model: anthropic({ model: 'the-model', client: new Anthropic({ apiKey: 'test', fetch: send }) }) }
  }

  it('asks Claude for the shape, with every object closed', async () => {
    const { sent, model } = claude('end_turn')
    expect(await model.complete('do this', 'data', schema)).toEqual({ ok: true })
    const format = sent[0].output_config.format
    expect([sent[0].model, sent[0].system, sent[0].messages[0].content, format.type]).toEqual(['the-model', 'do this', 'data', 'json_schema'])
    expect([format.schema.additionalProperties, format.schema.properties.kind.type, format.schema.properties.list.items.additionalProperties]).toEqual([false, 'string', false])
    expect(sent[0].tool_choice).toBeUndefined()
  })

  it('uses nothing but a finished answer', async () => {
    for (const reason of ['max_tokens', 'refusal']) await expect(claude(reason).model.complete('s', 'i', schema)).rejects.toThrow(reason)
  })

  it('reads JSON from an OpenAI-style server, fenced or not, and refuses a cut-off answer', async () => {
    const answer = (content: string, finish = 'stop'): Model => openaiCompatible({ baseUrl: 'http://x/v1/', model: 'm', fetch: server({ choices: [{ message: { content }, finish_reason: finish }] }).send })
    expect(await answer('```json\n{"a":1}\n```').complete('s', 'i', schema)).toEqual({ a: 1 })
    await expect(answer('{"a":1}', 'length').complete('s', 'i', schema)).rejects.toThrow()
    await expect(answer('no idea').complete('s', 'i', schema)).rejects.toThrow('JSON')
  })
})

describe('limits', () => {
  it('stops reading into memories at the day\u2019s limit and keeps the record', async () => {
    let calls = 0
    const model: Model = { complete: async () => (calls++, { claims: [], redact: [] }) }
    const memory = createMemory({ store: new InMemoryStore(), model, limits: { modelCallsPerDay: 1 } })
    for (const c of ['one', 'two', 'three']) await memory.add(c, { userId: 'alice', runId: c, extract: 'now' })
    expect(calls).toBe(1)
    expect(await memory.usage({ filters: { userId: 'alice' } })).toEqual({ modelCallsToday: 1 })
    expect((await memory.readRecord({ filters: { userId: 'alice' } })).results).toHaveLength(3)
  })

  it('returns nothing when recall is too slow', async () => {
    const errors: unknown[] = []
    const store = new InMemoryStore()
    store.matchWords = () => new Promise(() => {})
    const memory = createMemory({ store, limits: { contextTimeoutMs: 20 }, onError: (e) => errors.push(e) })
    expect((await memory.buildContext('x', { filters: { userId: 'alice' } })).text).toBe('')
    expect(errors).toHaveLength(1)
  })
})
