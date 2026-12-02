import { describe, expect, it, vi } from 'vitest'
import { ClaudeCliClient, type ProcessEvents, type ProcessRunner, type ToolGateHost } from './claude-cli-client'

function runnerOf(script: (events: ProcessEvents, args: string[]) => void): { runner: ProcessRunner; calls: Array<{ command: string; args: string[]; cwd: string }>; kills: number[] } {
  const calls: Array<{ command: string; args: string[]; cwd: string }> = []
  const kills: number[] = []
  const runner: ProcessRunner = {
    spawn(command, args, options, events) {
      calls.push({ command, args, cwd: options.cwd })
      queueMicrotask(() => script(events, args))
      return { kill: () => { kills.push(1); queueMicrotask(() => events.onClose(null)) } }
    },
  }
  return { runner, calls, kills }
}
const result = (r: object): string => `${JSON.stringify({ type: 'result', ...r })}\n`
const msgs = [{ role: 'user' as const, content: 'hello' }]

describe('claude_cli_client', () => {
  it('a plain call runs in the given folder, reports usage and the model', async () => {
    const { runner, calls } = runnerOf((e) => { e.onStdout(JSON.stringify({ result: 'hi', model: 'm', usage: { input_tokens: 1, output_tokens: 2 } })); e.onClose(0) })
    const client = new ClaudeCliClient({ runner, cwd: '/tmp/x', model: 'sonnet' })
    const onUsage = vi.fn()
    expect(await client.callChatSync(msgs, { onUsage })).toBe('hi')
    expect(calls[0].cwd).toBe('/tmp/x')
    expect(calls[0].command).toBe('claude')
    expect(calls[0].args).toContain('sonnet')
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 1, outputTokens: 2 })
    expect(client.resolvedModelId).toBe('m')
  })

  it('failures use the stderr, the result object or the exit code; an abort kills the process', async () => {
    const failing = runnerOf((e) => { e.onStderr('bad'); e.onClose(2) })
    await expect(new ClaudeCliClient({ runner: failing.runner, cwd: '.' }).callChatSync(msgs)).rejects.toThrow('bad')
    const hung = runnerOf(() => {})
    const controller = new AbortController()
    const pending = new ClaudeCliClient({ runner: hung.runner, cwd: '.' }).callChatSync(msgs, { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toThrow('claude exited with code null')
    expect(hung.kills).toHaveLength(1)
  })

  it('a call with tools needs the surface and the gate; it asks the caller, adds the port, and closes the gate', async () => {
    const closed = vi.fn()
    let handle: ((line: string) => Promise<string>) | undefined
    const gate: ToolGateHost = { listen: async (h) => { handle = h; return { port: 4321, close: closed } } }
    let seenConfig: { mcpServers: Record<string, { env: Record<string, string>; command: string }> } | undefined
    const { runner } = runnerOf(async (e, args) => {
      seenConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1])
      const reply = await handle!('{"tool":"read_file","input":{"p":1}}')
      e.onStdout(result({ result: `gate:${reply}` }))
      e.onClose(0)
    })
    const tools = [{ name: 'read_file', input_schema: {} }]
    const surface = { available: () => true, unavailableMessage: 'no', workspaceRoot: () => '/w', server: () => ({ command: 'node', args: ['s.mjs'] }), env: () => ({ X: '1' }) }
    const client = new ClaudeCliClient({ runner, cwd: '.', gate, tools: surface })
    const onToolProposal = vi.fn(async () => ({ decision: 'deny' as const, reason: 'r' }))
    const out = await client.callChatStructured(msgs, tools, { onToolProposal })
    expect(out).toEqual({ content: 'gate:{"decision":"deny","reason":"r"}' })
    expect(seenConfig!.mcpServers['file-tools'].env).toEqual({ WORKSPACE_ROOT: '/w', TOOL_GATE_PORT: '4321', X: '1' })
    expect(closed).toHaveBeenCalledOnce()

    await expect(new ClaudeCliClient({ runner, cwd: '.', gate }).callChatStructured(msgs, tools)).rejects.toThrow('tool surface')
    await expect(new ClaudeCliClient({ runner, cwd: '.', gate, tools: { ...surface, available: () => false } }).callChatStructured(msgs, tools)).rejects.toThrow('no')
  })

  it('afterCall can replace the reply; the gate closes even when the call fails', async () => {
    const closed = vi.fn()
    const gate: ToolGateHost = { listen: async () => ({ port: 1, close: closed }) }
    const surface = { available: () => true, unavailableMessage: '', workspaceRoot: () => '/w', server: () => ({ command: 'n', args: [] }), env: () => ({}), afterCall: async () => ({ content: '', toolCalls: [{ id: 's', name: 'x', input: {} }] }) }
    const ok = runnerOf((e) => { e.onStdout(result({ result: 'r' })); e.onClose(0) })
    const res = await new ClaudeCliClient({ runner: ok.runner, cwd: '.', gate, tools: surface }).callChatStructured(msgs, [{ name: 't', input_schema: {} }])
    expect(res.toolCalls?.[0].id).toBe('s')
    const bad = runnerOf((e) => e.onClose(1))
    await expect(new ClaudeCliClient({ runner: bad.runner, cwd: '.', gate, tools: surface }).callChatStructured(msgs, [{ name: 't', input_schema: {} }])).rejects.toThrow()
    expect(closed).toHaveBeenCalledTimes(2)
  })

  it('no tools: a structured call strips a fence', async () => {
    const { runner } = runnerOf((e) => { e.onStdout(JSON.stringify({ result: '```json\n{"a":1}\n```' })); e.onClose(0) })
    const out = await new ClaudeCliClient({ runner, cwd: '.' }).callChatStructured(msgs, [], { structuredOutput: { name: 'x', schema: {} } } as never)
    expect(out.content).toBe('{"a":1}')
  })
})
