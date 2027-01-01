// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMemory, InMemoryStore } from '../index.js'
import { createMcpServer } from './mcp.js'

async function connect() {
  const memory = createMemory({ store: new InMemoryStore() })
  const [theirs, ours] = InMemoryTransport.createLinkedPair()
  await createMcpServer(memory, { userId: 'alice' }).connect(ours)
  const client = new Client({ name: 't', version: '1' })
  await client.connect(theirs)
  const call = async (name: string, args: object) => {
    const out = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text: string }[]; isError?: boolean }
    return { text: out.content[0]!.text, isError: !!out.isError }
  }
  return { memory, client, call }
}

describe('the MCP server', () => {
  it('offers no tool that does what only the person may', async () => {
    const { client } = await connect()
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['memory_search', 'memory_add', 'memory_read', 'memory_why', 'memory_actions'])
  })

  it('says that what it saved is waiting, and does not use it', async () => {
    const { memory, call } = await connect()
    expect((await call('memory_add', { text: 'the build needs Node 22' })).text).toMatch(/waiting.*review/)
    const found = await call('memory_search', { query: 'which Node does the build need' })
    expect(found.text).toContain('1 memories are waiting')
    expect((await memory.getAll({ filters: { userId: 'alice' } })).results.map((m) => [m.status, m.origin])).toEqual([['waiting', 'agent']])
    // once the person approves it, it is recalled
    const [m] = (await memory.getAll({ filters: { userId: 'alice' } })).results
    await memory.confirm(m!.id, { filters: { userId: 'alice' } })
    expect((await call('memory_search', { query: 'Node build' })).text).toContain('the build needs Node 22')
    expect((await call('memory_why', { id: m!.id })).text).toContain('the assistant said')
  })

  it('shows nothing of another user or another agent', async () => {
    const { memory, call } = await connect()
    await memory.add('x', { userId: 'bob', runId: 'b', facts: [{ claim: 'bob secret' }] })
    const other = await memory.add('alice private message', { userId: 'alice', agentId: 'other', runId: 'o', facts: [{ claim: 'private claim' }] })
    const all = [
      await call('memory_search', { query: 'secret private claim message' }),
      await call('memory_read', {}),
      await call('memory_why', { id: other.results[0]!.id }),
    ].map((r) => r.text).join(' ')
    expect(all).not.toMatch(/bob secret|private/)
    expect((await call('memory_add', {})).isError).toBe(true)
    expect((await call('memory_confirm', { id: 'x' })).isError).toBe(true)
  })
})
