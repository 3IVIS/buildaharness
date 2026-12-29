// Differential gate for queue item 20 (claude_cli_protocol, claude_cli_client). The snapshot was written from the code as it was
// before the extraction: every spawn call (command, arguments, options), every result, every error message, and every reply the
// loopback gate wrote, for scripted fake-subprocess scenarios. The extracted parts must reproduce it exactly.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createConnection } from 'node:net'

const spawnMock = vi.fn()
vi.mock('node:child_process', () => {
  const spawn = (...args: unknown[]) => spawnMock(...args)
  return { spawn, default: { spawn } }
})

const { ClaudeCliLLMClient } = await import('./claude-cli-llm-client.js')

type FakeProc = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: () => void; killed: number }
type Script = (proc: FakeProc, ctx: { gatePort?: number; args: string[] }) => void | Promise<void>

const TMP = tmpdir()
/** The repository root, wherever it is checked out (the MCP server path in the spawn config points into it). */
const REPO = resolve(__dirname, '../../..')
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const homedir = () => `${os.tmpdir()}/cli-diff-home-${process.pid}`
  return { ...os, homedir, default: { ...os, homedir } }
})
const PRIVATE_CWD = `${TMP}/cli-diff-home-${process.pid}/.buildaharness/claude-cwd`

const calls: Array<{ command: string; args: unknown; options: unknown }> = []

/** Spawn calls with the run-specific parts (gate port, temp dir, workspace) replaced, so the snapshot is stable. */
function normalise(value: unknown, workspaceRoot?: string): unknown {
  let text = JSON.stringify(value)
  text = text.split(JSON.stringify(REPO).slice(1, -1)).join('<repo>')
  if (workspaceRoot) text = text.split(JSON.stringify(workspaceRoot).slice(1, -1)).join('<workspace>')
  // where `claude` runs: the private folder under the (mocked) home folder
  text = text.split(JSON.stringify(PRIVATE_CWD).slice(1, -1)).join('<private-cwd>')
  text = text.split(JSON.stringify(TMP).slice(1, -1)).join('<tmp>').replace(/TOOL_GATE_PORT\\?":\\?"\d+/g, 'TOOL_GATE_PORT\\":\\"<port>')
  return JSON.parse(text)
}

function installScript(script: Script): void {
  spawnMock.mockImplementation((command: string, args: string[], options: unknown) => {
    calls.push({ command, args, options })
    const proc = new EventEmitter() as FakeProc
    proc.stdout = new EventEmitter()
    proc.stderr = new EventEmitter()
    proc.killed = 0
    proc.kill = () => {
      proc.killed++
      queueMicrotask(() => proc.emit('close', null))
    }
    let gatePort: number | undefined
    const at = args.indexOf('--mcp-config')
    if (at >= 0) {
      try {
        const env = JSON.parse(args[at + 1]).mcpServers?.['file-tools']?.env
        if (env?.TOOL_GATE_PORT) gatePort = Number(env.TOOL_GATE_PORT)
      } catch { /* no config */ }
    }
    queueMicrotask(() => { void script(proc, { gatePort, args }) })
    return proc
  })
}

const out = (proc: FakeProc, text: string): void => { proc.stdout.emit('data', Buffer.from(text)) }
const close = (proc: FakeProc, code: number | null): void => { proc.emit('close', code) }
const line = (o: unknown): string => `${JSON.stringify(o)}\n`
const result = (r: unknown): string => line({ type: 'result', ...(r as object) })

/** One request over the gate socket; resolves with the reply line, or 'no-reply' after ms. The default is long: a scenario that
 * expects an answer must not be cut off by a busy machine (150 ms did that in CI); the scenarios that expect silence pass their own. */
function gateRequest(port: number, request: string, ms = 2000): Promise<string> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: '127.0.0.1' })
    let buffer = ''
    const timer = setTimeout(() => { socket.destroy(); resolve('no-reply') }, ms)
    socket.on('error', () => {})
    socket.on('connect', () => socket.write(request))
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf-8')
      const nl = buffer.indexOf('\n')
      if (nl === -1) return
      clearTimeout(timer)
      resolve(buffer.slice(0, nl))
      socket.end()
    })
  })
}

