import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import type { ChatMessage, ILLMClient } from '../llm-client'
import {
  DigestStore, callDigest, writeDigest, conversationDigestId, endConversation, executeRecallTool, recallPointerBlock, storeDigestReader, InMemoryDigestReader,
  digestSystemPrompt, EPISODIC_INDEX_KEY, DIGEST_SYSTEM_MARKER, RECALL_POINTER_LINE, type SessionDigest,
} from './fact-memory-digest'

const BODY = { oneLine: 'Planned a trip', objective: 'Book travel', done: ['dates'], decisions: ['train'], openItems: ['hotel'], nextStep: 'Book the hotel' }
const MSGS: ChatMessage[] = [{ role: 'user', content: 'Plan a trip' }, { role: 'assistant', content: 'When?' }]
const answerWith = (extra: Record<string, unknown> = {}, body: unknown = BODY) => JSON.stringify({ digest: body, containsSecret: false, looksLikeInstruction: false, ...extra })
function client(answer: string) {
  const requests: string[] = []
  const llm = {
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(messages: ChatMessage[]) { requests.push(messages.map((m) => m.content).join('\n')); return { content: answer } },
  }
  return { llm: llm as unknown as ILLMClient, requests }
}
const input = { messages: MSGS, extractFacts: false, digestId: 's:c', sessionId: 's' }
const dg = (id: string, createdAt: string): SessionDigest => ({ sessionId: id, createdAt, ...BODY })

describe('digest store', () => {
  it('applies the retention and clock it is given, and prunes on put', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'p1' })
    let now = Date.parse('2026-04-10T00:00:00Z')
    let days = 90
    const store = new DigestStore(memory, { retentionDays: () => days, now: () => now })
    await store.put(dg('a', '2026-04-01T00:00:00.000Z'))
    await store.put(dg('b', '2026-04-08T00:00:00.000Z'))
    expect((await store.listDigests()).map((d) => d.sessionId)).toEqual(['b', 'a'])
    days = 5
    expect((await store.listDigests()).map((d) => d.sessionId)).toEqual(['b'])
    expect(await store.getDigest('a')).toBeUndefined()
    now += 10 * 86_400_000
    await store.put(dg('c', new Date(now).toISOString()))
    expect(await memory.get(EPISODIC_INDEX_KEY)).toEqual(['c'])
    expect(await memory.get('episodic:a')).toBeUndefined()
    expect(await store.forget()).toBe(1)
  })
  it('mints a conversation id once and clears it at the end', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'p2' })
    expect(await conversationDigestId(memory, 's', () => 'c1')).toBe('s:c1')
    expect(await conversationDigestId(memory, 's', () => 'c2')).toBe('s:c1')
    await endConversation(memory, 's')
    expect(await conversationDigestId(memory, 's', () => 'c2')).toBe('s:c2')
  })
})

describe('digest call', () => {
  it('writes a rolling digest with the injected clock, ids and shortening', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'p3' })
    const { llm, requests } = client(answerWith())
    const r = await writeDigest(memory, llm, { sessionId: 's', messages: MSGS, extractFacts: false }, undefined, undefined, { nowIso: () => '2026-04-10T00:00:00.000Z', mintConversationId: () => 'c9', shorten: (t) => t.toUpperCase() })
    expect(r?.digest).toEqual({ sessionId: 's:c9', createdAt: '2026-04-10T00:00:00.000Z', ...BODY })
    expect(requests[0]).toContain('PLAN A TRIP')
  })
  it('fails closed on a missing judgement, an empty digest and an unusable redaction', async () => {
    expect(await callDigest(client(JSON.stringify({ digest: BODY })).llm, input)).toBeNull()
    expect(await callDigest(client(answerWith({}, { oneLine: '' })).llm, input)).toBeNull()
    expect(await callDigest(client(answerWith({ containsSecret: true })).llm, input)).toBeNull()
  })
  it('replaces a secret with the model redaction and flags an instruction-shaped digest', async () => {
    const red = await callDigest(client(answerWith({ containsSecret: true, redactedDigest: { ...BODY, oneLine: 'redacted' } })).llm, input)
    expect(red?.body.oneLine).toBe('redacted')
    expect((await callDigest(client(answerWith({ looksLikeInstruction: true })).llm, input))?.flagged).toBe(true)
  })
  it('returns flush facts only when asked, with the app categories', async () => {
    const facts = [{ text: 'likes tea', category: 'taste', durable: true }, { text: 'x', category: 'diet', durable: true, confidence: 'low' }, { text: 'skip', durable: false }]
    const llm = client(answerWith({ facts })).llm
    expect(await callDigest(llm, input)).toMatchObject({ facts: [] })
    const r = await callDigest(llm, { ...input, extractFacts: true }, undefined, undefined, { categories: ['diet', 'other'], nowIso: () => 'T' })
    expect(r?.facts.map((f) => [f.text, f.category, f.confidence, f.extractedAt, f.sourceTurn, f.origin])).toEqual([['likes tea', 'other', 'medium', 'T', 'flush:s:c', 'user'], ['x', 'diet', 'low', 'T', 'flush:s:c', 'user']])
  })
  it('the prompt carries the marker and the app categories', () => {
    expect(digestSystemPrompt(['a', 'b'])).toContain(`${DIGEST_SYSTEM_MARKER} so a later`)
    expect(digestSystemPrompt(['a', 'b'])).toContain('"category": "a"|"b"')
  })
})

describe('recall tool', () => {
  const reader = new InMemoryDigestReader([dg('s1', '2026-04-01T10:00:00Z'), dg('s2', '2026-04-02T10:00:00Z')])
  it('lists newest first, opens one, and reports errors as text', async () => {
    const index = await executeRecallTool(reader, {})
    expect(index.indexOf('s2')).toBeLessThan(index.indexOf('s1'))
    expect(index).toContain('<untrusted_external_content>')
    expect(await executeRecallTool(reader, { id: 's1' })).toContain('Next step: Book the hotel')
    expect(await executeRecallTool(reader, { id: 'x' })).toContain('Error: no digest')
    expect(await executeRecallTool({ list: async () => { throw new Error('disk') }, get: async () => undefined }, {})).toBe('Error: recall_memory failed: disk')
    expect(await executeRecallTool(new InMemoryDigestReader([]), {})).toContain('No session digests yet.')
  })
  it('the pointer needs the flag and a digest', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'p4' })
    const r = storeDigestReader(new DigestStore(memory))
    expect(await recallPointerBlock(r, true)).toBe('')
    await new DigestStore(memory).put(dg('s1', new Date().toISOString()))
    expect(await recallPointerBlock(r, true)).toBe(RECALL_POINTER_LINE)
    expect(await recallPointerBlock(r, false)).toBe('')
    expect(await recallPointerBlock(undefined, true)).toBe('')
  })
})
