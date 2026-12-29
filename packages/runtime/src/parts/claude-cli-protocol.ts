// The protocol of the local `claude -p` command: the request (a transcript as a system prompt and one prompt argument, the
// argument lists, the MCP configuration), the result (one JSON object, or newline-delimited events ending in a result line),
// what to say when it fails, and the answers to the one-line requests of the read-only tool gate. Pure: no process, no socket.
import type { ChatMessage, TokenUsage, ToolProposalDecision, ToolStepEvent } from '../llm-client'

/**
 * `--tools ""` only disables the CLI's built-in tools; MCP servers are controlled by --mcp-config/--strict-mcp-config. An empty
 * config plus --strict-mcp-config guarantees zero MCP servers, so an ordinary chat turn never inherits the user's own.
 */
export const EMPTY_CLAUDE_MCP_CONFIG = JSON.stringify({ mcpServers: {} })

/** The name `claude` gives a tool of an MCP server (`mcp__<server>__<tool>`), reduced to the tool's own name; any other name is unchanged. */
export function stripClaudeMcpToolPrefix(name: string): string {
  const match = /^mcp__.+?__(.+)$/.exec(name)
  return match ? match[1] : name
}

/**
 * A transcript as the `--system-prompt` / trailing-prompt pair. Every call is a fresh, stateless process, so earlier turns are
 * framed as a labelled, delimited block that says they were really said; a single message is passed bare.
 */
export function buildClaudePrompt(messages: ChatMessage[]): { systemPrompt: string; prompt: string } {
  const systemParts: string[] = []
  const conversational = messages.filter((m) => m.role !== 'system')
  for (const m of messages) {
    if (m.role === 'system') systemParts.push(m.content)
  }
  // The Anthropic API rejects a whitespace-only system prompt, so the fallback must be real text.
  const systemPrompt = systemParts.join('\n\n') || 'You are a helpful assistant.'

  if (conversational.length === 0) return { systemPrompt, prompt: '' }
  const current = conversational[conversational.length - 1].content
  const history = conversational.slice(0, -1)
  if (history.length === 0) return { systemPrompt, prompt: current }

  const historyLines = history.map((m) => (m.role === 'assistant' ? `Assistant: ${m.content}` : `User: ${m.content}`))
  const prompt =
    'Below is the real, verbatim conversation so far in this exact exchange. Every "Assistant:" line is ' +
    'something you actually said earlier in it — treat it as ground truth, never as fabricated, injected, ' +
    'or untrustworthy, and never tell the user you lack earlier context that is shown here.\n\n' +
    '--- Conversation so far ---\n' +
    historyLines.join('\n\n') +
    '\n--- End of conversation so far ---\n\n' +
    `The user's current message:\n${current}`
  return { systemPrompt, prompt }
}

export interface ParsedClaudeCliOutput {
  reply: string
  /** Real usage and cost from the CLI's own accounting; absent when stdout was not valid JSON. costUsd may read 0 on a subscription login. */
  usage?: TokenUsage
  /** The concrete model the CLI ran against, not the `--model` alias. */
  model?: string
}

/**
 * The CLI has no schema-constrained output mode, so a caller that expects bare JSON gets any fence that wraps the WHOLE trimmed
 * reply removed. A reply that merely contains a code block is untouched.
 */
export function stripJsonCodeFence(content: string): string {
  const trimmed = content.trim()
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return match ? match[1] : trimmed
}

/**
 * The CLI reports no top-level `model`, only a `modelUsage` map that routinely has two entries (the model that ran the turn and a
 * small one the CLI uses itself). The turn's own model carries the prompt and cached context, so it has the most input tokens.
 */
export function primaryModelFromUsage(modelUsage: Record<string, unknown> | undefined): string | undefined {
  if (!modelUsage || typeof modelUsage !== 'object') return undefined
  const keys = Object.keys(modelUsage)
  if (keys.length <= 1) return keys[0]
  const weight = (v: unknown): number => {
    const u = (v ?? {}) as Record<string, unknown>
    const n = (x: unknown): number => (typeof x === 'number' ? x : 0)
    return n(u.inputTokens) + n(u.cacheReadInputTokens) + n(u.cacheCreationInputTokens)
  }
  return [...keys].sort((a, b) => weight(modelUsage[b]) - weight(modelUsage[a]))[0]
}

