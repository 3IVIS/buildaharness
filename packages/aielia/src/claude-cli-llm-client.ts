/*
 * DEVELOPER TESTING ONLY. Not offered in the welcome/first-run flow, and not for use by end users
 * or with anyone else's credentials. Anthropic's terms do not permit third-party products to route
 * requests through Free/Pro/Max subscription credentials
 * (https://code.claude.com/docs/en/legal-and-compliance) — use the anthropic/openai/openrouter
 * API-key backends for anything beyond local testing on your own machine.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer, type Server } from 'node:net'
import type { ILLMClient, ChatMessage, ChatOptions, ToolDefinition, LLMStructuredResponse, ToolStepEvent, ToolProposalDecision } from '@buildaharness/runtime'
import type { PendingActionRecord } from './file-tools.js'
import { buildClaudePrompt, claudeFailureMessage, parseClaudeCliOutput, stripJsonCodeFence, ALREADY_STAGED_ACTION_TOOL, stagedActionInput, type ParsedClaudeCliOutput } from './claude-cli-prompt.js'
import { stripMcpToolPrefix } from './tool-step.js'
import { resolveMcpServerPath } from './mcp-server-asset.js'
import { lexicalOffEnvValue } from './lexical/lexical-mode.js'
import { recallToolEnabled } from './recall-tool.js'

/**
 * `--tools ""` only disables Claude Code's own built-in tools (Read/Write/Bash/etc.) — it
 * has no effect on MCP servers, which are controlled entirely by --mcp-config/
 * --strict-mcp-config. Without this, a plain callChatSync call silently inherits whatever
 * MCP servers happen to be configured ambiently (a project .mcp.json, or the user's own
 * global Claude Code config) — an ordinary PersonalAssistant chat turn must not pick up
 * unrelated tools the user happens to have configured for their own interactive sessions.
 * An empty --mcp-config plus --strict-mcp-config guarantees zero MCP servers, the same way
 * --tools "" guarantees zero built-ins.
 */
const EMPTY_MCP_CONFIG = JSON.stringify({ mcpServers: {} })

export interface ClaudeCliLLMClientOptions {
  /** Path to the claude binary. Defaults to CLAUDE_PATH env var, then 'claude' on PATH. */
  claudePath?: string
  /**
   * When set, callChatStructured wires in the file-tools MCP server (read_file/
   * list_directory/write_file, scoped to workspaceRoot) via --mcp-config instead
   * of throwing when tools are supplied. Absent by default — an ordinary chat
   * turn through this backend stays fully tool-free, exactly as before.
   */
  fileTools?: { workspaceRoot: string }
  /**
   * When set (and fileTools is also set — the MCP server only starts at all
   * when fileTools is configured), also registers create_reminder/list_reminders
   * on the same MCP server, backed by this file. Must point at the exact file a
   * `FileSystemAdapter` (namespace "reminders") would use for the key
   * "reminders" — see file-tools-mcp-server.mjs's doc comment — so this
   * subprocess and the parent process's own ReminderStore share one reminder
   * list instead of drifting into two disconnected ones. Absent by default —
   * those two tools stay unregistered, same as before this option existed.
   * fetch_url needs no such option: it's registered unconditionally whenever
   * fileTools is set, since it has no shared-state dependency to configure.
   */
  remindersFile?: string
  /**
   * When set, also registers run_shell_command on the same MCP server (started
   * whenever fileTools or shellTools is configured) — gated behind an env var
   * the same way reminders are gated behind `remindersFile`. Bash itself is
   * never added to --tools regardless of this setting — see the class doc
   * comment. Kept as a separate option from fileTools so a caller can enable
   * shell without file access or vice versa, even though `workspaceRoot` is
   * typically the same value for both on this backend.
   */
  shellTools?: { workspaceRoot: string }
  /**
   * When set, also registers `web_search` on the same MCP server (started
   * whenever fileTools, shellTools, or webTools is configured), backed by the
   * Brave Search API (the only backend; braveSearch in @buildaharness/runtime/web). Gated
   * behind the `BRAVE_SEARCH_API_KEY` env var passed to the server, the same
   * way shell is gated behind `ENABLE_SHELL_TOOLS`. `fetch_url` is registered
   * independently whenever the server runs at all — this option only adds the
   * search half.
   */
  webTools?: { braveApiKey?: string }
  /**
   * When set, also registers send_email on the same MCP server (started whenever any of
   * fileTools/shellTools/webTools/actionTools is configured), gated behind an env var the same
   * way run_shell_command is. The MCP server only ever *stages* the message — the parent process
   * delivers it, after approval, through its own configured SendEmail transport (email.ts /
   * email-smtp.ts). Kept separate from fileTools so email can be enabled without file access.
   */
  actionTools?: { workspaceRoot: string }
  /**
   * Default model passed as `--model` to every `claude -p` call when the per-call
   * `ChatOptions.model` doesn't already set one. The benchmark (Plan A1) uses this to pin every
   * audit run to a stated model instead of silently inheriting the CLI default. `undefined` keeps
   * the pre-A1 behaviour (no `--model` flag → CLI default).
   */
  model?: string
}

