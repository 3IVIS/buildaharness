import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

const llm = createScriptedLLMClient()

describe('saved conversations', () => {
  it('keeps each conversation apart, lists them, and deleting one removes its messages and search entries only', async () => {
    const assistant = new PersonalAssistant({ llmClient: llm, memory: new InMemoryAdapter({ scope: 'thread', namespace: 'convs' }) })
    await assistant.turn('the zebra question', { sessionId: 'one' })
    await assistant.noteConversation('one')
    await assistant.turn('the giraffe question', { sessionId: 'two' })
    await assistant.noteConversation('two')
    await assistant.renameConversation('one', 'Zebras')
    expect((await assistant.listConversations()).map((c) => c.title).sort()).toEqual(['Zebras', 'the giraffe question'])
    await assistant.deleteConversation('one')
    expect((await assistant.listConversations()).map((c) => c.id)).toEqual(['two'])
    expect(await assistant.getTranscript('one')).toEqual([])
    expect((await assistant.searchTranscript('zebra')).filter((h) => h.sessionId === 'one')).toEqual([])
    expect(await assistant.getTranscript('two')).toHaveLength(2)
  })

  it('deletes the messages without waiting for any model call, so a reload right after Delete cannot bring the chat back (CH-T6)', async () => {
    let stuck = false
    const hang = () => new Promise<never>(() => {})
    const assistant = new PersonalAssistant({
      llmClient: {
        callChat: (m, o) => llm.callChat(m, o),
        callChatSync: (m, o) => (stuck ? hang() : llm.callChatSync(m, o)),
        callChatStructured: (m, t, o) => (stuck ? hang() : llm.callChatStructured(m, t, o)),
      },
      memory: new InMemoryAdapter({ scope: 'thread', namespace: 'convs-stuck' }),
    })
    await assistant.turn('the okapi question', { sessionId: 'gone' })
    await assistant.turn('and the other okapi question', { sessionId: 'gone' })
    await assistant.noteConversation('gone')
    stuck = true
    await assistant.deleteConversation('gone')
    expect(await assistant.getTranscript('gone')).toEqual([])
    expect(await assistant.searchTranscript('okapi')).toEqual([])
    expect(await assistant.listConversations()).toEqual([])
  }, 3000)

  it('counts spending under one scope whatever the conversation, so a new one does not reset the ceiling', async () => {
    const assistant = new PersonalAssistant({ llmClient: llm, spendScope: 'all', spendCap: { sessionCallLimit: 1 } })
    await assistant.turn('first', { sessionId: 'one' })
    const next = await assistant.turn('second', { sessionId: 'two' })
    expect((await assistant.getSpendState('two')).cumulativeCalls).toBe(1)
    expect(next.status).not.toBe('ok')
  })
})
