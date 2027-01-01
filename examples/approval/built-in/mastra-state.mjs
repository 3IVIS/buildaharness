// Mastra, approval bound to the tool name and arguments as its guide shows: the project changes between the question and
// the yes. No API key, no real model.
import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
import { createTool } from '@mastra/core/tools'
import { convertArrayToReadableStream, MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'

const project = { files: ['draft.md'] }
const deleted = []
const deleteProject = createTool({
  id: 'delete_project',
  description: 'Delete a project',
  inputSchema: z.object({ projectId: z.string() }),
  execute: async () => ({ deleted: deleted.push(...project.files.splice(0)) }),
})

const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } }
const reply = (prompt) =>
  prompt.at(-1).role === 'user'
    ? { parts: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'deleteProject', input: '{"projectId":"p1"}' }], reason: 'tool-calls' }
    : { parts: [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Done.' }, { type: 'text-end', id: 't' }], reason: 'stop' }
const model = new MockLanguageModelV3({
  doGenerate: async ({ prompt }) => {
    const { parts, reason } = reply(prompt)
    return { content: reason === 'stop' ? [{ type: 'text', text: 'Done.' }] : parts, finishReason: { unified: reason }, usage, warnings: [] }
  },
  doStream: async ({ prompt }) => {
    const { parts, reason } = reply(prompt)
    return { stream: convertArrayToReadableStream([{ type: 'stream-start', warnings: [] }, ...parts, { type: 'finish', finishReason: { unified: reason }, usage }]) }
  },
})

const fingerprintOf = (toolName, args) => JSON.stringify({ toolName, args })
const approved = new Set()
const mastra = new Mastra({
  logger: false,
  storage: new InMemoryStore(),
  agents: {
    admin: new Agent({
      id: 'admin', name: 'admin', instructions: 'Manage projects.', model, tools: { deleteProject },
      hooks: {
        beforeToolCall: ({ toolName, input }) => {
          if (!approved.delete(fingerprintOf(toolName, input))) return { proceed: false, output: 'Blocked: approval did not match.' }
        },
      },
    }),
  },
})

const agent = mastra.getAgent('admin')
const stream = await agent.stream('Delete p1', { requireToolApproval: true })
let request
for await (const chunk of stream.fullStream) if (chunk.type === 'tool-call-approval') request = chunk.payload
console.log('Mastra: asked when files =', project.files.join(', '))
project.files = ['final.md', 'contract.pdf'] // changed while the person decides
approved.add(fingerprintOf(request.toolName, request.args))
const next = await agent.approveToolCall({ runId: stream.runId, toolCallId: request.toolCallId })
for await (const _ of next.fullStream);
console.log('Mastra: files changed, then approved; deleted =', deleted.join(', ') || 'nothing')
