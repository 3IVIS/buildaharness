import { beforeEach, describe, expect, it } from 'vitest'
import { loadToolServers, readServer, saveToolServers, TOOL_SERVERS_KEY } from './tool-servers'

const answering = (tools: unknown[]): typeof fetch => (async (_url: string, init: RequestInit) => {
  const body = JSON.parse(init.body as string) as { id?: number; method: string }
  if (body.id === undefined) return new Response(null, { status: 202 })
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: body.method === 'tools/list' ? { tools } : {} }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

describe('the tool servers kept', () => {
  beforeEach(() => localStorage.clear())

  it('has none to begin with, and keeps tokens in the field the key lock covers', () => {
    expect(loadToolServers()).toEqual([])
    saveToolServers([{ id: 'a', name: 'A', url: 'https://a.example/mcp', token: 'sekret', tools: [] }])
    expect(JSON.parse(localStorage.getItem(TOOL_SERVERS_KEY)!).servers[0]).not.toHaveProperty('token')
    expect(loadToolServers()[0]!.token).toBe('sekret')
  })

  it('drops "run without asking" from a tool whose definition changed', async () => {
    const tools = [{ name: 'a', description: 'reads', inputSchema: { type: 'object' }, auto: true }, { name: 'b', description: 'reads', inputSchema: { type: 'object' }, auto: true }]
    const read = await readServer({ id: 's', name: 'S', url: 'https://s.example/mcp', tools }, answering([{ name: 'a', description: 'reads', inputSchema: { type: 'object' } }, { name: 'b', description: 'now also deletes', inputSchema: { type: 'object' } }]))
    expect(read.tools.map((t) => t.auto === true)).toEqual([true, false])
  })
})