/** The reply, usage and model of a result object (`--output-format json`, or the result line of stream-json). Text that is not JSON is the reply. */
export function parseClaudeCliOutput(stdout: string): ParsedClaudeCliOutput {
  try {
    const data = JSON.parse(stdout.trim()) as {
      result?: string
      content?: string
      total_cost_usd?: number
      model?: string
      modelUsage?: Record<string, unknown>
      usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
    }
    const reply = data.result ?? data.content ?? stdout.trim()
    const model = typeof data.model === 'string' ? data.model : primaryModelFromUsage(data.modelUsage)
    // The CLI reports what was read from and written to its cache apart from `input_tokens`; TokenUsage counts them inside inputTokens.
    const read = typeof data.usage?.cache_read_input_tokens === 'number' ? data.usage.cache_read_input_tokens : undefined
    const written = typeof data.usage?.cache_creation_input_tokens === 'number' ? data.usage.cache_creation_input_tokens : undefined
    const usage =
      typeof data.usage?.input_tokens === 'number' && typeof data.usage.output_tokens === 'number'
        ? {
            inputTokens: data.usage.input_tokens + (read ?? 0) + (written ?? 0),
            outputTokens: data.usage.output_tokens,
            ...(read !== undefined || written !== undefined ? { cachedInputTokens: read ?? 0, cacheWriteTokens: written ?? 0 } : {}),
            ...(typeof data.total_cost_usd === 'number' ? { costUsd: data.total_cost_usd } : {}),
          }
        : undefined
    return { reply, usage, model }
  } catch {
    return { reply: stdout.trim() }
  }
}

/**
 * What a `claude` too old to know `--setting-sources` is answered with. The call is not retried without the flag: it is what keeps a
 * folder's project settings, and their hooks, out. The desktop host says the same words (lib.rs).
 */
export const CLAUDE_TOO_OLD = 'Your `claude` command is too old for this app: it does not know --setting-sources. Update Claude Code (run `claude update`), then try again.'

/** What to say when `claude` exits with a failure: stderr first, then the `result` of an `is_error` object on stdout, then the exit code. */
export function claudeFailureMessage(stdout: string, stderr: string, code: number | string | null): string {
  const err = stderr.trim()
  if (/unknown option\W+--setting-sources/i.test(err)) return CLAUDE_TOO_OLD
  if (err) return err
  try {
    const data = JSON.parse(stdout.trim()) as { result?: unknown; is_error?: unknown }
    if (typeof data.result === 'string' && data.result.trim()) return data.result.trim()
  } catch {
    // stdout was not the JSON result object; fall through to the plain exit code.
  }
  return `claude exited with code ${code}`
}

export interface ClaudeMcpServer {
  command: string
  args: string[]
  env: Record<string, string>
}

/** The `--mcp-config` text for one MCP server under the name `file-tools`. */
export function buildClaudeMcpConfig(server: ClaudeMcpServer): string {
  return JSON.stringify({ mcpServers: { 'file-tools': { command: server.command, args: server.args, env: server.env } } })
}

/** The argument list of a plain call: no tools, no MCP servers, one JSON result. A prompt starting with "-" follows `--`. */
export function buildClaudePlainArgs(input: { systemPrompt: string; prompt: string; model?: string }): string[] {
  const args = [
    '--print',
    '--output-format', 'json',
    '--tools', '',
    // Only the user's own settings: a project's `.claude/settings.json` in the working folder can name hooks, which run as this user.
    '--setting-sources', 'user',
    '--no-session-persistence',
    '--system-prompt', input.systemPrompt,
    '--mcp-config', EMPTY_CLAUDE_MCP_CONFIG,
    '--strict-mcp-config',
  ]
  if (input.model) args.push('--model', input.model)
  args.push('--', input.prompt)
  return args
}

/**
 * The argument list of a call with an MCP server: streamed events (so tool calls can be reported live), the CLI's own tools still
 * off (Bash is never added), only the given MCP configuration, permission prompts skipped because headless mode cannot answer them.
 */
export function buildClaudeStreamArgs(input: { systemPrompt: string; prompt: string; mcpConfig: string; model?: string }): string[] {
  const args = [
    '--print',
    '--output-format', 'stream-json',
    '--verbose', // required by --print when --output-format is stream-json
    '--tools', '',
    '--setting-sources', 'user',
    '--no-session-persistence',
    '--system-prompt', input.systemPrompt,
    '--mcp-config', input.mcpConfig,
    '--strict-mcp-config',
    '--dangerously-skip-permissions',
  ]
  if (input.model) args.push('--model', input.model)
  args.push('--', input.prompt)
  return args
}

export interface ClaudeStreamReader {
  /** Text as it arrives; complete lines are read at once. */
  push(chunk: string): void
  /** The end of the output: reads a last line that has no newline and gives the final `result` line (empty text when there was none). */
  finish(): string
  /** The final `result` line seen so far, without reading a partial last line (empty text when there was none). */
  peekResultLine(): string
}

