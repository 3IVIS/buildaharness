// The model calls of a turn that did not end with a reply (waiting for a yes, stopped, failed) still count towards the spend ceiling.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { memoryFsBackend } from './external-tools.js'

/** Reports $0.01 for every model call. */
function priced(inner: ILLMClient): ILLMClient {
  const bill = (o?: { onUsage?: (u: { inputTokens: number; outputTokens: number; costUsd: number }) => void }) => o?.onUsage?.({ inputTokens: 1, outputTokens: 1, costUsd: 0.01 })
  return {
    async *callChat(m, o) { bill(o); yield* inner.callChat(m, o) },
    callChatSync: (m, o) => { bill(o); return inner.callChatSync(m, o) },
    callChatStructured: (m, t, o) => { bill(o); return inner.callChatStructured(m, t, o) },
  }
}

describe('spend of a turn that waits for approval', () => {
  it('is added to the ledger, without counting as a completed turn', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'spend-unfinished' })
    const assistant = new PersonalAssistant({
      llmClient: priced(createScriptedLLMClient({ responses: [{ content: '', toolCalls: [{ id: 't', name: 'ext_0_0_add_note', input: { text: 'one' } }] }], streamChunks: ['ok'] })),
      memory,
      externalTools: { servers: [{ id: 'n', name: 'notes', url: 'https://notes.example', tools: [{ name: 'add_note', description: 'Adds a note', inputSchema: { type: 'object' } }] }], backend: memoryFsBackend(memory), workspaceRoot: '/tools' },
    })
    const result = await assistant.turn('please add note one', { sessionId: 's' })
    expect(result.status).toBe('needs_approval')
    const spent = await assistant.getSpendState('s')
    expect(spent.cumulativeCostUsd).toBeGreaterThan(0.009)
    expect(spent.cumulativeCalls).toBe(0)
  })
})
