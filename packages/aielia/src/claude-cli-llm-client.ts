/*
 * DEVELOPER TESTING ONLY. Not offered in the welcome/first-run flow, and not for use by end users
 * or with anyone else's credentials. Anthropic's terms do not permit third-party products to route
 * requests through Free/Pro/Max subscription credentials
 * (https://code.claude.com/docs/en/legal-and-compliance) — use the anthropic/openai/openrouter
 * API-key backends for anything beyond local testing on your own machine.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeCliClient } from '@buildaharness/runtime'
import type { ILLMClient, ChatMessage, ChatOptions, ToolDefinition, LLMStructuredResponse } from '@buildaharness/runtime'
import { createNodeProcessRunner, createNodeToolGateHost } from '@buildaharness/app-node'
import type { PendingActionRecord } from './file-tools.js'
import { ALREADY_STAGED_ACTION_TOOL, stagedActionInput } from './claude-cli-prompt.js'
import { resolveMcpServerPath } from './mcp-server-asset.js'
import { recallToolEnabled } from './recall-tool.js'
import { sharedApprovalFormatEnabled, APPROVALS_SHARED_FORMAT_CHILD_ENV } from './approvals-shared-format-flag.js'

/*
 * The protocol, the process handling and the read-only tool gate (which fails open) are the runtime's `claude_cli_protocol` and
 * `claude_cli_client` parts, over Node ports from app-node. What stays here is the app's: which tool families exist, the tool
 * server's environment (names the MCP server file reads), and finding an action the tool server staged during the call.
 * The gate answers read_file/list_directory/fetch_url/web_search/create_reminder/list_reminders/recall_memory proposals before the
 * tool server runs them; write_file/run_shell_command/send_email only stage and never call it. Queue item 20; differential gate: claude-cli-differential.test.ts.
 */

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
 * Where `claude` runs, and where a call with no workspace stages to: a folder only this user can write. In the shared temp folder
 * another user's `.claude/settings.json` (hooks) or `.pending-actions/` record would be picked up.
 */