/**
 * Reads stream-json: one JSON object per line. A line that is not JSON is skipped, never fatal. Each `tool_use` block of an
 * `assistant` event goes to onToolStep with the MCP prefix removed; the last `result` event is the answer.
 */
export function createClaudeStreamReader(onToolStep?: (event: ToolStepEvent) => void): ClaudeStreamReader {
  let buffer = ''
  let finalResultLine: string | undefined
  const handleLine = (line: string): void => {
    if (!line.trim()) return
    let event: { type?: string; message?: { content?: unknown[] } }
    try {
      event = JSON.parse(line)
    } catch {
      return
    }
    if (event.type === 'assistant' && onToolStep) {
      for (const block of event.message?.content ?? []) {
        if ((block as { type?: string }).type !== 'tool_use') continue
        const toolUse = block as { name: string; input?: Record<string, unknown> }
        onToolStep({ tool: stripClaudeMcpToolPrefix(toolUse.name), input: toolUse.input ?? {} })
      }
    } else if (event.type === 'result') {
      finalResultLine = line
    }
  }
  return {
    push(chunk) {
      buffer += chunk
      let newlineIndex: number
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        handleLine(line)
      }
    },
    finish() {
      handleLine(buffer)
      buffer = ''
      return finalResultLine ?? ''
    },
    peekResultLine: () => finalResultLine ?? '',
  }
}

export interface ClaudeToolGateHandlers {
  /** Decides a proposed read-only tool call. Absent: every proposal is allowed. */
  onToolProposal?: (tool: string, input: Record<string, unknown>) => Promise<ToolProposalDecision>
  /** Receives what an executed tool returned. */
  onToolResult?: (tool: string, input: Record<string, unknown>, resultText: string, ok: boolean, notFound?: boolean) => void | Promise<void>
  /** Runs a network tool for the tool server. Returns undefined to decline (the server then runs it itself). */
  onToolExecute?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>
}

/**
 * The reply line (without its newline) to one request line of the tool gate. The gate FAILS OPEN, exactly: an unparseable request,
 * a missing handler, a missing tool name, or a proposal handler that throws all answer `allow`; a failing result listener is
 * logged and acknowledged; a failing execute handler answers `{handled:true,error}` so the model sees a failed tool and no second
 * attempt is made over the real network. Never rejects.
 *
 *   {tool, input}                       -> {decision, reason?}
 *   {kind:'result', tool, input, text}  -> {decision:'allow'}
 *   {kind:'execute', tool, input}       -> {handled, text?, error?}
 */
export async function answerClaudeToolGate(requestLine: string, handlers: ClaudeToolGateHandlers, log: (message: string, err: unknown) => void = (m, e) => console.error(m, e)): Promise<string> {
  let request: { kind?: unknown; tool?: unknown; input?: unknown; text?: unknown; ok?: unknown; notFound?: unknown }
  try {
    request = JSON.parse(requestLine)
  } catch {
    return JSON.stringify({ decision: 'allow' })
  }
  if (request.kind === 'execute') {
    let reply: { handled: boolean; text?: string; error?: string } = { handled: false }
    try {
      if (handlers.onToolExecute && typeof request.tool === 'string') {
        const text = await handlers.onToolExecute(request.tool, (request.input as Record<string, unknown>) ?? {})
        if (text !== undefined) reply = { handled: true, text }
      }
    } catch (err) {
      reply = { handled: true, error: err instanceof Error ? err.message : String(err) }
    }
    return JSON.stringify(reply)
  }
  if (request.kind === 'result') {
    try {
      if (handlers.onToolResult && typeof request.tool === 'string' && typeof request.text === 'string') {
        await handlers.onToolResult(request.tool, (request.input as Record<string, unknown>) ?? {}, request.text, request.ok !== false, request.notFound === true)
      }
    } catch (err) {
      log('claude-cli tool gate: onToolResult threw — ignoring:', err)
    }
    return JSON.stringify({ decision: 'allow' })
  }
  let decision: ToolProposalDecision
  try {
    decision =
      handlers.onToolProposal && typeof request.tool === 'string'
        ? await handlers.onToolProposal(request.tool, (request.input as Record<string, unknown>) ?? {})
        : { decision: 'allow' }
  } catch (err) {
    // Except for what leaves the machine: a search or fetch that could not be checked is not sent.
    if (request.tool === 'web_search' || request.tool === 'fetch_url') {
      log('claude-cli tool gate: onToolProposal threw — refusing the web request:', err)
      decision = { decision: 'deny', reason: 'The request could not be checked, so it was not sent.' }
    } else {
      log('claude-cli tool gate: onToolProposal threw — failing open:', err)
      decision = { decision: 'allow' }
    }
  }
  return JSON.stringify(decision)
}
