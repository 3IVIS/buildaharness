import { describe, it, expect } from 'vitest'
import { FlowExecutionError, type ChatMessage, type ChatOptions, type ILLMClient, type LLMStructuredResponse, type ToolDefinition, type FsBackend } from '@buildaharness/runtime'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

// The classification call gets through and the reply call is refused: that is the model's failure (a surface shows it with Retry and a way to
// change the key), not a reply saying the person's own message is a problem.
const backend: FsBackend = { async readTextFile() { return undefined }, async writeTextFile() {}, async removeFile() {}, async mkdir() {}, async readDir() { return [] } }

function refused(status: number) {
  const inner = createScriptedLLMClient({ responses: ['never'] })
  const client = {
    callChat: (m: ChatMessage[], o?: ChatOptions) => inner.callChat(m, o),
    callChatSync: (m: ChatMessage[], o?: ChatOptions) => inner.callChatSync(m, o),
    async callChatStructured(m: ChatMessage[], t?: ToolDefinition[], o?: ChatOptions): Promise<LLMStructuredResponse> {
      if (t && t.length > 0) throw new FlowExecutionError({ nodeId: 'llm-client', message: `refused ${status}`, cause: { status } })
      return inner.callChatStructured(m, t, o)
    },
  } as ILLMClient
  return new PersonalAssistant({ llmClient: client, fileTools: { backend, workspaceRoot: '/ws' }, oneLoopMode: 'enabled' })
}

describe('a model service that refuses the reply call', () => {
  it.each([401, 429, 500])('fails the turn with its own error (%i) instead of a could-not-complete reply', async (status) => {
    await expect(refused(status).turn('what is two plus two', { sessionId: `s${status}` })).rejects.toMatchObject({ cause: { status } })
  })
})