/**
 * Runs `claude` with cwd pinned to the OS temp directory, never the caller's actual
 * working directory — `claude` has no flag to suppress project-context loading, it
 * infers it entirely from the process's cwd (project instruction files, .mcp.json, skills, all
 * auto-loaded regardless of --system-prompt/--tools). Since PersonalAssistant's whole
 * point is a plain personal-assistant persona, not a coding agent scoped to whatever
 * repo happens to be the launch directory, every invocation runs from a directory that's
 * essentially guaranteed to have none of that project-level config to auto-load.
 */
/** Ends the subprocess when `signal` aborts, so a call the caller no longer wants stops using the model; the call then rejects as any killed run does. */
function killOnAbort(proc: ChildProcess, signal?: AbortSignal): void {
  if (!signal) return
  if (signal.aborted) proc.kill()
  else signal.addEventListener('abort', () => proc.kill(), { once: true })
}

function invokeClaude(claudePath: string, args: string[], signal?: AbortSignal): Promise<ParsedClaudeCliOutput> {
  return new Promise((resolvePromise, reject) => {
    const proc = spawn(claudePath, args, { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] })
    killOnAbort(proc, signal)
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (chunk) => { stdout += chunk })
    proc.stderr.on('data', (chunk) => { stderr += chunk })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(claudeFailureMessage(stdout, stderr, code)))
        return
      }
      resolvePromise(parseClaudeCliOutput(stdout))
    })
  })
}

/**
 * Same subprocess-invocation contract as invokeClaude, but for a `--output-format
 * stream-json` call (requires `--verbose` — enforced by whichever caller builds `args`):
 * parses newline-delimited JSON events as they arrive so tool_use blocks can be reported
 * live via onToolStep — otherwise invisible, since Claude Code's own agentic loop resolves
 * every tool call inside this one subprocess call before returning. The final answer still
 * comes from the last `result`-type event, in the exact same shape/field names
 * --output-format json's single object uses, so parseClaudeCliOutput's existing
 * result/content/fallback logic covers it unchanged — just handed one line instead of the
 * whole stdout.
 */
function invokeClaudeStreaming(claudePath: string, args: string[], onToolStep?: (event: ToolStepEvent) => void, signal?: AbortSignal): Promise<ParsedClaudeCliOutput> {
  return new Promise((resolvePromise, reject) => {
    const proc = spawn(claudePath, args, { cwd: tmpdir(), stdio: ['ignore', 'pipe', 'pipe'] })
    killOnAbort(proc, signal)
    let buffer = ''
    let stderr = ''
    let finalResultLine: string | undefined

    const handleLine = (line: string): void => {
      {
        if (!line.trim()) return

        let event: { type?: string; message?: { content?: unknown[] } }
        try {
          event = JSON.parse(line)
        } catch {
          return // stream-json is one complete JSON object per line — an unparseable line is never expected, but must never crash the stream
        }

        if (event.type === 'assistant' && onToolStep) {
          for (const block of event.message?.content ?? []) {
            if ((block as { type?: string }).type !== 'tool_use') continue
            const toolUse = block as { name: string; input?: Record<string, unknown> }
            onToolStep({ tool: stripMcpToolPrefix(toolUse.name), input: toolUse.input ?? {} })
          }
        } else if (event.type === 'result') {
          finalResultLine = line
        }
      }
    }
    proc.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf-8')
      let newlineIndex: number
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        handleLine(line)
      }
    })
    proc.stderr.on('data', (chunk) => { stderr += chunk })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(claudeFailureMessage(finalResultLine ?? '', stderr, code)))
        return
      }
      handleLine(buffer) // a final line with no trailing newline is still a complete event
      buffer = ''
      resolvePromise(parseClaudeCliOutput(finalResultLine ?? ''))
    })
  })
}

