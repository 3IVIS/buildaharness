// The MCP server (blueprint sections 7.2 and 7.3). It has the rights of an agent and no more: no tool confirms, rejects,
// undoes, erases or records an action, and what it saves waits for the person.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { MemoryClient } from '../memory.js'
import { shownTo } from '../memories.js'
import { wrapRecord } from '../context.js'

export interface McpOptions {
  userId: string
  agentId?: string
  project?: string
  /** One per run of the server: what the agent adds belongs to it. */
  runId?: string
}

const text = (description: string) => ({ type: 'string', description })
const TOOLS = [
  { name: 'memory_search', description: 'What is remembered and was said that bears on a question.', inputSchema: { type: 'object', properties: { query: text('what to look for') }, required: ['query'] } },
  { name: 'memory_add', description: 'Suggest something to remember. It waits for the person to approve it.', inputSchema: { type: 'object', properties: { text: text('one fact, as a sentence') }, required: ['text'] } },
  { name: 'memory_read', description: 'Original messages and actions, oldest first.', inputSchema: { type: 'object', properties: { since: text('ISO date'), cursor: text('from the previous page') } } },
  { name: 'memory_why', description: 'Where a memory came from.', inputSchema: { type: 'object', properties: { id: text('memory id') }, required: ['id'] } },
  { name: 'memory_actions', description: 'What was done and how it ended.', inputSchema: { type: 'object', properties: { query: text('words to look for'), since: text('ISO date') } } },
]
const REVIEW = 'The person approves it with: buildaharness-memory review'

export function createMcpServer(memory: MemoryClient, o: McpOptions): Server {
  const filters = { userId: o.userId, agentId: o.agentId ?? 'mcp' }
  const scope = { ...filters, runId: o.runId ?? `mcp-${Date.now()}` }
  const server = new Server({ name: 'buildaharness-memory', version: '0.2.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }))

  async function call(name: string, args: Record<string, unknown>): Promise<string> {
    const arg = (key: string): string | undefined => (typeof args[key] === 'string' ? (args[key] as string) : undefined)
    const need = (key: string): string => {
      const value = arg(key)
      if (!value) throw new Error(`"${key}" is required`)
      return value
    }
    switch (name) {
      case 'memory_search': {
        const { text: block } = await memory.buildContext(need('query'), { filters, project: o.project })
        const waiting = (await memory.pending({ filters, limit: 100 })).results.filter((m) => shownTo(m, filters)).length
        return [block || 'Nothing remembered bears on this.', waiting ? `${waiting} memories are waiting for approval. ${REVIEW}` : ''].filter(Boolean).join('\n')
      }
      case 'memory_add': {
        const { results } = await memory.propose(need('text'), { ...scope, project: o.project })
        if (results.length === 0) return 'Not stored.'
        const waiting = results.some((m) => m.status === 'waiting' || m.status === 'disputed')
        return waiting ? `Saved, and waiting: it is not used in other conversations until approved. ${REVIEW}` : 'Already remembered.'
      }
      case 'memory_read': {
        const page = await memory.timeline({ filters, since: arg('since'), cursor: arg('cursor'), limit: 20 })
        return wrapRecord(page.results) + (page.cursor ? `\nMore: cursor ${page.cursor}` : '')
      }
      case 'memory_why': {
        const id = need('id')
        const found = await memory.get(id, { filters })
        if (!found || !shownTo(found, filters)) return 'No such memory.'
        const { entries } = await memory.why(id, { filters })
        return wrapRecord(entries.filter((e) => e.scope.agentId === undefined || e.scope.agentId === filters.agentId))
      }
      case 'memory_actions': {
        const { results } = await memory.actions({ filters, query: arg('query'), since: arg('since'), limit: 20 })
        return wrapRecord(results)
      }
      default:
        throw new Error(`no tool ${name}`)
    }
  }

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return { content: [{ type: 'text' as const, text: await call(request.params.name, request.params.arguments ?? {}) }] }
    } catch (error) {
      return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'failed' }], isError: true }
    }
  })
  return server
}
