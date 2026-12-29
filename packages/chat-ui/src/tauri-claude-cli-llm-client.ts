/*
 * DEVELOPER TESTING ONLY. Not offered in the welcome/first-run flow, and not for use by end users
 * or with anyone else's credentials. Anthropic's terms do not permit third-party products to route
 * requests through Free/Pro/Max subscription credentials
 * (https://code.claude.com/docs/en/legal-and-compliance) — use the anthropic/openai/openrouter
 * API-key backends for anything beyond local testing on your own machine.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ClaudeHostClient, type ClaudeHost, type ToolStepEvent } from '@buildaharness/runtime'
import { ALREADY_STAGED_ACTION_TOOL, stagedActionInput, type PendingActionRecord } from '@buildaharness/aielia'

/** Event name run_claude_prompt_with_file_tools emits on — see src-tauri/src/lib.rs's TOOL_STEP_EVENT. */
const TOOL_STEP_EVENT = 'claude-tool-step'

export interface TauriClaudeCliLLMClientOptions {
  /**
   * When set, callChatStructured wires aielia's file-tools MCP server into the
   * `claude -p` call (via the `run_claude_prompt_with_file_tools` Tauri command) instead of
   * throwing when tools are supplied. Absent by default — an ordinary chat turn stays fully
   * tool-free, exactly as before this option existed. The workspace folder, and whether the MCP
   * server also registers run_shell_command, come from the settings the Rust side holds.
   */
  fileTools?: boolean
  /** Whether web access is on: only then does the tool server offer fetch_url. */
  web?: boolean
}

/**
 * The desktop shell as the shared client's host: `run_claude_prompt`/`run_claude_prompt_with_file_tools` Tauri commands (see src-tauri/src/lib.rs)
 * build the arguments, start `claude` and keep the tool server; this adapter only calls them. Tauri events are process-wide, not scoped to one
 * invoke() call — fine here since PersonalAssistant only ever has one turn (and so one tool call) in flight at a time; the listener is torn down
 * as soon as the call settles either way.
 */
const tauriHost = (enableWeb: boolean): ClaudeHost => ({
  runPlain: ({ systemPrompt, prompt, model, requestId }) => invoke<string>('run_claude_prompt', { systemPrompt, prompt, model, requestId }),
  // A call that may be stopped carries an id, so the host can end the `claude` process when the signal aborts.
  cancel: (requestId) => { void invoke('cancel_claude_prompt', { requestId }).catch(() => undefined) },
  newRequestId: () => crypto.randomUUID(),
  async runWithTools({ systemPrompt, prompt, model }, onToolStep) {
    const unlisten = onToolStep ? await listen<ToolStepEvent>(TOOL_STEP_EVENT, (event) => onToolStep(event.payload)) : undefined
    try {
      const outcome = await invoke<{ stdout: string; staged_action?: string }>('run_claude_prompt_with_file_tools', { systemPrompt, prompt, model, enableWeb })
      return { stdout: outcome.stdout, stagedAction: outcome.staged_action }
    } finally {
      unlisten?.()
    }
  },
})

/**
 * ILLMClient backed by the desktop shell instead of an HTTP proxy — runs the desktop app against the user's already-authenticated Claude Code
 * CLI session, no ANTHROPIC_API_KEY required. The desktop equivalent of aielia's ClaudeCliLLMClient, which can't run inside a webview because it
 * needs node:child_process. The logic is the shared `ClaudeHostClient` (runtime part `claude_cli_host_client`) over the shared
 * claude_cli_protocol, so both front ends turn a transcript into a `claude -p` prompt and parse its reply identically; the staged write/shell
 * action surfaces as the aielia ALREADY_STAGED_ACTION_TOOL call.
 */
export class TauriClaudeCliLLMClient extends ClaudeHostClient {
  constructor(options: TauriClaudeCliLLMClientOptions = {}) {
    super({
      host: tauriHost(options.web ?? false),
      fileTools: options.fileTools ?? false,
      unavailableMessage: 'TauriClaudeCliLLMClient does not support tool calls unless constructed with fileTools enabled',
      stagedResponse: (json) => {
        const record = JSON.parse(json) as PendingActionRecord
        return { content: '', toolCalls: [{ id: `tauri-staged-${record.id}`, name: ALREADY_STAGED_ACTION_TOOL, input: stagedActionInput(record) }] }
      },
    })
  }
}
