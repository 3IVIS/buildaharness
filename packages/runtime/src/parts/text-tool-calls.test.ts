import { describe, expect, it } from 'vitest'
import type { ILLMClient } from '../llm-client'
import { callWithTextTools, hasNativeToolCalls } from './text-tool-calls'

const tools = [{ name: 'search', description: 'find', input_schema: { type: 'object' as const, properties: { pattern: { type: 'string' } } } }]
const client = (reply: string, seen: { system?: string; user?: string } = {}): ILLMClient =>
  ({ nativeToolCalls: false, callChatSync: async (m: { role: string; content: string }[]) => { seen.system = m[0].content; seen.user = m[1].content; return reply } }) as unknown as ILLMClient

describe('text tool calls', () => {
  it('knows whether a client takes tool definitions itself', () => {
    expect(hasNativeToolCalls({} as ILLMClient)).toBe(true)
    expect(hasNativeToolCalls({ nativeToolCalls: false } as ILLMClient)).toBe(false)
  })
  it('turns a JSON reply into tool calls and describes the tools in the system text', async () => {
    const seen: { system?: string; user?: string } = {}
    const r = await callWithTextTools(client('{"tool_calls":[{"name":"search","input":{"pattern":"a"}}]}', seen), [{ role: 'system', content: 'S' }, { role: 'user', content: 'go' }], tools, {} as never)
    expect(r.toolCalls).toEqual([{ id: 't2_0', name: 'search', input: { pattern: 'a' } }])
    expect(seen.system).toContain('TOOL PROTOCOL')
    expect(seen.user).toContain('USER:\ngo')
  })
  it('reads the XML call form and falls back to the reply as content', async () => {
    const xml = await callWithTextTools(client('<invoke name="search"><parameter name="pattern">x</parameter></invoke>'), [{ role: 'user', content: 'go' }], tools, {} as never)
    expect(xml.toolCalls?.[0]).toMatchObject({ name: 'search', input: { pattern: 'x' } })
    expect(await callWithTextTools(client('[1]'), [{ role: 'user', content: 'go' }], tools, {} as never)).toEqual({ content: '[1]' })
  })
})