const TOOLS = [{ name: 'read_file', input_schema: {} }]
const MSGS = [{ role: 'user' as const, content: 'hello' }]

async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return { ok: await run() }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

describe('claude-cli differential (recorded from the code before extraction)', () => {
  beforeEach(() => {
    spawnMock.mockReset()
    calls.length = 0
  })

  it('plain call scenarios', async () => {
    const record: Record<string, unknown> = {}
    const scenarios: Record<string, { script: Script; messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>; options?: Record<string, unknown>; ctor?: Record<string, unknown> }> = {
      success: { script: (p) => { out(p, JSON.stringify({ result: 'hi' })); close(p, 0) } },
      usage_and_cache: {
        script: (p) => { out(p, JSON.stringify({ result: 'r', total_cost_usd: 0.5, usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 10, cache_creation_input_tokens: 2 }, modelUsage: { 'small': { inputTokens: 1 }, 'big': { inputTokens: 90 } } })); close(p, 0) },
      },
      content_field: { script: (p) => { out(p, JSON.stringify({ content: 'from content' })); close(p, 0) } },
      plain_text_stdout: { script: (p) => { out(p, '  not json at all \n'); close(p, 0) } },
      split_chunks: { script: (p) => { out(p, '{"result":"a'); out(p, 'b"}'); close(p, 0) } },
      error_stderr: { script: (p) => { p.stderr.emit('data', Buffer.from(' boom \n')); close(p, 2) } },
      error_stdout_result: { script: (p) => { out(p, JSON.stringify({ is_error: true, result: 'Not logged in' })); close(p, 1) } },
      error_bare_code: { script: (p) => { close(p, 7) } },
      spawn_error: { script: (p) => { p.emit('error', new Error('ENOENT')) } },
      model_and_prompt_dash: { script: (p) => { out(p, JSON.stringify({ result: 'x', model: 'claude-x' })); close(p, 0) }, messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: '-5 degrees' }], options: { model: 'sonnet' } },
      history: { script: (p) => { out(p, JSON.stringify({ result: 'x' })); close(p, 0) }, messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] },
      default_model_and_path: { script: (p) => { out(p, JSON.stringify({ result: 'x' })); close(p, 0) }, ctor: { model: 'opus', claudePath: '/bin/claude-x' } },
      no_messages: { script: (p) => { out(p, JSON.stringify({ result: 'x' })); close(p, 0) }, messages: [] },
    }
    for (const [name, s] of Object.entries(scenarios)) {
      calls.length = 0
      installScript(s.script)
      const usages: unknown[] = []
      const client = new ClaudeCliLLMClient({ claudePath: 'claude', ...(s.ctor ?? {}) })
      const res = await outcome(() => client.callChatSync(s.messages ?? MSGS, { ...(s.options ?? {}), onUsage: (u) => usages.push(u) }))
      record[name] = { res, usages, resolvedModelId: client.resolvedModelId, calls: normalise(calls) }
    }
    // Abort: already aborted, aborted mid-call.
    for (const mode of ['pre', 'mid'] as const) {
      calls.length = 0
      let proc: FakeProc | undefined
      installScript((p) => { proc = p })
      const controller = new AbortController()
      if (mode === 'pre') controller.abort()
      const client = new ClaudeCliLLMClient()
      const pending = outcome(() => client.callChatSync(MSGS, { signal: controller.signal }))
      await new Promise((r) => setTimeout(r, 5))
      if (mode === 'mid') controller.abort()
      record[`abort_${mode}`] = { res: await pending, killed: proc?.killed, calls: normalise(calls) }
    }
    // Structured with no tools: fence stripping.
    installScript((p) => { out(p, JSON.stringify({ result: '```json\n{"a":1}\n```' })); close(p, 0) })
    const client = new ClaudeCliLLMClient()
    record.structured_no_tools_fenced = await outcome(() => client.callChatStructured(MSGS, [], { structuredOutput: { name: 'x', schema: {} } } as never))
    record.structured_no_tools_plain = await outcome(() => client.callChatStructured(MSGS, undefined, {}))
    await expect(JSON.stringify(record, null, 1)).toMatchSnapshot()
  })

  it('streaming and gate scenarios', async () => {
    const record: Record<string, unknown> = {}
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-diff-'))
    const toolUse = (name: string, input: Record<string, unknown>): string => line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name, input }, { type: 'text', text: 'x' }] } })
    try {
      type Case = { script: Script; ctor?: Record<string, unknown>; options?: (log: unknown[]) => Record<string, unknown> }
      const cases: Record<string, Case> = {
        stream_success_with_steps: {
          script: (p) => {
            out(p, line({ type: 'system', subtype: 'init' }))
            out(p, toolUse('mcp__file-tools__read_file', { path: 'a' }))
            out(p, toolUse('plain_name', {}))
            out(p, line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__x__y' }] } }))
            out(p, result({ result: 'done', usage: { input_tokens: 1, output_tokens: 2 }, total_cost_usd: 0.1, modelUsage: { m: { inputTokens: 1 } } }))
            close(p, 0)
          },
          options: (log) => ({ onToolStep: (e: unknown) => log.push(['step', e]), onUsage: (u: unknown) => log.push(['usage', u]) }),
        },
        stream_partial_lines: {
          script: (p) => {
            const full = toolUse('mcp__s__read_file', { path: 'p' }) + 'garbage line\n\n' + result({ result: 'split' })
            for (let i = 0; i < full.length; i += 7) out(p, full.slice(i, i + 7))
            close(p, 0)
          },
          options: (log) => ({ onToolStep: (e: unknown) => log.push(['step', e]) }),
        },
        stream_no_trailing_newline: { script: (p) => { out(p, JSON.stringify({ type: 'result', result: 'tail' })); close(p, 0) } },
        stream_no_result: { script: (p) => { out(p, line({ type: 'system' })); close(p, 0) } },
        stream_last_result_wins: { script: (p) => { out(p, result({ result: 'one' }) + result({ result: 'two' })); close(p, 0) } },
        stream_unicode_split: {
          script: (p) => { const b = Buffer.from(result({ result: 'héllo ✓' })); p.stdout.emit('data', b.subarray(0, 25)); p.stdout.emit('data', b.subarray(25)); close(p, 0) },
        },
        stream_error_with_result_line: { script: (p) => { out(p, result({ is_error: true, result: 'Not logged in' })); close(p, 1) } },
        stream_error_stderr: { script: (p) => { p.stderr.emit('data', Buffer.from('bad')); close(p, 3) } },
        stream_error_bare: { script: (p) => { close(p, 9) } },
        stream_spawn_error: { script: (p) => { p.emit('error', new Error('nope')) } },
        stream_all_families: {
          script: (p) => { out(p, result({ result: 'k' })); close(p, 0) },
          ctor: { fileTools: { workspaceRoot }, remindersFile: '/r.json', shellTools: { workspaceRoot }, webTools: { braveApiKey: 'K' }, actionTools: { workspaceRoot }, model: 'sonnet' },
        },
        gate_allow_default: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ tool: 'read_file', input: { path: 'a' } })); out(p, result({ result: `gate:${r}` })); close(p, 0) },
        },
        gate_deny: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ tool: 'read_file', input: { path: 'a' } })); out(p, result({ result: `gate:${r}` })); close(p, 0) },
          options: (log) => ({ onToolProposal: async (t: string, i: unknown) => { log.push(['proposal', t, i]); return { decision: 'deny', reason: 'no' } } }),
        },
        gate_malformed: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, 'not json\n'); out(p, result({ result: `gate:${r}` })); close(p, 0) },
          options: (log) => ({ onToolProposal: async () => { log.push('called'); return { decision: 'deny' } } }),
        },
        gate_missing_tool: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ input: {} })); out(p, result({ result: `gate:${r}` })); close(p, 0) },
          options: (log) => ({ onToolProposal: async () => { log.push('called'); return { decision: 'deny' } } }),
        },
        gate_throwing_proposal: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ tool: 'read_file' })); out(p, result({ result: `gate:${r}` })); close(p, 0) },
          options: () => ({ onToolProposal: async () => { throw new Error('trace hook') } }),
        },
        gate_timeout_never_answers: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ tool: 'read_file' }), 80); out(p, result({ result: `gate:${r}` })); close(p, 0) },
          options: () => ({ onToolProposal: () => new Promise(() => {}) }),
        },
        gate_dead_socket: {
          script: async (p, c) => {
            await new Promise<void>((resolve) => {
              const s = createConnection({ port: c.gatePort!, host: '127.0.0.1' })
              s.on('error', () => {})
              s.on('connect', () => { s.write(line({ tool: 'read_file' })); s.resetAndDestroy(); setTimeout(resolve, 40) })
            })
            out(p, result({ result: 'survived' })); close(p, 0)
          },
          options: () => ({ onToolProposal: async () => ({ decision: 'allow' }) }),
        },
        gate_pipelined_requests: {
          script: async (p, c) => {
            const reply = await new Promise<string>((resolve) => {
              const s = createConnection({ port: c.gatePort!, host: '127.0.0.1' })
              let buf = ''
              s.on('error', () => {})
              s.on('connect', () => s.write(line({ tool: 'a' }) + line({ tool: 'b' }) + '\n'))
              s.on('data', (d) => { buf += d.toString(); if (buf.split('\n').length >= 3) { resolve(buf); s.end() } })
              setTimeout(() => resolve(buf), 150)
            })
            out(p, result({ result: reply.split('\n').sort().join('|') })); close(p, 0)
          },
          options: (log) => ({ onToolProposal: async (t: string) => { log.push(['proposal', t]); return { decision: t === 'a' ? 'allow' : 'deny', reason: t } } }),
        },
        gate_result_report: {
          script: async (p, c) => {
            const a = await gateRequest(c.gatePort!, line({ kind: 'result', tool: 'fetch_url', input: { url: 'u' }, text: 'body', ok: false, notFound: true }))
            const b = await gateRequest(c.gatePort!, line({ kind: 'result', tool: 'fetch_url', text: 5 }))
            const d = await gateRequest(c.gatePort!, line({ kind: 'result', tool: 'boom', text: 'x' }))
            out(p, result({ result: [a, b, d].join('|') })); close(p, 0)
          },
          options: (log) => ({ onToolResult: async (...a: unknown[]) => { log.push(['result', ...a]); if (a[0] === 'boom') throw new Error('listener') } }),
        },
        gate_execute: {
          script: async (p, c) => {
            const rs: string[] = []
            for (const tool of ['web_search', 'decline', 'explode']) rs.push(await gateRequest(c.gatePort!, line({ kind: 'execute', tool, input: { q: 1 } })))
            rs.push(await gateRequest(c.gatePort!, line({ kind: 'execute', input: {} })))
            out(p, result({ result: rs.join('|') })); close(p, 0)
          },
          options: (log) => ({ onToolExecute: async (t: string, i: unknown) => { log.push(['execute', t, i]); if (t === 'explode') throw new Error('net down'); return t === 'decline' ? undefined : `text for ${t}` } }),
        },
        gate_execute_without_listener: {
          script: async (p, c) => { const r = await gateRequest(c.gatePort!, line({ kind: 'execute', tool: 'web_search' })); out(p, result({ result: r })); close(p, 0) },
        },
        abort_mid_stream: { script: () => {}, options: () => ({}) },
      }
      for (const [name, c] of Object.entries(cases)) {
        calls.length = 0
        installScript(c.script)
        const log: unknown[] = []
        const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot }, ...(c.ctor ?? {}) })
        const controller = new AbortController()
        const options = { ...(c.options?.(log) ?? {}), ...(name === 'abort_mid_stream' ? { signal: controller.signal } : {}) }
        const pending = outcome(() => client.callChatStructured(MSGS, TOOLS, options))
        if (name === 'abort_mid_stream') { await new Promise((r) => setTimeout(r, 30)); controller.abort() }
        const res = await pending
        record[name] = { res, log, resolvedModelId: client.resolvedModelId, calls: normalise(calls, workspaceRoot) }
      }
      // No tool family configured.
      calls.length = 0
      record.tools_without_family = await outcome(() => new ClaudeCliLLMClient().callChatStructured(MSGS, TOOLS, {}))
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
    await expect(JSON.stringify(record, null, 1)).toMatchSnapshot()
  })
})
