import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { InMemoryAdapter, FORGOTTEN_SCREEN_MARKER } from '@buildaharness/runtime'
import type { ChatMessage, ILLMClient, MemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { DIGEST_SYSTEM_MARKER, listDigests, DigestStore } from './episodic-digest.js'
import { DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY, AUDIT_LOG_KEY, type PendingFact } from './memory-service.js'
import type { UserFact } from './fact-extraction.js'

const CITY = 'Gdańsk'
const FACT: UserFact = { text: `the user lives in ${CITY}`, extractedAt: '2026-12-30T00:00:00.000Z', sourceTurn: 'turn:cli', source: 'user_asserted', durable: true }

/**
 * The digest call answers from whatever it is shown (so a transcript that says the city yields a digest that does). The screening call
 * stands in for the model's judgement: in this test, "gives the fact away" means naming the city.
 */
function makeLlm(screen: 'judges' | 'unusable' = 'judges') {
  const seen: { digest: string[]; screens: number } = { digest: [], screens: 0 }
  const base = createScriptedLLMClient({ responses: ['Ack.', 'Ack.', 'Ack.'], streamChunks: ['Ack.'] })
  const llm: ILLMClient = {
    callChat: (m, o) => base.callChat(m, o),
    callChatSync: (m, o) => base.callChatSync(m, o),
    async callChatStructured(messages, tools, options) {
      const system = messages.find((m) => m.role === 'system')?.content ?? ''
      const user = messages.find((m) => m.role === 'user')?.content ?? ''
      if (system.includes(DIGEST_SYSTEM_MARKER)) {
        seen.digest.push(user)
        const said = user.includes(CITY)
        return {
          content: JSON.stringify({
            digest: { oneLine: said ? `The user said they live in ${CITY}` : 'Small talk', objective: 'chat', done: ['greeted'], decisions: [], openItems: [], nextStep: said ? `Keep in mind they live in ${CITY}` : 'Wait' },
            containsSecret: false, looksLikeInstruction: false,
            facts: said ? [{ text: `lives in ${CITY}`, category: 'location', confidence: 'medium', durable: true, containsSecret: false, looksLikeInstruction: false }] : [],
          }),
        }
      }
      if (system.includes(FORGOTTEN_SCREEN_MARKER)) {
        seen.screens++
        if (screen === 'unusable') return { content: 'cannot say' }
        const { items } = JSON.parse(user) as { items: { index: number; text: string }[] }
        return { content: JSON.stringify({ mentions: items.filter((i) => i.text.includes(CITY)).map((i) => i.index) }) }
      }
      return base.callChatStructured(messages, tools, options)
    },
  }
  return { llm, seen }
}

async function setup(namespace: string, screen: 'judges' | 'unusable' = 'judges') {
  const memory: MemoryAdapter = new InMemoryAdapter({ scope: 'thread', namespace })
  await memory.set(DURABLE_FACTS_KEY, [FACT])
  await memory.set('transcript:cli', [{ role: 'user', content: `I live in ${CITY}.` }, { role: 'assistant', content: `Got it, you live in ${CITY}.` }] satisfies ChatMessage[])
  const { llm, seen } = makeLlm(screen)
  return { memory, seen, assistant: new PersonalAssistant({ llmClient: llm, memory }) }
}

const exported = async (assistant: PersonalAssistant) => {
  const { audit: _audit, ...rest } = await assistant.exportMemory('cli')
  return JSON.stringify(rest)
}

describe('a forgotten fact does not come back', () => {
  beforeEach(() => { process.env.AUDIT_EPISODIC_DIGEST = '1'; process.env.AUDIT_MEMORY_AUDIT_LOG = '1' })
  afterEach(() => { delete process.env.AUDIT_EPISODIC_DIGEST; delete process.env.AUDIT_MEMORY_AUDIT_LOG })

  it('through the digest of the conversation that stated it, written after /memory forget', async () => {
    const { assistant, memory } = await setup('fg1')
    await assistant.forgetFact('1', 'cli')
    await assistant.clearSession('cli')
    expect(await listDigests(memory)).toHaveLength(1)
    expect(await exported(assistant)).not.toContain(CITY)
  })

  it('through a digest or a pending guess written before the forget', async () => {
    const { assistant, memory } = await setup('fg2')
    await assistant.endSession('cli')
    await memory.set(PENDING_CONFIRMATION_KEY, [{ ...FACT, text: `may live in ${CITY}`, category: 'location', durable: false } as PendingFact])
    expect(await exported(assistant)).toContain(CITY)
    await assistant.forgetFact('1', 'cli')
    expect(await exported(assistant)).not.toContain(CITY)
    // the rest of the digest is kept
    expect((await listDigests(memory))[0]!.done).toEqual(['greeted'])
  })

  it('removes a digest and writes none when the check gives no answer', async () => {
    const { assistant, memory } = await setup('fg3', 'unusable')
    await assistant.endSession('cli')
    await assistant.forgetFact('1', 'cli')
    expect(await listDigests(memory)).toEqual([])
    await assistant.clearSession('cli')
    expect(await listDigests(memory)).toEqual([])
  })

  it('erase keeps no copy of the text, and hides the messages that stated it from later digests', async () => {
    const { assistant, memory, seen } = await setup('fg4')
    await assistant.forgetFact('1', 'cli', true)
    expect(JSON.stringify([await memory.get('memory-forgotten'), await memory.get(AUDIT_LOG_KEY)])).not.toContain(CITY)
    await assistant.turn('thanks', { sessionId: 'cli' })
    await assistant.clearSession('cli')
    expect(seen.digest.at(-1)).not.toContain(CITY)
    expect(await new DigestStore(memory).exportAll()).toHaveLength(1)
  })

  it('costs no extra model call when nothing was forgotten', async () => {
    const { assistant, seen } = await setup('fg5')
    await assistant.clearSession('cli')
    expect(seen.screens).toBe(0)
  })

  it('an undone forget is no longer held back', async () => {
    const { assistant, memory } = await setup('fg6')
    await assistant.forgetFact('1', 'cli')
    const removal = (await assistant.memoryHistory(20)).find((e) => e.writer === 'forget')!
    await assistant.undoMemoryChange(String(removal.seq), 'cli')
    await assistant.clearSession('cli')
    expect((await listDigests(memory))[0]!.oneLine).toContain(CITY)
  })
})