export function privateClaudeCwd(): string {
  try {
    const dir = join(homedir(), '.buildaharness', 'claude-cwd')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
    return dir
  } catch {
    // No writable home: a new folder of this process's own (mkdtemp makes it 0700).
    return mkdtempSync(join(tmpdir(), 'claude-cwd-'))
  }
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
  private readonly inner: ClaudeCliClient

  /**
   * The concrete model id the last `claude -p` call actually reported running against (read from
   * the response's own `model` field, not the CLI alias). `undefined` until a call resolves one.
   * Plan A1 records this into the benchmark report so a published table can name the model.
   */
  get resolvedModelId(): string | undefined {
    return this.inner.resolvedModelId
  }
  set resolvedModelId(value: string | undefined) {
    this.inner.resolvedModelId = value
  }

  constructor(options: ClaudeCliLLMClientOptions = {}) {
    // Runs `claude` in a private folder, never the caller's own: the CLI loads project instructions, .mcp.json and skills from its
    // cwd, and an ordinary assistant turn must not pick those up.
    const cwd = privateClaudeCwd()
    this.inner = new ClaudeCliClient({
      runner: createNodeProcessRunner(),
      gate: createNodeToolGateHost(),
      claudePath: options.claudePath ?? process.env.CLAUDE_PATH ?? 'claude',
      cwd,
      model: options.model,
      tools: {
        // M3: recall_memory is served by the parent (onToolExecute), so a client with no other tool family still has a real tool to offer when it is enabled.
        available: () => !!(options.fileTools || options.shellTools || options.webTools || options.actionTools || recallToolEnabled()),
        unavailableMessage: 'ClaudeCliLLMClient does not support tool calls unless constructed with fileTools, shellTools, webTools, or actionTools configured',
        // web_search / send_email need no workspace; fall back to the private folder when one of those is the only capability configured.
        workspaceRoot: () => options.fileTools?.workspaceRoot ?? options.shellTools?.workspaceRoot ?? options.actionTools?.workspaceRoot ?? cwd,
        // See mcp-server-asset.ts — the non-SEA branch keeps the old import.meta.url resolution.
        server: () => ({ command: 'node', args: [resolveMcpServerPath()] }),
        env: ({ lastUserMessage }) => ({
          // The current turn's raw user message, so create_reminder can check the original phrasing, not the model's third-person rewording.
          ...(options.remindersFile ? { REMINDERS_FILE: options.remindersFile, CURRENT_USER_MESSAGE: lastUserMessage } : {}),
          ...(options.shellTools ? { ENABLE_SHELL_TOOLS: '1' } : {}),
          ...(options.webTools?.braveApiKey ? { BRAVE_SEARCH_API_KEY: options.webTools.braveApiKey } : {}),
          ...(options.actionTools ? { ENABLE_EMAIL_TOOL: '1' } : {}),
          // M3: recall_memory is registered (gated, then served by the parent via onToolExecute) only under AUDIT_RECALL_TOOL.
          ...(recallToolEnabled() ? { ENABLE_RECALL_TOOL: '1' } : {}),
          // Feature approvals-shared-format (default on, and the server's own default is on): passed only when it is OFF ('0'), so the env block is unchanged by default.
          ...(sharedApprovalFormatEnabled() ? {} : { [APPROVALS_SHARED_FORMAT_CHILD_ENV]: '0' }),
          // Eval harness only: absent in the product, so the env block is unchanged.
          ...(process.env.BENCHMARK_TOOL_FAILURE ? { BENCHMARK_TOOL_FAILURE: process.env.BENCHMARK_TOOL_FAILURE } : {}),
        }),
        afterCall: async ({ workspaceRoot, startedAt }) => {
          const staged = await findPendingActionStagedSince(workspaceRoot, startedAt)
          if (!staged) return undefined
          return { content: '', toolCalls: [{ id: `cli-staged-${staged.id}`, name: ALREADY_STAGED_ACTION_TOOL, input: stagedActionInput(staged) }] }
        },
      },
    })
  }

  callChat(messages: ChatMessage[], options: ChatOptions = {}): AsyncIterable<string> {
    return this.inner.callChat(messages, options)
  }

  callChatSync(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    return this.inner.callChatSync(messages, options)
  }

  /** See ClaudeCliClient.callChatStructured. A write, shell command or email the MCP server staged mid-call comes back as a synthetic `__staged_action` tool call. */
  callChatStructured(messages: ChatMessage[], tools?: ToolDefinition[], options: ChatOptions = {}): Promise<LLMStructuredResponse> {
    return this.inner.callChatStructured(messages, tools, options)
  }
}

/**
 * Diffs .pending-actions/ against the call's start time to detect a write or shell command the MCP server staged during this
 * subprocess call. When it staged more than one action (e.g. "run X AND write Y" — see file-tools-mcp-server.mjs's
 * stagePendingAction), every one lands there with an mtime after `startTimeMs`, in `readdir`-arbitrary order. Must return the
 * *chain head* (earliest `stagedAt`), since resolvePendingAction (assistant.ts) walks `nextPendingActionId` forward from whichever
 * record it is handed; a later link would surface the chain out of order and orphan the earlier, unresolved action.
 */
async function findPendingActionStagedSince(workspaceRoot: string, startTimeMs: number): Promise<PendingActionRecord | undefined> {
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
      // Small buffer against filesystem mtime rounding (e.g. 1s resolution on some filesystems) being coarser than Date.now()'s precision.
      if (stats.mtimeMs < startTimeMs - 1000) continue
      record = JSON.parse(await readFile(filePath, 'utf-8')) as PendingActionRecord
    } catch {
      continue // a record deleted or half-written mid-scan must not fail the whole call (and lose a staged action's sibling)
    }
    if (!earliest || record.stagedAt < earliest.stagedAt) earliest = record
  }
  return earliest
}
