// The new memory behind Aielia's own surface: a real PersonalAssistant turn, with a scripted model.
import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, MEMORY_FORGOTTEN_KEY, type ChatMessage, type ChatOptions, type ILLMClient, type ToolDefinition } from '@buildaharness/runtime'
import { InMemoryStore } from '@buildaharness/memory'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { DURABLE_FACTS_KEY, PENDING_CONFIRMATION_KEY } from './memory-service.js'
import { MIGRATED_KEY } from './package-memory.js'

/** Reads "attribute=value" as a claim ("?" after it: inferred), and a claim about a held attribute as replacing it. */
function llm(): ILLMClient & { reads: number } {
  const inner = createScriptedLLMClient({ classify: () => ({ isTrivial: true }), streamChunks: ['ok'] })
  const client = {
    reads: 0,
    callChat: inner.callChat.bind(inner),
    callChatSync: inner.callChatSync.bind(inner),
    async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options?: ChatOptions) {
      const system = messages.find((m) => m.role === 'system')?.content ?? ''
      const extracting = system.startsWith('You extract what a memory should keep')
      if (!extracting && !system.startsWith('You compare new claims')) return inner.callChatStructured(messages, tools, options)
      const input = JSON.parse(messages.find((m) => m.role === 'user')!.content)
      options?.onUsage?.({ inputTokens: 10, outputTokens: 5, costUsd: 0 })
      if (extracting) {
        client.reads++
        const claims = (input.entries as { number: number; text: string; new: boolean }[]).flatMap((e) => {
          const m = e.new ? /^(\w+)=([^?]+)(\??)$/.exec(e.text) : null
          return m ? [{ claim: `user ${m[1]} is ${m[2]}`, subject: 'user', attribute: m[1], from: [e.number], how: m[3] ? 'inferred' : 'said', stance: 'asserted', direct: true, lasting: true, sensitive: false }] : []
        })
        return { content: JSON.stringify({ claims, redact: [] }) }
      }
      const attribute = (text: string) => /^user (\w+) is /.exec(text)?.[1]
      const verdicts = (input.claims as { index: number; text: string }[]).map((c) => {
        const other = (input.remembered as { id: string; text: string; status: string }[]).find((r) => attribute(r.text) === attribute(c.text) && r.status !== 'replaced')
        return { index: c.index, forgotten: (input.forgotten as string[]).includes(c.text), ...(other ? { id: other.id, relation: other.text === c.text ? 'same' : 'replaces' } : { relation: 'unrelated' }) }
      })
      return { content: JSON.stringify({ verdicts }) }
    },
  }
  return client
}

async function setup(before?: (kv: InMemoryAdapter) => Promise<void>) {
  const kv = new InMemoryAdapter({ scope: 'thread', namespace: `package-memory-${Math.random()}` })
  await before?.(kv)
  const model = llm()
  const assistant = new PersonalAssistant({ llmClient: model, memory: kv, memoryStore: new InMemoryStore() })
  const say = async (text: string, session = 's1') => {
    await assistant.turn(text, { sessionId: session })
    await assistant.memoryIdle()
  }
  const facts = async (session = 's1') => (await assistant.getMemorySummary(session)).facts.map((f) => f.text).sort()
  return { assistant, kv, model, say, facts }
}

const fact = (text: string, extra: object = {}) => ({ text, extractedAt: '2026-11-01T00:00:00.000Z', sourceTurn: 's0', durable: true, source: 'user_asserted', ...extra })

describe('Aielia on @buildaharness/memory', () => {
  it('copies what is held today, once, and leaves the old lists as they were', async () => {
    const { facts, assistant, kv } = await setup(async (kv) => {
      await kv.set(DURABLE_FACTS_KEY, [fact('user lives in Gdansk'), fact('user may like jazz', { source: 'model_inferred', confidence: 'high', extractedAt: '2026-11-02T00:00:00.000Z' })])
      await kv.set(PENDING_CONFIRMATION_KEY, [fact('user has a cat', { source: 'model_inferred', confidence: 'medium', category: 'other' })])
      await kv.set(MEMORY_FORGOTTEN_KEY, { facts: [{ id: 'x', text: 'user diet is vegan' }], withheld: [] })
    })
    expect(await facts()).toEqual(['user lives in Gdansk', 'user may like jazz'])
    expect((await assistant.getMemorySummary('s1')).pending.map((p) => p.text)).toEqual(['user has a cat'])
    expect(((await kv.get(DURABLE_FACTS_KEY)) as unknown[]).length).toBe(2)
    expect(await kv.get(MIGRATED_KEY)).toMatchObject({ facts: 2, pending: 1 })
  })

  it('learns from a turn, replaces what changed, and forgets for good', async () => {
    const { say, facts, assistant, kv } = await setup(async (kv) => {
      await kv.set(DURABLE_FACTS_KEY, [fact('user lives in Gdansk')])
    })
    await say('city=Gdansk')
    await say('city=Oslo')
    expect(await facts()).toEqual(['user city is Oslo', 'user lives in Gdansk'])
    expect((await assistant.listArchivedFacts()).map((f) => f.text)).toEqual(['user city is Gdansk'])
    const index = (await assistant.getMemorySummary('s1')).facts.findIndex((f) => f.text === 'user lives in Gdansk')
    await assistant.forgetFact(String(index + 1), 's1')
    expect(await facts()).toEqual(['user city is Oslo'])
    // Gone from the old list too, so that switching the setting back does not bring it back.
    expect(await kv.get(DURABLE_FACTS_KEY)).toEqual([])
  })

  it('holds a guess until the person answers, and can take a change back', async () => {
    const { say, facts, assistant } = await setup()
    await say('pet=cat?')
    expect((await assistant.getMemorySummary('s1')).pending.map((p) => p.text)).toEqual(['user pet is cat'])
    await assistant.confirmPendingFact('1')
    expect((await assistant.getMemorySummary('s1')).pending).toEqual([])
    const [confirmed] = (await assistant.getMemorySummary('s1')).facts
    expect([confirmed!.text, confirmed!.source]).toEqual(['user pet is cat', 'user_asserted'])
    await say('city=Oslo')
    const history = await assistant.getMemoryStatus('s1')
    expect(history.auditEntries).toBeGreaterThanOrEqual(3)
    expect(await facts()).toContain('user city is Oslo')
  })

  it('reads nothing while memory is off', async () => {
    const { say, facts, assistant, model } = await setup()
    await assistant.setMemoryEnabled(false)
    await say('city=Oslo')
    expect([model.reads, await facts()]).toEqual([0, []])
  })
})
