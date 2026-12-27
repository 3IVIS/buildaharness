// Deleting a conversation leaves none of its words behind in the records kept beside the transcript.
import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, createActionClaims, processClaim } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { PendingApprovals } from './pending-approval.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

const stored = async (memory: InMemoryAdapter): Promise<string> => JSON.stringify(await memory.search('', Number.MAX_SAFE_INTEGER, 0))

describe('deleting a conversation', () => {
  it('removes its unanswered questions and their drafts', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'leftovers-ask' })
    const assistant = new PersonalAssistant({ llmClient: createScriptedLLMClient(), memory })
    await memory.set('pending-question:s', { pendingClarificationId: 'q1', questions: [], userMessage: 'zebra question', messages: 1 })
    await memory.set('ask-pending:q1', { sessionId: 's', draftReply: 'zebra draft' })
    await memory.set('plan-ask-session:s', 'q2')
    await memory.set('plan-ask-pending:q2', { sessionId: 's', questions: ['zebra plan'] })
    await memory.set('turn-reminders:s', ['r1'])
    await assistant.deleteConversation('s')
    expect(await stored(memory)).not.toContain('zebra')
    expect(await memory.get('turn-reminders:s')).toBeUndefined()
  })

  it('keeps no text of a message that was waiting for a yes, and still refuses a card left open', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'leftovers-gate' })
    const lock = processClaim(memory)
    const approvals = new PendingApprovals({ memory, lock, claims: createActionClaims({ lock, store: memory }), transcript: async () => [], record: async () => undefined, discard: async () => {}, discardLoop: async () => {}, reason: async () => '', keep: async () => {} })
    await approvals.gated('s', 'send zebra to my boss')
    const gate = await approvals.gateOf('s', 'send zebra to my boss')
    expect(gate).toBeDefined()
    await approvals.revoke('s', async () => {})
    expect(await stored(memory)).not.toContain('zebra')
    expect(await approvals.gateOf('s', 'send zebra to my boss')).toBe(gate)
  })
})
