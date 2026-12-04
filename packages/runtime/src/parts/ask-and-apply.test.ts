import { describe, it, expect, vi } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse, ToolDefinition } from '../llm-client'
import { askAndApply, askChecked, ANSWER_UNREADABLE } from './ask-and-apply'

class Scripted implements ILLMClient {
  calls: { messages: ChatMessage[]; options?: ChatOptions }[] = []
  constructor(private readonly replies: (string | Error)[]) {}
  async *callChat(): AsyncIterable<string> {
    yield ''
  }
  async callChatSync(): Promise<string> {
    return ''
  }
  async callChatStructured(messages: ChatMessage[], _tools?: ToolDefinition[], options?: ChatOptions): Promise<LLMStructuredResponse> {
    this.calls.push({ messages, options })
    const reply = this.replies[this.calls.length - 1]
    if (reply instanceof Error) throw reply
    return { content: reply ?? '' }
  }
}

const readList = (parsed: unknown): string[] | undefined => {
  const items = (parsed as { items?: unknown } | null)?.items
  return Array.isArray(items) ? items.filter((x): x is string => typeof x === 'string') : undefined
}
const base = { system: 'S', input: { a: 1 }, schema: { type: 'object' }, callType: 'step', read: readList, apply: (a: string[]) => `applied ${a.join(',')}`, failed: (r: string) => `failed: ${r}` }

describe('askAndApply', () => {
  it('applies a checked answer and sends the question under its call type', async () => {
    const client = new Scripted(['{"items":["a","b"]}'])
    expect(await askAndApply({ ...base, client })).toBe('applied a,b')
    expect(client.calls[0].messages[0]).toEqual({ role: 'system', content: 'S' })
    expect(client.calls[0].messages[1]).toEqual({ role: 'user', content: '{"a":1}' })
  })

  it('passes history, model and usage through', async () => {
    const client = new Scripted(['{"items":[]}'])
    const onUsage = vi.fn()
    await askAndApply({ ...base, client, model: 'm', onUsage, history: [{ role: 'assistant', content: 'earlier' }] })
    expect(client.calls[0].messages[1]).toEqual({ role: 'assistant', content: 'earlier' })
    expect(client.calls[0].options?.model).toBe('m')
  })

  it('a failed call is the failed result with the error message', async () => {
    expect(await askAndApply({ ...base, client: new Scripted([new Error('down')]) })).toBe('failed: down')
  })

  it('an answer of the wrong shape, or null, is the failed result', async () => {
    expect(await askAndApply({ ...base, client: new Scripted(['{"items":"x"}']) })).toBe(`failed: ${ANSWER_UNREADABLE}`)
    expect(await askAndApply({ ...base, client: new Scripted(['null']) })).toBe(`failed: ${ANSWER_UNREADABLE}`)
  })

  it('a reply with no JSON is the failed result with the reading error', async () => {
    expect(await askAndApply({ ...base, client: new Scripted(['no json here']) })).toMatch(/^failed: /)
  })

  it('does not catch an error thrown by apply', async () => {
    await expect(askAndApply({ ...base, client: new Scripted(['{"items":[]}']), apply: () => { throw new Error('mine') } })).rejects.toThrow('mine')
  })

  it('askChecked gives the answer or the reason, for steps that ask in batches', async () => {
    expect(await askChecked({ ...base, client: new Scripted(['{"items":["x"]}']) })).toEqual({ ok: true, answer: ['x'] })
    expect(await askChecked({ ...base, client: new Scripted(['[]']) })).toEqual({ ok: false, reason: ANSWER_UNREADABLE })
  })
})
