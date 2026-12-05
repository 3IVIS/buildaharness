import { describe, it, expect } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { defineJudge, judgeMarkers } from './judge'

const client = (reply: string | Error, seen: ChatMessage[][] = []): ILLMClient => ({
  async *callChat() { yield '' },
  async callChatSync() { return '' },
  async callChatStructured(messages): Promise<LLMStructuredResponse> {
    seen.push(messages)
    if (reply instanceof Error) throw reply
    return { content: reply }
  },
})

const covered = defineJudge<{ items: string[] }, boolean>({
  marker: 'You judge coverage',
  system: 'You judge coverage of items.',
  schema: { type: 'object' },
  input: (i) => i,
  read: (p) => (p as { covered?: unknown }).covered === true,
  unusable: { failClosed: () => false },
  skip: (i) => (i.items.length === 0 ? false : undefined),
})

describe('defineJudge', () => {
  it('asks once and reads the verdict', async () => {
    const seen: ChatMessage[][] = []
    expect(await covered({ items: ['a'] }, { client: client('{"covered":true}', seen) })).toBe(true)
    expect(seen[0][0]).toEqual({ role: 'system', content: 'You judge coverage of items.' })
    expect(seen[0][1].content).toBe('{"items":["a"]}')
  })
  it('gives the fail-safe verdict for a failed call or a bad reply', async () => {
    expect(await covered({ items: ['a'] }, { client: client(new Error('down')) })).toBe(false)
    expect(await covered({ items: ['a'] }, { client: client('not json') })).toBe(false)
  })
  it('skips the call when there is nothing to judge', async () => {
    const seen: ChatMessage[][] = []
    expect(await covered({ items: [] }, { client: client('{"covered":true}', seen) })).toBe(false)
    expect(seen).toHaveLength(0)
  })
  it('refuses a marker that is not in the prompt and lists markers', () => {
    expect(() => defineJudge({ marker: 'x y z', system: 'abc', schema: {}, input: () => '', read: () => 1, unusable: { failOpen: () => 1 } })).toThrow(/marker/)
    expect(judgeMarkers([covered])).toEqual(['You judge coverage'])
  })
})
