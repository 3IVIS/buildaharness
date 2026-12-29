import { describe, expect, it, vi } from 'vitest'
import {
  answerClaudeToolGate, buildClaudeMcpConfig, buildClaudePlainArgs, buildClaudePrompt, buildClaudeStreamArgs, claudeFailureMessage,
  createClaudeStreamReader, parseClaudeCliOutput, primaryModelFromUsage, stripClaudeMcpToolPrefix, stripJsonCodeFence, CLAUDE_TOO_OLD,
} from './claude-cli-protocol'
import { ClaudeHostClient, type ClaudeHost } from './claude-cli-host-client'
import { createErrorClassifier } from './error-classes'

describe('claude_cli_protocol', () => {
  it('builds the prompt: bare single message, framed history, fallback system text', () => {
    expect(buildClaudePrompt([{ role: 'user', content: 'hi' }])).toEqual({ systemPrompt: 'You are a helpful assistant.', prompt: 'hi' })
    expect(buildClaudePrompt([])).toEqual({ systemPrompt: 'You are a helpful assistant.', prompt: '' })
    const framed = buildClaudePrompt([{ role: 'system', content: 'S' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }])
    expect(framed.systemPrompt).toBe('S')
    expect(framed.prompt).toContain('User: a\n\nAssistant: b')
    expect(framed.prompt.endsWith("The user's current message:\nc")).toBe(true)
  })

  it('parses a result: cache tokens count inside inputTokens, the main model wins, text that is not JSON is the reply', () => {
    const parsed = parseClaudeCliOutput(JSON.stringify({ result: 'r', total_cost_usd: 0.2, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 5, cache_creation_input_tokens: 3 }, modelUsage: { a: { inputTokens: 1 }, b: { inputTokens: 9 } } }))
    expect(parsed).toEqual({ reply: 'r', model: 'b', usage: { inputTokens: 9, outputTokens: 2, cachedInputTokens: 5, cacheWriteTokens: 3, costUsd: 0.2 } })
    expect(parseClaudeCliOutput(' plain \n')).toEqual({ reply: 'plain' })
    expect(primaryModelFromUsage(undefined)).toBeUndefined()
  })

  it('failure message order: stderr, then result of stdout, then the code', () => {
    expect(claudeFailureMessage('{"result":"x"}', ' err ', 1)).toBe('err')
    expect(claudeFailureMessage('{"is_error":true,"result":" Not logged in "}', '', 1)).toBe('Not logged in')
    expect(claudeFailureMessage('junk', '', 7)).toBe('claude exited with code 7')
  })

  it('strips a fence around the whole reply only', () => {
    expect(stripJsonCodeFence('```json\n{"a":1}\n```')).toBe('{"a":1}')
    expect(stripJsonCodeFence('text ```x``` more')).toBe('text ```x``` more')
    expect(stripClaudeMcpToolPrefix('mcp__file-tools__read_file')).toBe('read_file')
    expect(stripClaudeMcpToolPrefix('read_file')).toBe('read_file')
  })

  it('argument lists: no tools, strict MCP, the prompt after --; stream adds verbose and skips permission prompts', () => {
    const plain = buildClaudePlainArgs({ systemPrompt: 's', prompt: '-5', model: 'm' })
    expect(plain.slice(-4)).toEqual(['--model', 'm', '--', '-5'])
    expect(plain[plain.indexOf('--tools') + 1]).toBe('')
    expect(plain).toContain('--strict-mcp-config')
    const mcp = buildClaudeMcpConfig({ command: 'node', args: ['x.mjs'], env: { A: '1' } })
    const stream = buildClaudeStreamArgs({ systemPrompt: 's', prompt: 'p', mcpConfig: mcp })
    expect(stream).toContain('--verbose')
    expect(stream).toContain('--dangerously-skip-permissions')
    expect(stream).not.toContain('--model')
    expect(JSON.parse(stream[stream.indexOf('--mcp-config') + 1]).mcpServers['file-tools'].env).toEqual({ A: '1' })
  })

  it('stream reader: partial lines, junk lines, tool steps, last result wins, final line without newline', () => {
    const steps: unknown[] = []
    const reader = createClaudeStreamReader((e) => steps.push(e))
    const text = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__s__t', input: { a: 1 } }, { type: 'text' }] } })}\nnot json\n${JSON.stringify({ type: 'result', result: 'one' })}\n${JSON.stringify({ type: 'result', result: 'two' })}`
    for (let i = 0; i < text.length; i += 5) reader.push(text.slice(i, i + 5))
    expect(reader.peekResultLine()).toContain('one')
    expect(reader.finish()).toContain('two')
    expect(steps).toEqual([{ tool: 't', input: { a: 1 } }])
  })

  describe('tool gate answers (fail open)', () => {
    it('allows an unparseable request, an absent handler and a missing tool name', async () => {
      const onToolProposal = vi.fn()
      expect(await answerClaudeToolGate('nope', { onToolProposal })).toBe('{"decision":"allow"}')
      expect(await answerClaudeToolGate('{"tool":"a"}', {})).toBe('{"decision":"allow"}')
      expect(await answerClaudeToolGate('{"input":{}}', { onToolProposal })).toBe('{"decision":"allow"}')
      expect(onToolProposal).not.toHaveBeenCalled()
    })
    it('passes a denial through and fails open when the handler throws', async () => {
      expect(await answerClaudeToolGate('{"tool":"a","input":{"x":1}}', { onToolProposal: async (t, i) => ({ decision: 'deny', reason: `${t}${JSON.stringify(i)}` }) })).toBe('{"decision":"deny","reason":"a{\\"x\\":1}"}')
      const log = vi.fn()
      expect(await answerClaudeToolGate('{"tool":"a"}', { onToolProposal: async () => { throw new Error('x') } }, log)).toBe('{"decision":"allow"}')
      expect(log).toHaveBeenCalledOnce()
    })
    it('result reports are acknowledged even when the listener throws; execute reports its own errors', async () => {
      const log = vi.fn()
      const seen: unknown[] = []
      const handlers = { onToolResult: async (...a: unknown[]) => { seen.push(a); throw new Error('l') }, onToolExecute: async (t: string) => { if (t === 'bad') throw new Error('down'); return t === 'no' ? undefined : 'text' } }
      expect(await answerClaudeToolGate('{"kind":"result","tool":"t","text":"b","ok":false,"notFound":true}', handlers, log)).toBe('{"decision":"allow"}')
      expect(seen).toEqual([['t', {}, 'b', false, true]])
      expect(await answerClaudeToolGate('{"kind":"execute","tool":"ok"}', handlers)).toBe('{"handled":true,"text":"text"}')
      expect(await answerClaudeToolGate('{"kind":"execute","tool":"no"}', handlers)).toBe('{"handled":false}')
      expect(await answerClaudeToolGate('{"kind":"execute","tool":"bad"}', handlers)).toBe('{"handled":true,"error":"down"}')
    })
  })
})