/**
 * Phase D0 (harness_consolidation_and_control_plane_plan.html): a synchronous, per-call gate the
 * file-tools MCP server (spawned as this `claude` subprocess's own child — see
 * file-tools-mcp-server.mjs) blocks on before executing a read-only tool (read_file/
 * list_directory/fetch_url/web_search/create_reminder/list_reminders/recall_memory). write_file/
 * run_shell_command/send_email are unaffected — they already stage unconditionally and never
 * call this gate.
 *
 * Without this, Claude Code's own agentic loop resolves those read-only calls entirely inside
 * this one subprocess call: the deterministic, harness-informed check the proxy backend's manual
 * tool loop already runs before every call (agent-loop.ts's checkToolPolicy) never ran for this
 * backend at all — onToolStep only reports the call after Claude Code has already decided to
 * make it, too late to gate.
 *
 * Listens on an ephemeral loopback TCP port for the lifetime of one callChatStructured call;
 * newline-delimited JSON request/response, one request per tool call (`{tool, input}` in,
 * `{decision, reason?}` out — see ChatOptions.onToolProposal; a `{kind: 'result', tool, input, text}`
 * message reports an executed tool's raw result instead — see ChatOptions.onToolResult; a
 * `{kind: 'execute', tool, input}` message asks the caller to run fetch_url/web_search itself — see
 * ChatOptions.onToolExecute). Absent `onToolProposal` (a caller
 * that hasn't wired the gate), or an unparseable request, every proposal is allowed — the
 * pre-D0 behavior, unchanged.
 */
function startToolGateServer(
  onToolProposal?: (tool: string, input: Record<string, unknown>) => Promise<ToolProposalDecision>,
  onToolResult?: (tool: string, input: Record<string, unknown>, resultText: string, ok: boolean, notFound?: boolean) => void | Promise<void>,
  onToolExecute?: (tool: string, input: Record<string, unknown>) => Promise<string | undefined>,
): Promise<{ server: Server; port: number }> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((socket) => {
      // A peer that dies mid-request (the MCP subprocess killed, a reset) emits 'error' on the socket; with no listener that is an uncaught exception that would crash the process.
      socket.on('error', () => {})
      let buffer = ''
      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf-8')
        let newlineIndex: number
        while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIndex)
          buffer = buffer.slice(newlineIndex + 1)
          if (!line.trim()) continue
          void (async (requestLine: string) => {
            let request: { kind?: unknown; tool?: unknown; input?: unknown; text?: unknown; ok?: unknown; notFound?: unknown }
            try {
              request = JSON.parse(requestLine)
            } catch {
              socket.write(`${JSON.stringify({ decision: 'allow' })}\n`)
              return
            }
            // A `kind: 'result'` message reports what an already-executed read-only tool returned
            // (see ChatOptions.onToolResult) rather than proposing a call. It rides the same socket
            // and the same one-request-one-response shape — no request ids exist, so the MCP side
            // queues it like any proposal — and is acked with the same `allow` shape.
            // A `kind: 'execute'` message asks the caller to run a network tool itself (see
            // ChatOptions.onToolExecute). `{handled: false}` tells the MCP server to fetch locally as
            // before; an error is reported as `{handled: true, error}` so the model sees a failed
            // tool, not a silent second attempt over the real network the caller meant to control.
            if (request.kind === 'execute') {
              let reply: { handled: boolean; text?: string; error?: string } = { handled: false }
              try {
                if (onToolExecute && typeof request.tool === 'string') {
                  const text = await onToolExecute(request.tool, (request.input as Record<string, unknown>) ?? {})
                  if (text !== undefined) reply = { handled: true, text }
                }
              } catch (err) {
                reply = { handled: true, error: err instanceof Error ? err.message : String(err) }
              }
              socket.write(`${JSON.stringify(reply)}\n`)
              return
            }
            if (request.kind === 'result') {
              try {
                if (onToolResult && typeof request.tool === 'string' && typeof request.text === 'string') {
                  await onToolResult(request.tool, (request.input as Record<string, unknown>) ?? {}, request.text, request.ok !== false, request.notFound === true)
                }
              } catch (err) {
                console.error('claude-cli tool gate: onToolResult threw — ignoring:', err)
              }
              socket.write(`${JSON.stringify({ decision: 'allow' })}\n`)
              return
            }
            let decision: ToolProposalDecision
            try {
              decision =
                onToolProposal && typeof request.tool === 'string'
                  ? await onToolProposal(request.tool, (request.input as Record<string, unknown>) ?? {})
                  : { decision: 'allow' }
            } catch (err) {
              // onToolProposal (agent-loop.ts's wiring) can throw — e.g. a tracing hook
              // (onTrace) called from inside checkToolPolicy. Left uncaught, this rejection
              // is unhandled inside the fire-and-forget IIFE below and crashes the whole
              // process under Node's default throw-on-unhandledRejection. Fail open here,
              // the same posture file-tools-mcp-server.mjs's requestToolGate already takes
              // on its own transport errors (ADR-003 decision 10's injection-detector
              // fail-open) — this is defense-in-depth on top of the real sandboxing/staging
              // boundaries, not itself the security control.
              console.error('claude-cli tool gate: onToolProposal threw — failing open:', err)
              decision = { decision: 'allow' }
            }
            socket.write(`${JSON.stringify(decision)}\n`)
          })(line)
        }
      })
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('tool gate server failed to bind to a loopback TCP port'))
        return
      }
      resolvePromise({ server, port: address.port })
    })
  })
}

