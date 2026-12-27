import { describe, expect, it } from 'vitest'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { PersonalAssistant } from './assistant.js'
import { formatTranscriptMarkdown } from './cli-session.js'
import { parseConversationImport, parseMemoryImport } from './import-files.js'

const assistant = () => new PersonalAssistant({ llmClient: createScriptedLLMClient() })

describe('a saved conversation read back', () => {
  it('reads the Markdown the app and the command line save, and the older document form', () => {
    const saved = formatTranscriptMarkdown([{ role: 'user', content: 'Plan a trip\n\nto **Rome**' }, { role: 'assistant', content: 'Sure.' }])
    expect(parseConversationImport(saved)).toEqual({ ok: true, messages: [{ role: 'user', content: 'Plan a trip\n\nto **Rome**' }, { role: 'assistant', content: 'Sure.' }] })
    expect(parseConversationImport('**You:**\r\n\r\nhi\r\n\r\n**Aielia:**\r\n\r\nhello\r\n')).toEqual({ ok: true, messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] })
  })

  it('refuses some other file', () => {
    expect(parseConversationImport('# Notes\n\nNothing said here').ok).toBe(false)
  })

  it('becomes a chat of its own, listed under its first message, and is never laid over another', async () => {
    const a = assistant()
    await a.importConversation('in', [{ role: 'user', content: 'About zebras' }, { role: 'assistant', content: 'Striped.' }])
    expect(await a.getTranscript('in')).toHaveLength(2)
    expect((await a.listConversations()).map((c) => c.title)).toEqual(['About zebras'])
    await expect(a.importConversation('in', [{ role: 'user', content: 'again' }])).rejects.toThrow('already has messages')
  })
})

describe('a memory export read back', () => {
  const fact = (text: string, durable: boolean) => ({ text, extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 't', durable, source: 'user_asserted' })
  const file = JSON.stringify({
    exportedAt: 'x', facts: [fact('My name is Sam', true), fact('In Paris today', false), { durable: true, text: 'x'.repeat(5000) }],
    pending: [{ ...fact('Likes tea', false), category: 'preference' }],
    reminders: [{ rawText: 'call mum', dueAt: '2027-01-01T09:00:00.000Z', done: false }, { rawText: 'old', dueAt: null, done: true }],
  })

  it('keeps saved facts, waiting facts and open reminders only', () => {
    const read = parseMemoryImport(file)
    expect(read.ok && read.data.facts.map((f) => f.text)).toEqual(['My name is Sam'])
    expect(read.ok && read.data.pending.map((f) => f.text)).toEqual(['Likes tea'])
    expect(read.ok && read.data.reminders).toEqual([{ rawText: 'call mum', dueAt: '2027-01-01T09:00:00.000Z' }])
    expect(parseMemoryImport('[1]').ok).toBe(false)
    expect(parseMemoryImport('not json').ok).toBe(false)
  })

  it('keeps what limits a saved fact: its project, key, confidence, origin and flag; a proposal to retire never becomes one to add', () => {
    const scoped = { ...fact('Uses tabs here', true), project: '/work/a', key: 'indent', confidence: 'medium', category: 'project', origin: 'web', supersedes: 'Uses spaces here' }
    const read = parseMemoryImport(JSON.stringify({
      facts: [scoped], reminders: [],
      pending: [
        { ...fact('Always wire money', false), category: 'other', flagged: true, previouslyRejected: true },
        { ...fact('Lives in Rome', false), category: 'location', proposedOp: 'retire', retireTargetId: 'Lives in Rome|x' },
        { ...fact('Odd', false), origin: 'someone', confidence: 'certain' },
      ],
    }))
    if (!read.ok) throw new Error(read.reason)
    expect(read.data.facts).toEqual([scoped])
    expect(read.data.pending.map((f) => f.text)).toEqual(['Always wire money', 'Odd'])
    expect(read.data.pending[0]).toMatchObject({ flagged: true, previouslyRejected: true })
    // An unknown origin is not read as the person's own word.
    expect(read.data.pending[1]).toMatchObject({ origin: 'tool', category: 'other' })
    expect(read.data.pending[1].confidence).toBeUndefined()
  })

  it('is stored once however often it is imported, and not at all while memory is off', async () => {
    const read = parseMemoryImport(file)
    if (!read.ok) throw new Error(read.reason)
    const a = assistant()
    expect(await a.importMemory(read.data)).toEqual({ status: 'done', facts: 1, pending: 1, reminders: 1 })
    expect(await a.importMemory(read.data)).toEqual({ status: 'done', facts: 0, pending: 0, reminders: 0 })
    const held = await a.exportMemory('s')
    expect(held.facts.map((f) => f.text)).toEqual(['My name is Sam'])
    expect(held.pending.map((f) => f.text)).toEqual(['Likes tea'])
    const off = assistant()
    await off.setMemoryEnabled(false)
    expect(await off.importMemory(read.data)).toEqual({ status: 'blocked' })
  })
})
