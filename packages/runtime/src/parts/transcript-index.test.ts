import { describe, expect, it } from 'vitest'
import type { ChatMessage, ChatOptions, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { InMemoryAdapter } from '../memory/in-memory'
import { compactTranscriptSemantic } from './turn-sequencer'
import { appendIndexedMessage, backfillMessageIndex, indexMessage, removeLatestIndexedMessages, searchIndexedMessages, transcriptCountKey, transcriptKey, transcriptMessageKey } from './transcript-index'
import { createSemanticSummarizer, shortenMiddle, summarizeOlderMessages } from './transcript-summary'

class Client implements ILLMClient {
  seen: ChatMessage[][] = []
  constructor(private readonly reply: string | Error) {}
  async *callChat(): AsyncIterable<string> { yield '' }
  async callChatSync(): Promise<string> { return '' }
  async callChatStructured(messages: ChatMessage[], _t?: unknown, _o?: ChatOptions): Promise<LLMStructuredResponse> {
    this.seen.push(messages)
    if (this.reply instanceof Error) throw this.reply
    return { content: this.reply }
  }
}

describe('transcript index', () => {
  it('writes the message and an entry from a persisted counter, and finds it by search', async () => {
    const memory = new InMemoryAdapter()
    await appendIndexedMessage(memory, 's1', { role: 'user', content: 'my dentist appointment is on Friday' }, { now: () => 'T' })
    await appendIndexedMessage(memory, 's1', { role: 'assistant', content: 'Noted.' }, { now: () => 'T' })
    expect(await memory.get(transcriptKey('s1'))).toEqual([{ role: 'user', content: 'my dentist appointment is on Friday' }, { role: 'assistant', content: 'Noted.' }])
    expect(await memory.get(transcriptMessageKey('s1', 1))).toEqual({ sessionId: 's1', role: 'assistant', content: 'Noted.', at: 'T' })
    expect(await memory.get(transcriptCountKey('s1'))).toBe(2)
    const hits = await searchIndexedMessages(memory, 'dentist')
    expect(hits.map((h) => h.content)).toEqual(['my dentist appointment is on Friday'])
    expect(await searchIndexedMessages(memory, '  ')).toEqual([])
  })

  it('a failed index write is reported and the message is still kept', async () => {
    const memory = new InMemoryAdapter()
    const real = memory.set.bind(memory)
    memory.set = async (key: string, value: unknown, mode?: string) => { if (key.startsWith('transcript-msg:')) throw new Error('disk'); return real(key, value, mode) }
    const errors: string[] = []
    await appendIndexedMessage(memory, 's', { role: 'user', content: 'hello' }, { onError: (w) => errors.push(w) })
    expect(errors).toEqual(['index'])
    expect(await memory.get(transcriptKey('s'))).toHaveLength(1)
  })

  it('backfills older conversations once', async () => {
    const memory = new InMemoryAdapter()
    await memory.set(transcriptKey('old'), [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }])
    await backfillMessageIndex(memory, { now: () => 'T' })
    expect(await memory.get(transcriptMessageKey('old', 1))).toMatchObject({ content: 'b' })
    expect(await memory.get(transcriptCountKey('old'))).toBe(2)
    await memory.set(transcriptKey('late'), [{ role: 'user', content: 'x' }])
    await backfillMessageIndex(memory)
    expect(await memory.get(transcriptCountKey('late'))).toBeUndefined()
  })
})

describe('semantic summariser', () => {
  const older: ChatMessage[] = [{ role: 'user', content: 'The budget is 4000 euro.' }, { role: 'assistant', content: 'Understood.' }]
  it('asks once with the messages as JSON and returns the trimmed summary', async () => {
    const llm = new Client(JSON.stringify({ summary: '  Budget 4000 euro.  ' }))
    expect(await summarizeOlderMessages(older, llm)).toBe('Budget 4000 euro.')
    expect(llm.seen).toHaveLength(1)
    expect(llm.seen[0]![1]!.content).toContain('"The budget is 4000 euro."')
  })
  it('answers null on an error, an empty summary or too large an input', async () => {
    expect(await summarizeOlderMessages(older, new Client(new Error('x')))).toBeNull()
    expect(await summarizeOlderMessages(older, new Client(JSON.stringify({ summary: ' ' })))).toBeNull()
    expect(await summarizeOlderMessages([{ role: 'user', content: 'a'.repeat(100) }], new Client('{}'), { maxInputChars: 10 })).toBeNull()
    expect(await summarizeOlderMessages([], new Client('{}'))).toBeNull()
  })
  it('keeps the start and end of a long message', () => {
    const long = 'a'.repeat(9000) + 'b'.repeat(5000) + 'c'.repeat(3000)
    expect(shortenMiddle(long)).toBe('a'.repeat(9000) + '\n[... omitted ...]\n' + 'c'.repeat(3000))
  })
  it('plugs into the fold; a failing summariser gives the free fold', async () => {
    const long: ChatMessage[] = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` }))
    const ok = await compactTranscriptSemantic(long, createSemanticSummarizer(new Client(JSON.stringify({ summary: 'S' }))), { maxMessages: 12, maxChars: 100000, keepRecent: 4, previewChars: 20, maxSummaryChars: 1000 })
    expect(ok.transcript[0]!.content).toBe('[Earlier conversation summary]\nS')
    const bad = await compactTranscriptSemantic(long, createSemanticSummarizer(new Client(new Error('x'))), { maxMessages: 12, maxChars: 100000, keepRecent: 4, previewChars: 20, maxSummaryChars: 1000 })
    expect(bad.transcript[0]!.content).toContain('user: message 0')
  })
})

describe('removeLatestIndexedMessages', () => {
  it('forgets the taken-back messages and keeps an older one with the same text', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'remove-latest' })
    for (const content of ['museum day', 'train times', 'museum day']) await indexMessage(memory, 's', { role: 'user', content })
    await removeLatestIndexedMessages(memory, 's', [{ role: 'user', content: 'museum day' }])
    expect((await searchIndexedMessages(memory, 'museum')).length).toBe(1)
    await removeLatestIndexedMessages(memory, 's', [{ role: 'user', content: 'museum day' }])
    expect(await searchIndexedMessages(memory, 'museum')).toEqual([])
    expect((await searchIndexedMessages(memory, 'train')).length).toBe(1)
  })
})
