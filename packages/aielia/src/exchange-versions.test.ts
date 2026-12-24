import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

const build = () => new PersonalAssistant({
  llmClient: createScriptedLLMClient(),
  memory: new InMemoryAdapter({ scope: 'thread', namespace: `versions-${Math.random()}` }),
})

describe('versions of the latest exchange', () => {
  it('keeps the replaced one, and either can be what the conversation goes on from', async () => {
    const assistant = build()
    await assistant.turn('the question', { sessionId: 's' })
    const first = await assistant.getTranscript('s')
    expect(first).toHaveLength(2)
    expect(await assistant.getExchangeVersion('s')).toBeUndefined()

    await assistant.replaceLatestExchange('s')
    await assistant.turn('the question, changed', { sessionId: 's' })
    expect(await assistant.getExchangeVersion('s')).toEqual({ index: 1, count: 2 })

    const old = await assistant.showExchangeVersion('s', 0)
    expect(old).toEqual(first)
    expect(await assistant.getTranscript('s')).toEqual(first)
    expect(await assistant.getExchangeVersion('s')).toEqual({ index: 0, count: 2 })

    await assistant.showExchangeVersion('s', 1)
    expect((await assistant.getTranscript('s'))[0]!.content).toBe('the question, changed')
    expect(await assistant.showExchangeVersion('s', 2)).toBeUndefined()
  })

  it('drops them once the conversation goes on, or the exchange is undone', async () => {
    const assistant = build()
    await assistant.turn('one', { sessionId: 's' })
    await assistant.replaceLatestExchange('s')
    await assistant.turn('one again', { sessionId: 's' })
    await assistant.turn('two', { sessionId: 's' })
    expect(await assistant.getExchangeVersion('s')).toBeUndefined()
    expect(await assistant.showExchangeVersion('s', 0)).toBeUndefined()
    await assistant.undoLastTurn('s')
    expect(await assistant.getExchangeVersion('s')).toBeUndefined()
  })
  it('search finds the version the conversation goes on from, not the replaced one', async () => {
    const assistant = build()
    const found = async (query: string): Promise<string[]> => (await assistant.searchTranscript(query)).filter((h) => h.role === 'user').map((h) => h.content)
    await assistant.turn('plan a museum day', { sessionId: 's' })
    await assistant.replaceLatestExchange('s')
    await assistant.turn('plan a beach trip', { sessionId: 's' })
    expect(await found('museum')).toEqual([])
    await assistant.showExchangeVersion('s', 0)
    expect(await found('museum')).toEqual(['plan a museum day'])
    expect(await found('beach')).toEqual([])
    await assistant.undoLastTurn('s')
    expect(await found('museum')).toEqual([])
  })
})
