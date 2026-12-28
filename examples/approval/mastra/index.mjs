// Mastra + buildaharness: a tool that suspends, and only runs what was shown.
// The model is the AI SDK's MockLanguageModelV3: no API key, no real call.
import { Mastra } from '@mastra/core'
import { Agent } from '@mastra/core/agent'
import { InMemoryStore } from '@mastra/core/storage'
import { createTool } from '@mastra/core/tools'
import { MockLanguageModelV3, convertArrayToReadableStream } from 'ai/test'
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'
import { z } from 'zod'

// ---- outside state ----
const projects = new Map([['p1', { files: ['a.txt'] }], ['p2', { files: ['draft.md'] }]])

// ---- approval ----
const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    delete_project: {
      parse: (raw) => z.object({ projectId: z.string() }).parse(raw),
      preview: async ({ projectId }) => {
        const project = projects.get(projectId)
        if (!project) throw new Error(`no project ${projectId}`)
        return {
          shown: { summary: `Delete ${projectId} (${project.files.length} file(s))`, details: project.files.join('\n'), reversible: false },
          basis: { files: project.files }, // the fingerprint covers kind, payload and basis, not the summary
        }
      },
      apply: async ({ projectId }) => {
        projects.delete(projectId)
        return { deleted: projectId }
      },
    },
  },
})

// ---- the tool ----
const deleteProject = createTool({
  id: 'delete_project',
  description: 'Delete a project',
  inputSchema: z.object({ projectId: z.string() }),
  suspendSchema: z.object({ pendingId: z.string(), fingerprint: z.string(), summary: z.string(), details: z.string() }),
  resumeSchema: z.object({ approved: z.boolean(), pendingId: z.string(), fingerprint: z.string() }),
  execute: async (input, context) => {
    const { resumeData, suspend } = context.agent
    if (!resumeData) {
      const p = await approvals.stage('delete_project', input)
      return await suspend({ pendingId: p.id, fingerprint: p.fingerprint, summary: p.shown.summary, details: p.shown.details })
    }
    if (!resumeData.approved) {
      await approvals.reject(resumeData.pendingId)
      return { status: 'rejected' }
    }
    const r = await approvals.approve(resumeData.pendingId, resumeData.fingerprint)
    return r.status === 'applied' ? r : { status: r.status, reason: r.reason ?? r.error }
  },
})

// ---- mock model: calls the tool, then answers in text ----
const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } }
let n = 0
function reply(prompt) {
  const last = prompt.at(-1)
  if (last.role === 'user') {
    const projectId = JSON.stringify(last.content).match(/p\d/)[0]
    return [{ type: 'tool-call', toolCallId: `call-${++n}`, toolName: 'deleteProject', input: JSON.stringify({ projectId }) }]
  }
  return [{ type: 'text', text: 'Done.' }]
}
const finish = (content) => ({ unified: content[0].type === 'tool-call' ? 'tool-calls' : 'stop' })
const model = new MockLanguageModelV3({
  doGenerate: async ({ prompt }) => {
    const content = reply(prompt)
    return { content, finishReason: finish(content), usage, warnings: [] }
  },
  doStream: async ({ prompt }) => {
    const content = reply(prompt)
    const parts = content[0].type === 'text'
      ? [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: content[0].text }, { type: 'text-end', id: 't' }]
      : content
    return { stream: convertArrayToReadableStream([{ type: 'stream-start', warnings: [] }, ...parts, { type: 'finish', finishReason: finish(content), usage }]) }
  },
})

// ---- the agent, as you already have it ----
const mastra = new Mastra({
  logger: false,
  storage: new InMemoryStore(), // needed to resume a suspended run
  agents: {
    admin: new Agent({ id: 'admin', name: 'admin', instructions: 'Manage projects.', model, tools: { deleteProject } }),
  },
})
const agent = mastra.getAgent('admin')

async function propose(text) {
  const out = await agent.generate(text)
  if (out.finishReason !== 'suspended') throw new Error(`expected a suspended run, got ${out.finishReason}`)
  return { runId: out.runId, toolCallId: out.suspendPayload.toolCallId, shown: out.suspendPayload.suspendPayload }
}
// The resume data comes from your app, from what the person was shown. Never from the model.
async function answer({ runId, toolCallId, shown }) {
  const out = await agent.resumeGenerate(
    { approved: true, pendingId: shown.pendingId, fingerprint: shown.fingerprint },
    { runId, toolCallId },
  )
  return out.toolResults.map((t) => t.payload?.result ?? t.result).at(-1)
}

console.log('1. Action held')
const a = await propose('Delete p1')
console.log('   shown:', a.shown.summary)
console.log('   p1 exists:', projects.has('p1'))

console.log('2. Approval applies it once')
console.log('   result:', (await answer(a)).status, '| p1 exists:', projects.has('p1'))
const again = await approvals.approve(a.shown.pendingId, a.shown.fingerprint)
console.log('   same approval again:', again.status, again.reason)

console.log('3. A changed state is refused')
const b = await propose('Delete p2')
console.log('   shown:', b.shown.summary)
projects.get('p2').files[0] = 'final.md' // renamed in the meantime; the summary would read the same
console.log('   meanwhile draft.md -> final.md')
const r = await answer(b)
console.log('   result:', r.status, r.reason, '| p2 exists:', projects.has('p2'))
