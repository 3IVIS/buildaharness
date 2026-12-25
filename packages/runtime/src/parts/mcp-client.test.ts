import { describe, expect, it } from 'vitest'
import { callMcpTool, listMcpTools, mcpAddressProblem } from './mcp-client'

/** A server that answers as Streamable HTTP does, as JSON or as an event stream. */
function server(results: Record<string, unknown>, seen: { headers: Record<string, string>; body: Record<string, unknown> }[] = [], stream = false): typeof fetch {
  return (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { id?: number; method: string }
    seen.push({ headers: init.headers as Record<string, string>, body })
    expect(init.redirect).toBe('error')
    if (body.id === undefined) return new Response(null, { status: 202 })
    const reply = JSON.stringify({ jsonrpc: '2.0', id: body.id, result: results[body.method] ?? {} })
    return new Response(stream ? `event: message\ndata: ${reply}\n\n` : reply, { headers: { 'content-type': stream ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'abc' } })
  }) as typeof fetch
}

describe('the MCP client', () => {
  it('takes https, or http only on this machine, and no name or password in the address', () => {
    expect([mcpAddressProblem('https://tools.example/mcp'), mcpAddressProblem('http://localhost:3000/mcp')]).toEqual([undefined, undefined])
    for (const url of ['http://tools.example/mcp', 'file:///etc/passwd', 'https://me:pw@tools.example/', 'nonsense']) expect(mcpAddressProblem(url)).toBeTruthy()
  })

  it('initializes, keeps the session, and lists the tools', async () => {
    const seen: Parameters<typeof server>[1] = []
    const tools = await listMcpTools({ url: 'https://t.example/mcp', token: 'k' }, { fetch: server({ 'tools/list': { tools: [{ name: 'add', description: 'adds', annotations: { readOnlyHint: true } }] } }, seen, true) })
    expect(tools).toEqual([{ name: 'add', description: 'adds', inputSchema: { type: 'object' }, readOnlyHint: true }])
    expect(seen!.map((s) => s.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
    expect(seen![2]!.headers).toMatchObject({ Authorization: 'Bearer k', 'Mcp-Session-Id': 'abc' })
  })

  it('returns a call’s text, and throws when the tool says it failed', async () => {
    const at = { url: 'https://t.example/mcp' }
    expect(await callMcpTool(at, 'add', {}, { fetch: server({ 'tools/call': { content: [{ type: 'text', text: '4' }, { type: 'image' }] } }) })).toBe('4\n[image content not shown]')
    await expect(callMcpTool(at, 'add', {}, { fetch: server({ 'tools/call': { isError: true, content: [{ type: 'text', text: 'boom' }] } }) })).rejects.toThrow('boom')
  })
})
