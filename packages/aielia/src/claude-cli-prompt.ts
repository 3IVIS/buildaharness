import type { PendingActionRecord } from './file-tools.js'
import { buildClaudePrompt, claudeFailureMessage, parseClaudeCliOutput, primaryModelFromUsage, stripJsonCodeFence } from '@buildaharness/runtime'
import type { ParsedClaudeCliOutput } from '@buildaharness/runtime'

/**
 * Synthetic tool name a claude-cli-backed ILLMClient uses to signal "an action was already
 * staged by the file-tools MCP server during this call" — distinct from `write_file`/
 * `run_shell_command` so assistant.ts's tool loop adopts the already-staged id instead of
 * staging a second, redundant pending action. Shared across every backend that wires that
 * MCP server into a `claude -p` call (claude-cli-llm-client.ts today; a Tauri desktop
 * bridge tomorrow) so assistant.ts's `call.name === '__staged_action'` check has exactly
 * one producer to stay in sync with.
 */
export const ALREADY_STAGED_ACTION_TOOL = '__staged_action'

/**
 * Reduces a staged record down to the synthetic __staged_action tool call's input shape. Shared
 * for the same reason ALREADY_STAGED_ACTION_TOOL above is. `kind: 'revert'` is never passed here
 * — a revert is only ever staged directly (assistant.ts's stageUndoAction, driven by
 * /undo-action), never proposed by the model through the claude-cli MCP server's staging path.
 */
export function stagedActionInput(record: PendingActionRecord): { id: string; kind: 'write' | 'shell' | 'email' } & Record<string, unknown> {
  if (record.kind === 'write') return { id: record.id, kind: 'write', path: record.path, content: record.content }
  if (record.kind === 'shell') return { id: record.id, kind: 'shell', command: record.command, cwd: record.cwd }
  if (record.kind === 'email') return { id: record.id, kind: 'email', to: record.to, subject: record.subject, body: record.body, ...(record.cc ? { cc: record.cc } : {}), ...(record.bcc ? { bcc: record.bcc } : {}) }
  throw new Error(`stagedActionInput does not support kind "${record.kind}" — reverts are never staged through the claude-cli MCP server`)
}

/**
 * The request and result protocol of `claude -p` (prompt building, result parsing, failure message, fence stripping) is the
 * runtime's `claude_cli_protocol` part; it is re-exported here so every import of this module keeps working. Shared by
 * claude-cli-llm-client.ts and chat-ui's TauriClaudeCliLLMClient.
 */
export { buildClaudePrompt, claudeFailureMessage, parseClaudeCliOutput, primaryModelFromUsage, stripJsonCodeFence }
export type { ParsedClaudeCliOutput }
