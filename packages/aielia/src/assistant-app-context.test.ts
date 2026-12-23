import { describe, it, expect } from 'vitest'
import { InMemoryAdapter, renderOutline, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant, type PersonalAssistantOptions } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

async function systemPrompt(extra: Partial<PersonalAssistantOptions>): Promise<string> {
  const inner = createScriptedLLMClient({ responses: ['ok'] })
  const seen: string[] = []
  const note = (messages: { role: string; content: string }[]) => void seen.push(messages.find((m) => m.role === 'system')?.content ?? '')
  const llmClient: ILLMClient = {
    callChat: (m, o) => { note(m); return inner.callChat(m, o) },
    callChatSync: (m, o) => { note(m); return inner.callChatSync(m, o) },
    callChatStructured: (m, t, o) => { note(m); return inner.callChatStructured(m, t, o) },
  }
  await new PersonalAssistant({ llmClient, memory: new InMemoryAdapter({ scope: 'thread', namespace: 'app-context-test' }), ...extra }).turn('What is on the shelf?', { sessionId: 's' })
  return seen.at(-1) ?? ''
}

describe('PersonalAssistant appContext', () => {
  it("adds another app's records to the system prompt, and nothing without it", async () => {
    const appContext = async () => `\n\n[Jars on the shelf]\n${renderOutline(['quince jam'], { label: (j) => j, budgetChars: 200 })}`
    expect(await systemPrompt({ appContext })).toContain('- quince jam')
    expect(await systemPrompt({})).not.toContain('Jars on the shelf')
  })

  it('answers the turn when the source fails', async () => {
    const plain = await systemPrompt({})
    expect(await systemPrompt({ appContext: async () => { throw new Error('no store') } })).toBe(plain)
  })
})