/**
 * ILLMClient backed by a local `claude -p` subprocess instead of a hosted API key —
 * runs PersonalAssistant against an already-authenticated Claude Code CLI session.
 * Always passes --system-prompt (so the CLI's own default prompt/project instructions/skills
 * never leak into an ordinary chat turn) and --tools "" (PersonalAssistant only
 * ever calls callChatSync — there's nothing here that expects tool use). **Bash is
 * never added to --tools, under any configuration** — run_shell_command instead goes
 * through the same MCP server as the file tools, which only stages (never executes),
 * exactly like write_file: once a built-in like Bash is active, Claude Code's own
 * agentic loop would execute it autonomously within the single `claude -p` call, with
 * no point at which our code sees the command before it runs.
 *
 * **onUsage's costUsd caveat:** token counts (`inputTokens`/`outputTokens`) are always real —
 * they come straight from `claude --output-format json`'s `usage` field. `costUsd` comes from
 * that same response's `total_cost_usd`, which reflects real API billing when the underlying
 * `claude` session is authenticated with an API key, but may read `0` when it's authenticated
 * against a Pro/Max subscription instead (no per-call dollar cost to report). A caller
 * presenting this to a user (see personal-assistant's /cost) must not read a `0` here as "this
 * turn was free" without that context.
 */
export class ClaudeCliLLMClient implements ILLMClient {
  /** Runs its own tool loop inside `claude -p`; it cannot return tool calls to a caller's loop, so those callers use text tool calls (see writer/text-tool-calls.ts). */
  readonly nativeToolCalls = false
  private readonly claudePath: string
  private readonly fileTools?: { workspaceRoot: string }
  private readonly remindersFile?: string
  private readonly shellTools?: { workspaceRoot: string }
  private readonly webTools?: { braveApiKey?: string }
  private readonly actionTools?: { workspaceRoot: string }
  private readonly model?: string
  /**
   * The concrete model id the last `claude -p` call actually reported running against (read from
   * the response's own `model` field, not the CLI alias). `undefined` until a call resolves one.
   * Plan A1 records this into the benchmark report so a published table can name the model.
   */
  resolvedModelId?: string

  constructor(options: ClaudeCliLLMClientOptions = {}) {
    this.claudePath = options.claudePath ?? process.env.CLAUDE_PATH ?? 'claude'
    this.fileTools = options.fileTools
    this.remindersFile = options.remindersFile
    this.shellTools = options.shellTools
    this.webTools = options.webTools
    this.actionTools = options.actionTools
    this.model = options.model
  }

