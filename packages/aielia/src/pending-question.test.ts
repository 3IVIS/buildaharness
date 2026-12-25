import { describe, it, expect } from 'vitest'
import { InMemoryAdapter } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

// A question card asked of the person must still be there after a reload: what was asked is kept with the conversation until it moves on.
const drafting = JSON.stringify({ reply: 'One question first.', success_criteria: 'Done', rationale: 'r', ready_for_approval: false, tasks: [{ id: 't1', description: 'Measure', depends_on: [], risk_level: 'LOW' }], question: { id: 'q1', question: 'Which material?', options: [{ label: 'Oak' }, { label: 'Stone' }] } })

describe('a pending question', () => {
  it('is given back to a new assistant over the same store, and is gone once the chat is cleared', async () => {
    const memory = new InMemoryAdapter({ scope: 'thread', namespace: 'pending-question' })
    const client = createScriptedLLMClient({ responses: [], sideResponses: [['drafting a multi-step plan', drafting]], classify: () => ({ needsMultiStepPlan: true }) })
    const make = () => new PersonalAssistant({ llmClient: client, memory, planMode: 'gated' })
    const asked = await make().turn('plan my kitchen', { sessionId: 's' })
    expect(asked.status).toBe('needs_clarification')
    const again = make()
    expect(await again.getPendingQuestion('s')).toMatchObject({ pendingClarificationId: asked.pendingClarificationId, userMessage: 'plan my kitchen' })
    await again.deleteConversation('s')
    expect(await again.getPendingQuestion('s')).toBeUndefined()
  })
})
