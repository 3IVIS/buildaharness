// @vitest-environment node
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createGateway, type AuditEntry } from '../src/gateway.js'
import { proxyMcp } from '../src/mcp-proxy.js'

const rig = (policy: Parameters<typeof createGateway>[0]['policy'], answer: 'approve' | 'decline' = 'approve') => {
  const agentIn = new PassThrough()
  const agentOut = new PassThrough()
  const serverIn = new PassThrough()
  const serverOut = new PassThrough()
  const audit: AuditEntry[] = []
  const asked: string[] = []
  const gateway = createGateway({ policy, audit: (e) => void audit.push(e), ask: async (r) => (asked.push(r.tool), answer) })
  const toServer: string[] = []
  serverIn.on('data', (d: Buffer) => toServer.push(...d.toString('utf8').split('\n').filter(Boolean)))
  const toAgent: string[] = []
  agentOut.on('data', (d: Buffer) => toAgent.push(...d.toString('utf8').split('\n').filter(Boolean)))
  const done = proxyMcp({ agentIn, agentOut, serverIn, serverOut }, gateway)
  const send = (m: unknown) => agentIn.write(`${JSON.stringify(m)}\n`)
  const raw = (line: string) => agentIn.write(`${line}\n`)
  return { send, raw, end: () => agentIn.end(), done, toServer, toAgent, audit, asked, serverOut }
}
const tick = () => new Promise((r) => setTimeout(r, 20))

describe('the MCP proxy', () => {
  it('forwards everything but a tool call, puts a tool call to the gateway, and answers a denied call itself', async () => {
    const r = rig({ default: 'deny', tools: { read_file: 'allow' } })
    r.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    r.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'a' } } })
    r.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delete_file', arguments: { path: 'a' } } })
    r.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    r.end()
    expect(await r.done).toBe(2)
    expect(r.toServer.map((l) => JSON.parse(l).method ?? 'x')).toEqual(['initialize', 'tools/call', 'notifications/initialized'])
    expect(JSON.parse(r.toServer[1]!).params.name).toBe('read_file')
    // the denied call never reached the server; the agent was told, as a tool error with the same id
    const reply = JSON.parse(r.toAgent[0]!)
    expect(reply).toMatchObject({ id: 3, result: { isError: true } })
    expect(reply.result.content[0].text).toContain('gateway denied')
    expect(r.audit.map((a) => [a.tool, a.decision])).toEqual([['read_file', 'allow'], ['delete_file', 'deny']])
  })

  it('asks for a call the policy leaves to the person, one at a time, and forwards it when approved', async () => {
    const r = rig({ default: 'ask', tools: {} }, 'approve')
    r.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write_file', arguments: {} } })
    r.end()
    await r.done
    expect(r.asked).toEqual(['write_file'])
    expect(r.toServer.length).toBe(1)
    expect(r.toAgent).toEqual([])
  })

  it('passes what the server says back to the agent untouched', async () => {
    const r = rig({ default: 'allow', tools: {} })
    r.serverOut.write('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}\n')
    await tick()
    expect(r.toAgent).toEqual(['{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}'])
    r.end()
    await r.done
  })

  it('forwards a message that is not a request for the server to judge', async () => {
    const r = rig({ default: 'deny', tools: {} })
    r.send('not json at all')
    r.end()
    await r.done
    expect(r.toServer).toEqual(['"not json at all"'])
  })
})

describe('bah gateway mcp, with a real server process', () => {
  it('runs the server, lets an allowed call through and keeps a denied call from it', async () => {
    const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { runMcpGateway } = await import('../src/gateway-cli.js')
    const dir = await mkdtemp(join(tmpdir(), 'bah-mcp-'))
    try {
      // a tiny MCP-like server: answers every request with the tool it saw, and records the tools it was asked to run
      await writeFile(join(dir, 'server.mjs'), `import { createInterface } from 'node:readline'
const seen = []
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'tools/call') { seen.push(m.params.name); process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'ran ' + m.params.name + ' (server has run: ' + seen.join(',') + ')' }] } }) + '\\n') }
})`)
      await writeFile(join(dir, 'policy.json'), JSON.stringify({ default: 'deny', tools: { echo: 'allow' } }))
      const stdin = new PassThrough()
      const stdout = new PassThrough()
      const out: string[] = []
      stdout.on('data', (d: Buffer) => out.push(...d.toString('utf8').split('\n').filter(Boolean)))
      const notes: string[] = []
      const done = runMcpGateway(['--policy', join(dir, 'policy.json'), '--', process.execPath, join(dir, 'server.mjs')], { stdin, stdout, note: (l) => void notes.push(l) })
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'delete_all', arguments: {} } })}\n`)
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: {} } })}\n`)
      await new Promise((r) => setTimeout(r, 1500))
      stdin.end()
      expect(await done).toBe(0)
      const replies = out.map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id)
      expect(replies[0]).toMatchObject({ id: 1, result: { isError: true } })
      // the server ran echo and never saw delete_all
      expect(replies[1].result.content[0].text).toBe('ran echo (server has run: echo)')
      expect(notes.join('\n')).toContain('denied  delete_all')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 20000)
})

describe('the MCP proxy, against framings that would get round it', () => {
  it.each([
    ['text that only a lenient reader accepts', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"write","arguments":{"n":NaN}}}'],
    ['a batch', '[{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"write"}}]'],
    ['a call with no id', '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"write"}}'],
    ['a call with no tool name', '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":["write"]}}'],
  ])('does not send the server %s', async (_, line) => {
    const s = rig({ default: 'allow', tools: {} })
    s.raw(line)
    s.end()
    await s.done
    expect(s.toServer).toEqual([])
    expect(s.audit).toEqual([])
  })

  it('sends on what it judged, so a repeated key cannot show the server another call', async () => {
    const r = rig({ default: 'deny', tools: {} })
    r.raw('{"jsonrpc":"2.0","id":1,"method":"tools/call","method":"ping","params":{}}')
    r.end()
    await r.done
    expect(r.toServer).toEqual(['{"jsonrpc":"2.0","id":1,"method":"ping","params":{}}'])
  })
})
