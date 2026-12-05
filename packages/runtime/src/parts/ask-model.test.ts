import { describe, it, expect, vi } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '../llm-client'
import { TurnAbortedError } from '../stop'
import { askModel, ModelAnswerError, type UnusableAnswer } from './ask-model'

class ScriptedClient implements ILLMClient {
  calls: { messages: ChatMessage[]; tools?: ToolDefinition[]; options?: ChatOptions }[] = []
  constructor(private readonly replies: (string | Error)[]) {}
  async *callChat(): AsyncIterable<string> {
    yield ''
  }
  async callChatSync(): Promise<string> {
    return ''
  }
  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
    this.calls.push({ messages, tools, options })
    const reply = this.replies[this.calls.length - 1]
    if (reply === undefined) throw new Error('script exhausted')
    if (reply instanceof Error) throw reply
    options?.onUsage?.({ inputTokens: 3, outputTokens: 1 })
    return { content: reply }
  }
}

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } } }
const readOk = (parsed: unknown): boolean | undefined => {
  const { ok } = parsed as { ok?: unknown }
  return typeof ok === 'boolean' ? ok : undefined
}
const question = { system: 'S', input: { a: 1 }, schema: SCHEMA, read: readOk }
const keepKind = { failClosed: (f: UnusableAnswer) => f.kind }

describe('askModel', () => {
  it('sends system, history and the input as JSON, with the schema and model, and reports usage', async () => {
    const client = new ScriptedClient(['```json\n{"ok":true}\n```'])
    const onUsage = vi.fn()
    const value = await askModel({ ...question, client, model: 'm', onUsage, history: [{ role: 'assistant', content: 'earlier' }], onUnusable: 'throw' })
    expect(value).toBe(true)
    expect(client.calls[0].messages).toEqual([
      { role: 'system', content: 'S' },
      { role: 'assistant', content: 'earlier' },
      { role: 'user', content: '{"a":1}' },
    ])
    expect(client.calls[0].tools).toBeUndefined()
    expect(client.calls[0].options).toEqual({ model: 'm', onUsage, structuredOutput: { schema: SCHEMA } })
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 3, outputTokens: 1 })
  })

  it('sends a string input as it is', async () => {
    const client = new ScriptedClient(['{"ok":false}'])
    expect(await askModel({ ...question, input: 'plain', client, onUnusable: 'throw' })).toBe(false)
    expect(client.calls[0].messages[1].content).toBe('plain')
  })

  it('gives the stated value with the kind of failure', async () => {
    const run = (reply: string | Error) => askModel({ ...question, client: new ScriptedClient([reply]), onUnusable: keepKind })
    expect(await run(new Error('down'))).toBe('call_failed')
    expect(await run('no json')).toBe('unparseable')
    expect(await run('{"ok":"yes"}')).toBe('rejected')
    // read throwing (here on null) is a rejection, not a crash
    expect(await run('null')).toBe('rejected')
  })

  it('runs failOpen the same way', async () => {
    const client = new ScriptedClient(['no json'])
    expect(await askModel({ ...question, client, onUnusable: { failOpen: () => true } })).toBe(true)
  })

  it('treats null from read as a value', async () => {
    const client = new ScriptedClient(['{}'])
    expect(await askModel({ ...question, client, read: () => null, onUnusable: { failOpen: () => 'fallback' } })).toBeNull()
  })

  it("'throw' rethrows the call's own error and raises ModelAnswerError for a bad reply", async () => {
    const down = new Error('down')
    await expect(askModel({ ...question, client: new ScriptedClient([down]), onUnusable: 'throw' })).rejects.toBe(down)
    await expect(askModel({ ...question, client: new ScriptedClient(['nope']), onUnusable: 'throw' })).rejects.toMatchObject({
      name: 'ModelAnswerError',
      kind: 'unparseable',
      content: 'nope',
    })
    await expect(askModel({ ...question, client: new ScriptedClient(['{}']), onUnusable: 'throw' })).rejects.toBeInstanceOf(ModelAnswerError)
  })

  it('asks once more with the reminder after an unusable reply, and only once', async () => {
    const client = new ScriptedClient(['prose', '{"ok":true}'])
    expect(await askModel({ ...question, client, retryReminder: 'JSON only', onUnusable: 'throw' })).toBe(true)
    expect(client.calls[1].messages).toEqual([...client.calls[0].messages, { role: 'user', content: 'JSON only' }])

    const stubborn = new ScriptedClient(['prose', '{}', '{"ok":true}'])
    expect(await askModel({ ...question, client: stubborn, retryReminder: 'JSON only', onUnusable: keepKind })).toBe('rejected')
    expect(stubborn.calls).toHaveLength(2)
  })

  it('does not retry a failed call', async () => {
    const client = new ScriptedClient([new Error('down'), '{"ok":true}'])
    expect(await askModel({ ...question, client, retryReminder: 'JSON only', onUnusable: keepKind })).toBe('call_failed')
    expect(client.calls).toHaveLength(1)
  })

  it('works over a (system, user) text model', async () => {
    const ask = vi.fn(async () => 'Here: {"ok":true}')
    expect(await askModel({ system: 'S', input: 'U', read: readOk, ask, onUnusable: 'throw' })).toBe(true)
    expect(ask).toHaveBeenCalledWith('S', 'U')
  })

  it('does not call a model once aborted', async () => {
    const client = new ScriptedClient(['{"ok":true}'])
    const controller = new AbortController()
    controller.abort()
    await expect(askModel({ ...question, client, signal: controller.signal, onUnusable: keepKind })).rejects.toBeInstanceOf(TurnAbortedError)
    expect(client.calls).toHaveLength(0)
  })

  it('throws on abort during a call that ignores the signal, never the fallback', async () => {
    const controller = new AbortController()
    const fallback = vi.fn(() => true)
    const pending = askModel({
      system: 'S',
      input: 'U',
      read: readOk,
      ask: () => new Promise<string>(() => {}),
      signal: controller.signal,
      onUnusable: { failOpen: fallback },
    })
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(TurnAbortedError)
    expect(fallback).not.toHaveBeenCalled()
  })

  it('passes the signal on to the client', async () => {
    const client = new ScriptedClient(['{"ok":true}'])
    const { signal } = new AbortController()
    await askModel({ ...question, client, signal, onUnusable: 'throw' })
    expect(client.calls[0].options?.signal).toBe(signal)
  })
})
