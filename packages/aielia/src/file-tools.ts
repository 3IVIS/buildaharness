import type { FsBackend, ToolDefinition } from '@buildaharness/runtime'
import { requireStringArg } from '@buildaharness/runtime/tool-args'
import { declaredToolDefinition } from './tool-declarations.js'
// Share-or-keep (Step G group 105, owner rule 2026-12-02: in doubt, shared): the workspace path guard, the three file tools, the staged
// action store (Chat's `.pending-actions/` files, byte for byte), the approve-by-id flow and the apply of a write, command, undo and
// email are shared parts in `@buildaharness/runtime` (parts.chat_staged_actions, chat_staged_apply, chat_action_tools). What stays here
// is this app's wiring: the format-version-2 switch, the undo log, the outgoing-text check and the old names the package imports.
import {
  PathOutsideWorkspaceError,
  resolveInWorkspace,
  assertRealPathInWorkspace,
  workspaceRelative,
  readCurrentFileContent,
  ToolNotFoundError,
  PENDING_ACTION_MAX_AGE_MS,
  createChatStagedActions,
  applyStagedRecord,
  executeFileTool as executeSharedFileTool,
  type FileToolResult,
  type HostedFsBackend,
  type StagedActionHost,
  type StagedActionPayload,
  type StagedActionRecord,
  type StagedApplyResult,
  type ShellExecutionResult,
  type WorkspaceToolsContext,
} from '@buildaharness/runtime'
import { sharedApprovalFormatEnabled } from './approvals-shared-format-flag.js'
import type { SendEmail, SendEmailResult } from './email.js'
import { checkOutgoingText } from './mail-contract.js'
import { undoLog } from './action-snapshot.js'

export { PathOutsideWorkspaceError, resolveInWorkspace, assertRealPathInWorkspace, workspaceRelative, readCurrentFileContent, ToolNotFoundError, PENDING_ACTION_MAX_AGE_MS, requireStringArg }
export type { FileToolResult, ShellExecutionResult }

export const READ_FILE_TOOL: ToolDefinition = declaredToolDefinition('read_file')

export const LIST_DIRECTORY_TOOL: ToolDefinition = declaredToolDefinition('list_directory')

export const WRITE_FILE_TOOL: ToolDefinition = declaredToolDefinition('write_file')

export const FILE_TOOLS: ToolDefinition[] = [READ_FILE_TOOL, LIST_DIRECTORY_TOOL, WRITE_FILE_TOOL]

export type FileToolsContext = WorkspaceToolsContext

/**
 * The payload of a staged action. An email is staged like a write or command and never delivered until a person approves; a revert is
 * staged by /undo-action, never by the model, and carries the restore and remove operations computed once at staging time.
 * `nextPendingActionId` chains a later action staged from the same turn (the claude-cli server links the ones one subprocess stages);
 * `chainedFrom` marks the target of such a chain, so a decline does not claim "nothing was written or run" after an earlier action.
 */
export type PendingActionPayload = StagedActionPayload
export type PendingActionRecord = StagedActionRecord
export type ApplyPendingActionResult = StagedApplyResult<SendEmailResult>

// Feature `approvals-shared-format` (default on since R4): new records are format version 2, a superset of version 1.
const staged = createChatStagedActions({ versionTwo: sharedApprovalFormatEnabled })

/**
 * Stages an action for later approval under a random id. The gate runs on the tool call's own concrete arguments, independent of what
 * the risk classifier concluded about the phrasing: any future consequential tool must get the same unconditional staging gate.
 */
export const stagePendingAction = staged.stage
export const loadPendingAction = staged.load
/** Deletes a staged action without applying it (the user declined). No-op if `id` is not staged. */
export const discardPendingAction = staged.discard
/** Deletes records older than `PENDING_ACTION_MAX_AGE_MS`; the caller (the startup sweep) first confirmed no session can still resume them. */
export const sweepAbandonedPendingActions = staged.sweep

/** Executes one of the three file tools by name. Real I/O for read and list; write only stages. */
export const executeFileTool = (ctx: FileToolsContext, toolName: string, input: Record<string, unknown>): Promise<FileToolResult> => executeSharedFileTool(ctx, stagePendingAction, toolName, input)

/**
 * Applies a previously staged action for real, then deletes its staging record. A write is applied through the backend; a command needs
 * the injected `executeShell` and an email the injected `sendEmail`, so this module has no Node dependency (it is bundled into the browser build).
 * With a `host` (the desktop executor contract) the host makes the file changes and runs the command, after asking the person itself.
 */
export function applyPendingAction(
  backend: FsBackend,
  workspaceRoot: string,
  id: string,
  options: { executeShell?: (command: string, cwd: string) => Promise<ShellExecutionResult>; sendEmail?: SendEmail; host?: StagedActionHost; callExternal?: (url: string, tool: string, input: Record<string, unknown>) => Promise<string>; createReminder?: (text: string, due: string | null) => Promise<unknown> } = {},
): Promise<ApplyPendingActionResult> {
  // A backend whose host owns approval (the desktop app) is carried out by that host unless the caller names another.
  const host = options.host ?? (backend as HostedFsBackend).actionHost
  return staged.apply(backend, workspaceRoot, id, (record) => applyStagedRecord({ undo: undoLog, outgoingProblem: checkOutgoingText }, backend, workspaceRoot, id, record, { ...options, host }))
}