  async *callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    yield await this.callChatSync(messages, options)
  }

  async callChatSync(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    const args = [
      '--print',
      '--output-format', 'json',
      '--tools', '',
      '--no-session-persistence',
      '--system-prompt', systemPrompt,
      '--mcp-config', EMPTY_MCP_CONFIG,
      '--strict-mcp-config', // ignore any ambient project/user MCP config — see EMPTY_MCP_CONFIG's doc comment
    ]
    const model = options.model ?? this.model
    if (model) args.push('--model', model)
    // `--` ends option parsing: a message that starts with "-" (a markdown list, "-5 degrees") would otherwise be rejected as an unknown option.
    args.push('--', prompt)
    const { reply, usage, model: resolved } = await invokeClaude(this.claudePath, args, options.signal)
    if (resolved) this.resolvedModelId = resolved
    if (usage) options.onUsage?.(usage)
    return reply
  }

  /**
   * When `tools` is non-empty and `fileTools`/`shellTools` was configured, wires the
   * file-tools MCP server into a single `claude -p` call and lets Claude Code's own
   * agentic loop call read_file/list_directory/write_file/fetch_url/create_reminder/
   * list_reminders/run_shell_command autonomously — we don't get to intercept each
   * call the way the proxy backend's manual tool loop does (see
   * the internal plan, T6). fetch_url is always
   * registered on that server; create_reminder/list_reminders only when
   * `remindersFile` is set; run_shell_command only when `shellTools` is set;
   * web_search only when `webTools` is set (Brave Search — see the `webTools`
   * option). Three
   * possible outcomes: a final text reply (no tool call this backend needs to
   * surface), a write or shell command staged by the MCP server mid-call (surfaced
   * as a synthetic `__staged_action` tool call so assistant.ts's tool loop treats it
   * the same as a manually staged action without staging it a second time), or —
   * for fetch_url/create_reminder/list_reminders — the tool's result text folded
   * directly into Claude Code's own reply, since (unlike the proxy backend's
   * `executeToolCall`) there's no outer loop here to intercept each call and
   * re-apply trust-tagging itself; the MCP server tags fetch_url's result before
   * Claude Code ever sees it instead (see file-tools-mcp-server.mjs).
   */
  async callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    if (!tools || tools.length === 0) {
      // See stripJsonCodeFence's doc comment: this backend has no real schema-constrained
      // output mode, so a caller expecting bare JSON in `content` (per options.structuredOutput)
      // needs any markdown fence the model wrapped it in removed here, once, rather than in
      // every individual JSON.parse(response.content) call site.
      const content = await this.callChatSync(messages, options)
      return { content: options.structuredOutput ? stripJsonCodeFence(content) : content }
    }
    // M3: recall_memory is served by the parent (onToolExecute), so a client with no other tool family still has a real tool to offer when it is enabled.
    if (!this.fileTools && !this.shellTools && !this.webTools && !this.actionTools && !recallToolEnabled()) {
      throw new Error(
        'ClaudeCliLLMClient does not support tool calls unless constructed with fileTools, shellTools, webTools, or actionTools configured',
      )
    }

    const { systemPrompt, prompt } = buildClaudePrompt(messages)
    // web_search / send_email need no workspace; fall back to the temp dir when one of those is
    // the only capability configured (the CLI always sets fileTools for this backend, so in
    // practice this is the real workspace root).
    const workspaceRoot =
      this.fileTools?.workspaceRoot ?? this.shellTools?.workspaceRoot ?? this.actionTools?.workspaceRoot ?? tmpdir()
    // The current turn's raw user message, before Claude Code's own agentic loop (and any
    // rewording it does before calling a tool) ever sees it — passed through to the MCP
    // server so create_reminder can check the *original* phrasing against fact-shaped
    // markers, not just whatever `text` the model decided to pass as the tool argument
    // (which is routinely reworded to third person, e.g. "I'm allergic to peanuts, please
    // remember that" → "User is allergic to peanuts", dodging a check against `text` alone).
    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')?.content ?? ''
    // See mcp-server-asset.ts — the non-SEA branch keeps the old import.meta.url resolution.
    const mcpServerPath = resolveMcpServerPath()
    // Phase D0: gates read_file/list_directory/fetch_url/web_search/create_reminder/
    // list_reminders — see startToolGateServer's doc comment. Started before the config is
    // built (its port needs to go into TOOL_GATE_PORT) and always closed once this call
    // finishes, gate-decision or not.
    const gate = await startToolGateServer(options.onToolProposal, options.onToolResult, options.onToolExecute)
    try {
      const mcpConfig = JSON.stringify({
        mcpServers: {
          'file-tools': {
            command: 'node',
            args: [mcpServerPath],
            env: {
              WORKSPACE_ROOT: workspaceRoot,
              TOOL_GATE_PORT: String(gate.port),
              ...(this.remindersFile ? { REMINDERS_FILE: this.remindersFile, CURRENT_USER_MESSAGE: lastUserMessage } : {}),
              ...(this.shellTools ? { ENABLE_SHELL_TOOLS: '1' } : {}),
              ...(this.webTools?.braveApiKey ? { BRAVE_SEARCH_API_KEY: this.webTools.braveApiKey } : {}),
              ...(this.actionTools ? { ENABLE_EMAIL_TOOL: '1' } : {}),
              // M3: recall_memory is registered (gated, then served by the parent via onToolExecute) only under AUDIT_RECALL_TOOL.
              ...(recallToolEnabled() ? { ENABLE_RECALL_TOOL: '1' } : {}),
              // Always passed (even empty): the server reads an unset value as the default, every family off.
              ASSISTANT_LEXICAL_RESOLVED_OFF: lexicalOffEnvValue(),
              // Eval harness only: absent in the product, so the env block is unchanged.
              ...(process.env.BENCHMARK_TOOL_FAILURE ? { BENCHMARK_TOOL_FAILURE: process.env.BENCHMARK_TOOL_FAILURE } : {}),
            },
          },
        },
      })

      const args = [
        '--print',
        '--output-format', 'stream-json', // streamed (not the single-object 'json') so tool_use events can be reported live via onToolStep — see invokeClaudeStreaming
        '--verbose', // required by --print when --output-format is stream-json
        '--tools', '', // still disable Claude Code's own built-in Read/Write/Bash tools — Bash is never added, regardless of shellTools
        '--no-session-persistence',
        '--system-prompt', systemPrompt,
        '--mcp-config', mcpConfig,
        '--strict-mcp-config', // ignore any ambient project .mcp.json — the tool surface must be exactly this plan's tools
        '--dangerously-skip-permissions', // headless -p mode has no way to answer an interactive tool-permission prompt
      ]
      const model = options.model ?? this.model
      if (model) args.push('--model', model)
      args.push('--', prompt) // see callChatSync: a prompt starting with "-" must not be parsed as an option

      const callStartedAt = Date.now()
      const { reply, usage, model: resolved } = await invokeClaudeStreaming(this.claudePath, args, options.onToolStep, options.signal)
      if (resolved) this.resolvedModelId = resolved
      if (usage) options.onUsage?.(usage)
      const staged = await this.findPendingActionStagedSince(workspaceRoot, callStartedAt)

      if (staged) {
        return {
          content: '',
          toolCalls: [{ id: `cli-staged-${staged.id}`, name: ALREADY_STAGED_ACTION_TOOL, input: stagedActionInput(staged) }],
        }
      }
      return { content: reply }
    } finally {
      gate.server.close()
    }
  }

  /** Diffs .pending-actions/ against the call's start time to detect a write or shell command the MCP server staged during this subprocess call. */
  /**
   * When the MCP server staged more than one action this call (e.g. "run X AND write Y" —
   * see file-tools-mcp-server.mjs's stagePendingAction doc comment), every one of them lands
   * in `.pending-actions/` with an mtime after `startTimeMs`, in `readdir`-arbitrary order —
   * not necessarily staging order. Must return the *chain head* (earliest `stagedAt`)
   * specifically, since resolvePendingAction (assistant.ts) walks `nextPendingActionId`
   * forward from whichever record it's handed; returning a later link here would surface the
   * chain out of order and orphan the earlier, still-unresolved action.
   */
  private async findPendingActionStagedSince(workspaceRoot: string, startTimeMs: number): Promise<PendingActionRecord | undefined> {
    const dir = `${workspaceRoot}/.pending-actions`
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return undefined
    }
    let earliest: PendingActionRecord | undefined
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const filePath = `${dir}/${name}`
      let record: PendingActionRecord
      try {
        const stats = await stat(filePath)
        // Small buffer against filesystem mtime rounding (e.g. 1s resolution on some
        // filesystems) being coarser than Date.now()'s precision.
        if (stats.mtimeMs < startTimeMs - 1000) continue
        record = JSON.parse(await readFile(filePath, 'utf-8')) as PendingActionRecord
      } catch {
        continue // a record deleted or half-written mid-scan must not fail the whole call (and lose a staged action's sibling)
      }
      if (!earliest || record.stagedAt < earliest.stagedAt) earliest = record
    }
    return earliest
  }
}
