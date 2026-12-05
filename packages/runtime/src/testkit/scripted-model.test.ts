import { describe, it, expect } from 'vitest'
import type { ChatMessage, TokenUsage } from '../llm-client'
import { inOrder, observeRequest, scriptedModel } from './scripted-model'

const ask = (system: string, user: string): ChatMessage[] => [{ role: 'system', content: system }, { role: 'user', content: user }]

describe('scriptedModel', () => {
  it('chooses by what is in the request, not by call order', async () => {
    const model = scriptedModel([
      { when: { system: 'review', user: ['alpha', 'beta'] }, reply: 'both' },
      { when: { user: 'beta' }, reply: { json: { n: 2 } } },
    ])
    expect(await model.callChatSync(ask('You review.', 'beta'))).toBe('{"n":2}')
    expect(await model.callChatSync(ask('You review.', 'alpha beta'))).toBe('both')
    expect(await model.callChatSync(ask('You review.', 'beta'))).toBe('{"n":2}')
    expect(model.unmatched).toEqual([])
  })

  it('gives replies one each, then goes on to a later rule', async () => {
    const model = scriptedModel([{ replies: [{ fail: 'down' }, 'second'] }, { reply: 'after' }])
    await expect(model.callChatSync(ask('s', 'u'))).rejects.toThrow('down')
    expect(await model.callChatSync(ask('s', 'u'))).toBe('second')
    expect(await model.callChatSync(ask('s', 'u'))).toBe('after')
  })

  it('gives a replies entry that names a prompt only to a call that asks it, whatever the order', async () => {
    const model = scriptedModel([
      { when: { system: 'judge' }, replies: [{ when: { user: 'B' }, reply: 'for B' }, { when: { user: 'A' }, reply: 'for A' }, { when: { user: 'A' }, reply: 'for A again' }, 'anything'] },
    ])
    const answers = await Promise.all([model.callChatSync(ask('judge', 'A')), model.callChatSync(ask('judge', 'B')), model.callChatSync(ask('judge', 'A')), model.callChatSync(ask('judge', 'C'))])
    expect(answers).toEqual(['for A', 'for B', 'for A again', 'anything'])
    await expect(model.callChatSync(ask('judge', 'B'))).rejects.toThrow('no reply')
  })

  it('keeps a call it cannot answer, even when the caller swallows the failure', async () => {
    const model = scriptedModel([{ when: { user: 'x' }, reply: 'ok' }])
    await model.callChatSync(ask('s', 'y')).catch(() => {})
    expect(model.unmatched.map((c) => c.user)).toEqual(['y'])
  })

  it('records a copy of each request with its settings, and reports usage', async () => {
    const model = scriptedModel([{ reply: { content: 'a', usage: { inputTokens: 3, outputTokens: 1 } } }])
    const messages = ask('s', 'u')
    const used: TokenUsage[] = []
    await model.callChatStructured(messages, undefined, { temperature: 0, maxTokens: 10, model: 'm', structuredOutput: { schema: { type: 'object' } }, onUsage: (u) => used.push(u) })
    messages.push({ role: 'user', content: 'later' })
    expect(model.calls[0]).toMatchObject({ method: 'callChatStructured', system: 's', user: 'u', temperature: 0, maxTokens: 10, model: 'm', schema: { type: 'object' } })
    expect(model.calls[0]!.messages).toHaveLength(2)
    expect(used).toEqual([{ inputTokens: 3, outputTokens: 1 }])
  })

  it('gives tool calls once, then answers after the result', async () => {
    const call = { id: '1', name: 'read', input: {} }
    const model = scriptedModel([{ when: { tool: 'read', afterTool: false }, reply: { toolCalls: [call] } }, { when: { afterTool: true }, reply: 'done' }])
    const tools = [{ name: 'read', input_schema: {} }]
    expect(await model.callChatStructured(ask('s', 'u'), tools)).toEqual({ content: '', toolCalls: [call] })
    expect((await model.callChatStructured([...ask('s', 'u'), { role: 'tool', content: 'r', toolCallId: '1' }], tools)).content).toBe('done')
  })

  it('streams, answers in order when asked to, and stops on abort', async () => {
    const model = scriptedModel(inOrder(['one']))
    const out: string[] = []
    for await (const token of model.callChat(ask('s', 'u'))) out.push(token)
    expect(out).toEqual(['one'])
    await expect(model.callChatSync(ask('s', 'u'))).rejects.toThrow('no reply for call 2')

    const held = scriptedModel(() => new Promise<string>(() => {}))
    const controller = new AbortController()
    const waiting = held.callChatSync(ask('s', 'u'), { signal: controller.signal })
    controller.abort()
    await expect(waiting).rejects.toThrow()
  })

  it('refuses a rule without exactly one of reply and replies', () => {
    expect(() => scriptedModel([{}])).toThrow('rule 1')
  })

  it('observes an OpenAI request body the same way', () => {
    expect(
      observeRequest({
        temperature: 0,
        max_completion_tokens: 5,
        messages: [{ role: 'developer', content: 's' }, { role: 'user', content: [{ type: 'text', text: 'u' }] }],
      }),
    ).toEqual({ system: 's', user: 'u', temperature: 0, maxTokens: 5 })
  })
})
