import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { loadGoalGraphRecord, saveGoalGraphRecord, createEmptyGoalGraphRecord, mintConcurrentReadyThread } from './goal-graph-store.js'

describe('/undo and the goal tree', () => {
  it('takes back the goals the removed exchange added, so they stop feeding suggestions', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'gu' })
    const base = createScriptedLLMClient({ responses: ['Ack.', 'Ack.'], streamChunks: ['Ack.'] })
    // The turn's own goal writes are stood in for by adding one while the turn is running.
    let goal: string | undefined
    const llm: ILLMClient = {
      ...base,
      callChat: (m, o) => base.callChat(m, o),
      callChatSync: (m, o) => base.callChatSync(m, o),
      async callChatStructured(m, t, o) {
        if (goal) {
          const add = goal
          goal = undefined
          await saveGoalGraphRecord(memory, 'cli', mintConcurrentReadyThread((await loadGoalGraphRecord(memory, 'cli')) ?? createEmptyGoalGraphRecord(), add, null))
        }
        return base.callChatStructured(m, t, o)
      },
    }
    const assistant = new PersonalAssistant({ llmClient: llm, memory })
    const goals = async () => (await loadGoalGraphRecord(memory, 'cli'))?.threads.map((t) => t.successCriteria) ?? []
    for (const message of ['temples in Kyoto', 'how is cheese made']) {
      goal = message
      await assistant.turn(message, { sessionId: 'cli' })
    }
    expect(await goals()).toEqual(['temples in Kyoto', 'how is cheese made'])
    await assistant.undoLastTurn('cli')
    expect(await goals()).toEqual(['temples in Kyoto'])
    await assistant.undoLastTurn('cli')
    expect(await goals()).toEqual([])
  })
})