describe('project settings', () => {
  it('are never loaded: a hook in the working folder would run as this user', () => {
    for (const args of [buildClaudePlainArgs({ systemPrompt: 's', prompt: 'p' }), buildClaudeStreamArgs({ systemPrompt: 's', prompt: 'p', mcpConfig: '{}' })]) {
      expect(args[args.indexOf('--setting-sources') + 1]).toBe('user')
      expect(args.indexOf('--setting-sources')).toBeGreaterThanOrEqual(0)
      expect(args.indexOf('--setting-sources')).toBeLessThan(args.indexOf('--'))
    }
  })
})

describe('a claude too old for --setting-sources', () => {
  it('is told to update, and only for that option', () => {
    expect(claudeFailureMessage('', "error: unknown option '--setting-sources'\n", 1)).toBe(CLAUDE_TOO_OLD)
    expect(claudeFailureMessage('', "error: unknown option '--other'", 1)).toBe("error: unknown option '--other'")
  })

  it('reaches the person through a desktop host that rejects with a bare string, with and without tools', async () => {
    const host: ClaudeHost = {
      runPlain: () => Promise.reject(CLAUDE_TOO_OLD),
      runWithTools: () => Promise.reject(CLAUDE_TOO_OLD),
      cancel: () => {},
      newRequestId: () => 'r',
    }
    const client = new ClaudeHostClient({ host, fileTools: true })
    const classify = createErrorClassifier({ directApiBackends: [], missingCommand: 'm', proxyRejected: 'r', proxyUnavailable: 'u', proxyError: 'e', proxyUnreachable: 'x' })
    const tool = { name: 't', description: 'd', inputSchema: {} } as never
    for (const call of [client.callChatSync([{ role: 'user', content: 'hi' }]), client.callChatStructured([{ role: 'user', content: 'hi' }], [tool])]) {
      const error = await call.catch((e: unknown) => e)
      expect(classify(error, 'claude-cli')).toEqual({ message: CLAUDE_TOO_OLD, retryable: false })
    }
  })
})
