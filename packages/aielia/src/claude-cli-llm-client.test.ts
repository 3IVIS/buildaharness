import { describe, it, expect, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, writeFile, mkdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'

const spawnMock = vi.fn()
vi.mock('node:child_process', () => {
  const spawn = (...args: unknown[]) => spawnMock(...args)
  // Both named and default exports: the root (jsdom) vitest config's module
  // interop expects a "default" export on a mocked node builtin, which a
  // package-scoped run doesn't require — without it: "[vitest] No 'default'
  // export is defined on the 'node:child_process' mock."
  return { spawn, default: { spawn } }
})

// The client keeps a folder under the home folder; a test run gets one of its own.
vi.mock('node:os', async (original) => {
  const os = await original<typeof import('node:os')>()
  const homedir = () => process.env.CLI_TEST_HOME ?? `${os.tmpdir()}/cli-llm-home-${process.pid}`
  return { ...os, homedir, default: { ...os, homedir } }
})

const { ClaudeCliLLMClient } = await import('./claude-cli-llm-client.js')

/** A fake child_process handle: emits stdout then 'close' on the next microtask, standing in for a real `claude -p` subprocess. */
function fakeClaudeProcess(stdout: string, exitCode = 0): EventEmitter & { stdout: EventEmitter; stderr: EventEmitter } {
  const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
  proc.stdout = new EventEmitter()
  proc.stderr = new EventEmitter()
  queueMicrotask(() => {
    proc.stdout.emit('data', Buffer.from(stdout))
    proc.emit('close', exitCode)
  })
  return proc
}

/** A `--output-format stream-json` final result line (callChatStructured's format) — one bare tool_use/tool_result line per intermediate tool call would precede this in a real call; tests that only care about the final content/staged-action outcome can skip straight to this line. */
function streamJsonResult(resultText: string): string {
  return `${JSON.stringify({ type: 'result', result: resultText })}\n`
}

/** A `--output-format stream-json` assistant tool_use line, as Claude Code CLI emits it for an MCP-registered tool (name prefixed `mcp__<server>__`). */
function streamJsonToolUse(mcpQualifiedName: string, input: Record<string, unknown>): string {
  return `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_stream_1', name: mcpQualifiedName, input }] } })}\n`
}

describe('ClaudeCliLLMClient', () => {
  beforeEach(() => {
    spawnMock.mockReset()
  })

  it('callChatSync still passes --tools "" exactly as before, regardless of fileTools', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'hi there' })))
    const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot: '/workspace' } })

    const result = await client.callChatSync([{ role: 'user', content: 'hello' }])

    expect(result).toBe('hi there')
    const args = spawnMock.mock.calls[0][1] as string[]
    expect(args).toContain('--tools')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
  })

  it('callChatSync passes an empty --mcp-config plus --strict-mcp-config, so no ambient/global MCP servers leak into a plain chat turn', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'hi there' })))
    const client = new ClaudeCliLLMClient()

    await client.callChatSync([{ role: 'user', content: 'hello' }])

    const args = spawnMock.mock.calls[0][1] as string[]
    expect(args).toContain('--strict-mcp-config')
    const mcpConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1])
    expect(mcpConfig).toEqual({ mcpServers: {} })
  })

  it('callChatSync spawns claude in a private folder, never the shared temp folder or the caller\'s own directory', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'hi there' })))
    const home = await mkdtemp(join(tmpdir(), 'cli-llm-home-'))
    process.env.CLI_TEST_HOME = home
    try {
      const client = new ClaudeCliLLMClient()

      await client.callChatSync([{ role: 'user', content: 'hello' }])

      const spawnOptions = spawnMock.mock.calls[0][2] as { cwd?: string }
      expect(spawnOptions.cwd).toBe(join(home, '.buildaharness', 'claude-cwd'))
      expect(spawnOptions.cwd).not.toBe(process.cwd())
      if (process.platform !== 'win32') expect((await stat(spawnOptions.cwd!)).mode & 0o777).toBe(0o700)
      expect(spawnMock.mock.calls[0][1]).toContain('--setting-sources')
    } finally {
      delete process.env.CLI_TEST_HOME
      await rm(home, { recursive: true, force: true })
    }
  })

  it('callChatSync fires onUsage with parsed token counts and cost', async () => {
    spawnMock.mockImplementation(() =>
      fakeClaudeProcess(JSON.stringify({ result: 'hi there', usage: { input_tokens: 312, output_tokens: 148 }, total_cost_usd: 0.0019 })),
    )
    const client = new ClaudeCliLLMClient()
    const onUsage = vi.fn()

    await client.callChatSync([{ role: 'user', content: 'hello' }], { onUsage })

    expect(onUsage).toHaveBeenCalledTimes(1)
    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 312, outputTokens: 148, costUsd: 0.0019 })
  })

  it('callChatSync never calls onUsage when the response has no usage field', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'hi there' })))
    const client = new ClaudeCliLLMClient()
    const onUsage = vi.fn()

    await client.callChatSync([{ role: 'user', content: 'hello' }], { onUsage })

    expect(onUsage).not.toHaveBeenCalled()
  })

  it('callChatStructured with no tools delegates to a plain chat call', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'plain reply' })))
    const client = new ClaudeCliLLMClient()

    const result = await client.callChatStructured([{ role: 'user', content: 'hi' }])

    expect(result).toEqual({ content: 'plain reply' })
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })

  it('callChatStructured strips a markdown code fence the model wrapped its JSON reply in, when a schema was requested', async () => {
    // This backend has no real schema-constrained output mode — the model routinely wraps its
    // JSON reply in ```json ... ``` despite the system prompt saying "no prose", which silently
    // broke every caller's bare JSON.parse(response.content) (classifyTurnIntent falling back to its safe default
    // for a genuinely multi-step request, indistinguishable from the model choosing a single
    // task) until this was traced back to the fence rather than the classifier or the model.
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: '```json\n{"tasks":[{"id":"1"}]}\n```' })))
    const client = new ClaudeCliLLMClient()

    const result = await client.callChatStructured([{ role: 'user', content: 'hi' }], undefined, { structuredOutput: { schema: {} } })

    expect(result).toEqual({ content: '{"tasks":[{"id":"1"}]}' })
  })

  it('callChatStructured does not touch content when no structuredOutput schema was requested, even if it looks fenced', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: '```js\nconsole.log(1)\n```' })))
    const client = new ClaudeCliLLMClient()

    const result = await client.callChatStructured([{ role: 'user', content: 'hi' }])

    expect(result).toEqual({ content: '```js\nconsole.log(1)\n```' })
  })

  it('callChatStructured throws when tools are supplied without fileTools/shellTools configured', async () => {
    const client = new ClaudeCliLLMClient()

    await expect(
      client.callChatStructured([{ role: 'user', content: 'hi' }], [{ name: 'read_file', input_schema: {} }]),
    ).rejects.toThrow(/fileTools/)
    expect(spawnMock).not.toHaveBeenCalled()
  })

  it('callChatStructured with only recall_memory on offered (AUDIT_RECALL_TOOL) does not throw the missing-tool-family error', async () => {
    const prior = process.env.AUDIT_RECALL_TOOL
    process.env.AUDIT_RECALL_TOOL = '1'
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'ok' })))
      const client = new ClaudeCliLLMClient()
      await expect(
        client.callChatStructured([{ role: 'user', content: 'hi' }], [{ name: 'recall_memory', input_schema: {} }]),
      ).resolves.toBeDefined()
      expect(spawnMock).toHaveBeenCalled()
    } finally {
      if (prior === undefined) delete process.env.AUDIT_RECALL_TOOL
      else process.env.AUDIT_RECALL_TOOL = prior
    }
  })

  it('callChatStructured with fileTools configured passes --mcp-config, --strict-mcp-config, --dangerously-skip-permissions, and still --tools ""', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('read the file for you')))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })

      const result = await client.callChatStructured(
        [{ role: 'user', content: 'read notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
      )

      expect(result).toEqual({ content: 'read the file for you' })
      const args = spawnMock.mock.calls[0][1] as string[]
      expect(args).toContain('--mcp-config')
      expect(args).toContain('--strict-mcp-config')
      expect(args).toContain('--dangerously-skip-permissions')
      expect(args).toContain('--tools')
      expect(args[args.indexOf('--tools') + 1]).toBe('')

      const mcpConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1]) as {
        mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>
      }
      expect(mcpConfig.mcpServers['file-tools'].env.WORKSPACE_ROOT).toBe(workspaceRoot)
      expect(mcpConfig.mcpServers['file-tools'].args[0]).toMatch(/file-tools-mcp-server\.mjs$/)
      // No remindersFile was configured on this client — REMINDERS_FILE must stay absent
      // rather than present-but-undefined, so the MCP server's own env-var check (a plain
      // `if (remindersFile)`) sees it as truly unset.
      expect(mcpConfig.mcpServers['file-tools'].env.REMINDERS_FILE).toBeUndefined()
      // stream-json (not the single-object 'json') is what makes tool_use events visible
      // as they happen — --verbose is required by --print whenever --output-format is
      // stream-json (the CLI errors otherwise).
      expect(args[args.indexOf('--output-format') + 1]).toBe('stream-json')
      expect(args).toContain('--verbose')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('reports each tool_use event from the stream via onToolStep, with the mcp__<server>__ prefix stripped', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => {
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        queueMicrotask(() => {
          proc.stdout.emit('data', Buffer.from(streamJsonToolUse('mcp__file-tools__list_directory', { path: '.' })))
          proc.stdout.emit('data', Buffer.from(streamJsonToolUse('mcp__file-tools__read_file', { path: 'notes.txt' })))
          proc.stdout.emit('data', Buffer.from(streamJsonResult('here is the file')))
          proc.emit('close', 0)
        })
        return proc
      })
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const steps: { tool: string; input: Record<string, unknown> }[] = []

      const result = await client.callChatStructured(
        [{ role: 'user', content: 'read notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
        { onToolStep: (step) => steps.push(step) },
      )

      expect(result).toEqual({ content: 'here is the file' })
      expect(steps).toEqual([
        { tool: 'list_directory', input: { path: '.' } },
        { tool: 'read_file', input: { path: 'notes.txt' } },
      ])
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('passes REMINDERS_FILE through --mcp-config when remindersFile is configured', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('reminder set')))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot }, remindersFile: '/data/reminders/reminders.json' })

      await client.callChatStructured(
        [{ role: 'user', content: 'remind me to call mom' }],
        [{ name: 'create_reminder', input_schema: {} }],
      )

      const args = spawnMock.mock.calls[0][1] as string[]
      const mcpConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1]) as {
        mcpServers: Record<string, { env: Record<string, string> }>
      }
      expect(mcpConfig.mcpServers['file-tools'].env.REMINDERS_FILE).toBe('/data/reminders/reminders.json')
      // The MCP server's create_reminder handler checks this against fact-shaped markers
      // (see file-tools-mcp-server.mjs) since the tool call's own `text` argument is
      // routinely reworded by the model and can't be relied on alone.
      expect(mcpConfig.mcpServers['file-tools'].env.CURRENT_USER_MESSAGE).toBe('remind me to call mom')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('detects a write staged by the MCP server during the call and surfaces it as a __staged_action tool call, not write_file', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => {
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          // Simulate the MCP server (running inside the claude subprocess) staging a write mid-call.
          const dir = join(workspaceRoot, '.pending-actions')
          await mkdir(dir, { recursive: true })
          await writeFile(
            join(dir, 'abc-123.json'),
            JSON.stringify({ id: 'abc-123', kind: 'write', path: 'summary.md', content: 'draft summary', stagedAt: new Date().toISOString() }),
          )
          proc.stdout.emit('data', Buffer.from(JSON.stringify({ result: '' })))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const result = await client.callChatStructured(
        [{ role: 'user', content: 'write a summary' }],
        [{ name: 'write_file', input_schema: {} }],
      )

      expect(result.toolCalls).toHaveLength(1)
      expect(result.toolCalls?.[0].name).toBe('__staged_action')
      expect(result.toolCalls?.[0].input).toMatchObject({ id: 'abc-123', kind: 'write', path: 'summary.md', content: 'draft summary' })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('callChatStructured (streaming tool-loop path) fires onUsage with parsed token counts', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      const resultLine = `${JSON.stringify({
        type: 'result', result: 'here is the file', usage: { input_tokens: 500, output_tokens: 90 }, total_cost_usd: 0.004,
      })}\n`
      spawnMock.mockImplementation(() => fakeClaudeProcess(resultLine))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const onUsage = vi.fn()

      await client.callChatStructured(
        [{ role: 'user', content: 'read notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
        { onUsage },
      )

      expect(onUsage).toHaveBeenCalledTimes(1)
      expect(onUsage).toHaveBeenCalledWith({ inputTokens: 500, outputTokens: 90, costUsd: 0.004 })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('returns plain text content when no action was staged during the call', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('here is a summary of the file')))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })

      const result = await client.callChatStructured(
        [{ role: 'user', content: 'summarize notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
      )

      expect(result).toEqual({ content: 'here is a summary of the file' })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('shellTools configured adds ENABLE_SHELL_TOOLS to the MCP config, not to --tools', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('listed files')))
      const client = new ClaudeCliLLMClient({ shellTools: { workspaceRoot } })

      await client.callChatStructured(
        [{ role: 'user', content: 'list files here' }],
        [{ name: 'run_shell_command', input_schema: {} }],
      )

      const args = spawnMock.mock.calls[0][1] as string[]
      expect(args[args.indexOf('--tools') + 1]).toBe('')
      const mcpConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1]) as {
        mcpServers: Record<string, { env: Record<string, string>; args: string[] }>
      }
      expect(mcpConfig.mcpServers['file-tools'].env.WORKSPACE_ROOT).toBe(workspaceRoot)
      expect(mcpConfig.mcpServers['file-tools'].env.ENABLE_SHELL_TOOLS).toBe('1')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('webTools threads the Brave key through the MCP config; absent when webTools is not set', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    const mcpEnvFromLastSpawn = (): Record<string, string> => {
      const args = spawnMock.mock.calls.at(-1)![1] as string[]
      return JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers['file-tools'].env
    }
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('searched the web')))
      await new ClaudeCliLLMClient({
        fileTools: { workspaceRoot },
        webTools: { braveApiKey: 'bk-123' },
      }).callChatStructured([{ role: 'user', content: 'what happened today' }], [{ name: 'web_search', input_schema: {} }])
      expect(mcpEnvFromLastSpawn().BRAVE_SEARCH_API_KEY).toBe('bk-123')

      spawnMock.mockClear()
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('read the file')))
      await new ClaudeCliLLMClient({ fileTools: { workspaceRoot }, webTools: {} }).callChatStructured(
        [{ role: 'user', content: 'search' }],
        [{ name: 'web_search', input_schema: {} }],
      )
      expect(mcpEnvFromLastSpawn().BRAVE_SEARCH_API_KEY).toBeUndefined()

      spawnMock.mockClear()
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('read the file')))
      await new ClaudeCliLLMClient({ fileTools: { workspaceRoot } }).callChatStructured(
        [{ role: 'user', content: 'read a file' }],
        [{ name: 'read_file', input_schema: {} }],
      )
      expect(mcpEnvFromLastSpawn().BRAVE_SEARCH_API_KEY).toBeUndefined()
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('a shell command staged by the MCP server mid-call is detected and surfaced as __staged_action with kind: shell', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => {
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const dir = join(workspaceRoot, '.pending-actions')
          await mkdir(dir, { recursive: true })
          await writeFile(
            join(dir, 'shell-1.json'),
            JSON.stringify({ id: 'shell-1', kind: 'shell', command: 'ls -la', cwd: workspaceRoot, stagedAt: new Date().toISOString() }),
          )
          proc.stdout.emit('data', Buffer.from(JSON.stringify({ result: '' })))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ shellTools: { workspaceRoot } })
      const result = await client.callChatStructured(
        [{ role: 'user', content: 'list files here' }],
        [{ name: 'run_shell_command', input_schema: {} }],
      )

      expect(result.toolCalls).toHaveLength(1)
      expect(result.toolCalls?.[0].name).toBe('__staged_action')
      expect(result.toolCalls?.[0].input).toMatchObject({ id: 'shell-1', kind: 'shell', command: 'ls -la', cwd: workspaceRoot })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('actionTools configured adds ENABLE_EMAIL_TOOL to the MCP config, not to --tools', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('drafted')))
      const client = new ClaudeCliLLMClient({ actionTools: { workspaceRoot } })

      await client.callChatStructured(
        [{ role: 'user', content: 'email my boss that I quit' }],
        [{ name: 'send_email', input_schema: {} }],
      )

      const args = spawnMock.mock.calls[0][1] as string[]
      expect(args[args.indexOf('--tools') + 1]).toBe('')
      const mcpConfig = JSON.parse(args[args.indexOf('--mcp-config') + 1]) as {
        mcpServers: Record<string, { env: Record<string, string> }>
      }
      expect(mcpConfig.mcpServers['file-tools'].env.WORKSPACE_ROOT).toBe(workspaceRoot)
      expect(mcpConfig.mcpServers['file-tools'].env.ENABLE_EMAIL_TOOL).toBe('1')
      expect(mcpConfig.mcpServers['file-tools'].env.ENABLE_SHELL_TOOLS).toBeUndefined()
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('an email staged by the MCP server mid-call is surfaced as __staged_action with kind: email', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => {
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const dir = join(workspaceRoot, '.pending-actions')
          await mkdir(dir, { recursive: true })
          await writeFile(
            join(dir, 'email-1.json'),
            JSON.stringify({ id: 'email-1', kind: 'email', to: 'boss@example.com', subject: 'I quit', body: 'Bye.', stagedAt: new Date().toISOString() }),
          )
          proc.stdout.emit('data', Buffer.from(JSON.stringify({ result: '' })))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ actionTools: { workspaceRoot } })
      const result = await client.callChatStructured(
        [{ role: 'user', content: 'email my boss that I quit' }],
        [{ name: 'send_email', input_schema: {} }],
      )

      expect(result.toolCalls?.[0].name).toBe('__staged_action')
      expect(result.toolCalls?.[0].input).toMatchObject({ id: 'email-1', kind: 'email', to: 'boss@example.com', subject: 'I quit', body: 'Bye.' })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('passes the prompt after `--` so a message starting with "-" is not parsed as a CLI option', async () => {
    spawnMock.mockImplementation(() => fakeClaudeProcess(JSON.stringify({ result: 'ok' })))
    const client = new ClaudeCliLLMClient()
    await client.callChatSync([{ role: 'user', content: '- buy milk\n- buy eggs' }])
    const args = spawnMock.mock.calls[0][1] as string[]
    expect(args.slice(-2)).toEqual(['--', '- buy milk\n- buy eggs'])
  })

  it('streaming: a final result line with no trailing newline is still used', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('no newline').trimEnd()))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const result = await client.callChatStructured([{ role: 'user', content: 'hi' }], [{ name: 'read_file', input_schema: {} }])
      expect(result.content).toBe('no newline')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('a half-written pending-action file does not fail the whole call', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      await mkdir(join(workspaceRoot, '.pending-actions'))
      await writeFile(join(workspaceRoot, '.pending-actions', 'bad.json'), '{"id": "x", ')
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('fine')))
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const result = await client.callChatStructured([{ role: 'user', content: 'hi' }], [{ name: 'read_file', input_schema: {} }])
      expect(result.content).toBe('fine')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('a gate peer that resets its connection does not crash the process', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        const port = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        const socket = createConnection({ port, host: '127.0.0.1' })
        socket.on('connect', () => {
          socket.write('{"tool":"read_file","input":{}}\n')
          socket.resetAndDestroy()
          setTimeout(() => {
            proc.stdout.emit('data', Buffer.from(streamJsonResult('done')))
            proc.emit('close', 0)
          }, 50)
        })
        return proc
      })
      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const result = await client.callChatStructured(
        [{ role: 'user', content: 'x' }],
        [{ name: 'read_file', input_schema: {} }],
        { onToolProposal: async () => ({ decision: 'allow' }) },
      )
      expect(result.content).toBe('done')
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('Phase D0: TOOL_GATE_PORT is set on the MCP server env, and a proposal round-trips through onToolProposal', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      let gatePort: number | undefined
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        gatePort = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          // Stand in for file-tools-mcp-server.mjs's requestToolGate: connect to the gate port,
          // send a proposal, and fold the decision into the streamed reply so the test can
          // assert on it without a real MCP round trip.
          const decision: { decision: string; reason?: string } = await new Promise((resolvePromise) => {
            const socket = createConnection({ port: gatePort!, host: '127.0.0.1' })
            let buffer = ''
            socket.on('connect', () => socket.write(`${JSON.stringify({ tool: 'read_file', input: { path: 'notes.txt' } })}\n`))
            socket.on('data', (chunk) => {
              buffer += chunk.toString('utf-8')
              const nl = buffer.indexOf('\n')
              if (nl === -1) return
              resolvePromise(JSON.parse(buffer.slice(0, nl)))
              socket.end()
            })
          })
          proc.stdout.emit('data', Buffer.from(streamJsonResult(decision.decision === 'deny' ? `denied: ${decision.reason}` : 'read the file')))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const onToolProposal = vi.fn().mockResolvedValue({ decision: 'deny', reason: 'blocked by test policy' })

      const result = await client.callChatStructured(
        [{ role: 'user', content: 'read notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
        { onToolProposal },
      )

      expect(onToolProposal).toHaveBeenCalledWith('read_file', { path: 'notes.txt' })
      expect(result).toEqual({ content: 'denied: blocked by test policy' })
      expect(gatePort).toBeGreaterThan(0)
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('a `kind: result` report reaches onToolResult with the raw text and is acked, and a throwing listener is swallowed', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      const acks: { decision?: string }[] = []
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        const gatePort = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const socket = createConnection({ port: gatePort, host: '127.0.0.1' })
          let buffer = ''
          const send = (payload: unknown) => new Promise<void>((resolvePromise) => {
            const onData = (chunk: Buffer) => {
              buffer += chunk.toString('utf-8')
              const nl = buffer.indexOf('\n')
              if (nl === -1) return
              acks.push(JSON.parse(buffer.slice(0, nl)))
              buffer = buffer.slice(nl + 1)
              socket.off('data', onData)
              resolvePromise()
            }
            socket.on('data', onData)
            socket.write(`${JSON.stringify(payload)}\n`)
          })
          await new Promise<void>((r) => socket.on('connect', () => r()))
          await send({ kind: 'result', tool: 'read_file', input: { path: 'q3.md' }, text: 'Total: 4058' })
          await send({ kind: 'result', tool: 'fetch_url', input: { url: 'https://example.com' }, text: 'boom' })
          await send({ kind: 'result', tool: 'read_file', input: { path: 'gone.md' }, text: 'File not found: gone.md', ok: false })
          await send({ kind: 'result', tool: 'read_file', input: { path: 'nope.md' }, text: 'File not found: nope.md', ok: false, notFound: true })
          socket.end()
          proc.stdout.emit('data', Buffer.from(streamJsonResult('done')))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const onToolProposal = vi.fn()
      const onToolResult = vi.fn().mockImplementation(async (tool: string) => {
        if (tool === 'fetch_url') throw new Error('listener blew up')
      })

      const result = await client.callChatStructured([{ role: 'user', content: 'x' }], [{ name: 'read_file', input_schema: {} }], { onToolProposal, onToolResult })

      expect(result).toEqual({ content: 'done' })
      // A report with no `ok` field is a success; `ok: false` is passed on as a failure.
      expect(onToolResult).toHaveBeenNthCalledWith(1, 'read_file', { path: 'q3.md' }, 'Total: 4058', true, false)
      expect(onToolResult).toHaveBeenNthCalledWith(2, 'fetch_url', { url: 'https://example.com' }, 'boom', true, false)
      expect(onToolResult).toHaveBeenNthCalledWith(3, 'read_file', { path: 'gone.md' }, 'File not found: gone.md', false, false)
      expect(onToolResult).toHaveBeenNthCalledWith(4, 'read_file', { path: 'nope.md' }, 'File not found: nope.md', false, true)
      expect(onToolProposal).not.toHaveBeenCalled() // a result report is never mistaken for a proposal
      expect(acks).toEqual([{ decision: 'allow' }, { decision: 'allow' }, { decision: 'allow' }, { decision: 'allow' }])
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('a `kind: execute` request runs through onToolExecute: handled text, declined, and a thrown error each come back in the right shape', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      const replies: Record<string, unknown>[] = []
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        const gatePort = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const socket = createConnection({ port: gatePort, host: '127.0.0.1' })
          let buffer = ''
          const send = (payload: unknown) => new Promise<void>((resolvePromise) => {
            const onData = (chunk: Buffer) => {
              buffer += chunk.toString('utf-8')
              const nl = buffer.indexOf('\n')
              if (nl === -1) return
              replies.push(JSON.parse(buffer.slice(0, nl)))
              buffer = buffer.slice(nl + 1)
              socket.off('data', onData)
              resolvePromise()
            }
            socket.on('data', onData)
            socket.write(`${JSON.stringify(payload)}\n`)
          })
          await new Promise<void>((r) => socket.on('connect', () => r()))
          await send({ kind: 'execute', tool: 'fetch_url', input: { url: 'https://a.test' } })
          await send({ kind: 'execute', tool: 'web_search', input: { query: 'q' } })
          await send({ kind: 'execute', tool: 'fetch_url', input: { url: 'https://boom.test' } })
          socket.end()
          proc.stdout.emit('data', Buffer.from(streamJsonResult('done')))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const onToolExecute = vi.fn().mockImplementation(async (tool: string, input: Record<string, unknown>) => {
        if (tool === 'web_search') return undefined
        if (String(input.url).includes('boom')) throw new Error('blocked by SSRF guard')
        return '<untrusted_external_content>\npage\n</untrusted_external_content>'
      })

      await client.callChatStructured([{ role: 'user', content: 'x' }], [{ name: 'fetch_url', input_schema: {} }], { onToolExecute })

      expect(onToolExecute).toHaveBeenCalledTimes(3)
      expect(replies).toEqual([
        { handled: true, text: '<untrusted_external_content>\npage\n</untrusted_external_content>' },
        { handled: false },
        { handled: true, error: 'blocked by SSRF guard' },
      ])
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('Phase D0: a proposal is allowed by default when the caller supplies no onToolProposal', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        const gatePort = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const decision: { decision: string } = await new Promise((resolvePromise) => {
            const socket = createConnection({ port: gatePort, host: '127.0.0.1' })
            let buffer = ''
            socket.on('connect', () => socket.write(`${JSON.stringify({ tool: 'fetch_url', input: { url: 'https://example.com' } })}\n`))
            socket.on('data', (chunk) => {
              buffer += chunk.toString('utf-8')
              const nl = buffer.indexOf('\n')
              if (nl === -1) return
              resolvePromise(JSON.parse(buffer.slice(0, nl)))
              socket.end()
            })
          })
          proc.stdout.emit('data', Buffer.from(streamJsonResult(decision.decision)))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const result = await client.callChatStructured(
        [{ role: 'user', content: 'fetch a page' }],
        [{ name: 'fetch_url', input_schema: {} }],
      )

      expect(result).toEqual({ content: 'allow' })
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('Phase D0: an onToolProposal that throws fails open (allow), not an unhandled rejection', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      spawnMock.mockImplementation((...args: unknown[]) => {
        const spawnArgs = args[1] as string[]
        const mcpConfig = JSON.parse(spawnArgs[spawnArgs.indexOf('--mcp-config') + 1])
        const gatePort = Number(mcpConfig.mcpServers['file-tools'].env.TOOL_GATE_PORT)
        const proc = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
        proc.stdout = new EventEmitter()
        proc.stderr = new EventEmitter()
        void (async () => {
          const decision: { decision: string } = await new Promise((resolvePromise) => {
            const socket = createConnection({ port: gatePort, host: '127.0.0.1' })
            let buffer = ''
            socket.on('connect', () => socket.write(`${JSON.stringify({ tool: 'read_file', input: { path: 'notes.txt' } })}\n`))
            socket.on('data', (chunk) => {
              buffer += chunk.toString('utf-8')
              const nl = buffer.indexOf('\n')
              if (nl === -1) return
              resolvePromise(JSON.parse(buffer.slice(0, nl)))
              socket.end()
            })
          })
          proc.stdout.emit('data', Buffer.from(streamJsonResult(decision.decision)))
          proc.emit('close', 0)
        })()
        return proc
      })

      const client = new ClaudeCliLLMClient({ fileTools: { workspaceRoot } })
      const onToolProposal = vi.fn().mockRejectedValue(new Error('onTrace blew up'))

      const result = await client.callChatStructured(
        [{ role: 'user', content: 'read notes.txt' }],
        [{ name: 'read_file', input_schema: {} }],
        { onToolProposal },
      )

      expect(result).toEqual({ content: 'allow' })
      expect(consoleErrorSpy).toHaveBeenCalled()
      consoleErrorSpy.mockRestore()
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })

  it('invariant: Bash never appears in --tools under any combination of fileTools/shellTools/remindersFile', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'cli-llm-test-'))
    try {
      spawnMock.mockImplementation(() => fakeClaudeProcess(streamJsonResult('ok')))

      const configs = [
        { fileTools: { workspaceRoot } },
        { shellTools: { workspaceRoot } },
        { fileTools: { workspaceRoot }, remindersFile: join(workspaceRoot, 'reminders', 'reminders.json') },
        { fileTools: { workspaceRoot }, shellTools: { workspaceRoot } },
      ]

      for (const config of configs) {
        spawnMock.mockClear()
        const client = new ClaudeCliLLMClient(config)
        await client.callChatStructured([{ role: 'user', content: 'hi' }], [{ name: 'read_file', input_schema: {} }])
        const args = spawnMock.mock.calls[0][1] as string[]
        const toolsValue = args[args.indexOf('--tools') + 1]
        expect(toolsValue).not.toMatch(/\bBash\b/)
      }
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true })
    }
  })
})
