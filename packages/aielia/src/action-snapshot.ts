import { sharedApprovalFormatEnabled } from './approvals-shared-format-flag.js'
import {
  createChatUndoLog,
  undoWorkspaceDiff,
  workspaceSnapshot,
  SNAPSHOT_MAX_FILE_BYTES,
  SNAPSHOT_MAX_FILES,
  SNAPSHOT_EXCLUDED_DIRS,
  UNDO_LOG_MAX_ENTRIES,
  type UndoLogEntry,
  type UndoWorkspaceDiff,
  type RevertPlan,
  type SnapshotBeforeWriteResult,
  type WorkspaceSnapshot,
} from '@buildaharness/runtime'

/*
 * Share-or-keep (Step G group 105, owner rule 2026-12-02: in doubt, shared): the undo log is the shared part `createChatUndoLog`
 * (`@buildaharness/runtime`, parts.chat_undo_log): the entry shapes, the `.undo-log/` files (retain 20, byte for byte, pinned by
 * `stored-formats.test.ts`), the record taken before a write, the entry of a command from its before/after snapshots and the revert
 * plan. The workspace walk and the before/after diff were already `@buildaharness/runtime/changes`. What stays here is this app's
 * switch for format version 2 (`approvals-shared-format`) and the old names, which the rest of the package imports.
 */
export type { UndoLogEntry, SnapshotBeforeWriteResult, RevertPlan, WorkspaceSnapshot }
export type WorkspaceDiff = UndoWorkspaceDiff

export const undoLog = createChatUndoLog({ versionTwo: sharedApprovalFormatEnabled })

/** One shared cap across every entry kind (write, shell): not a per-kind cap. */
export { UNDO_LOG_MAX_ENTRIES }

export const snapshotBeforeWrite = undoLog.snapshotBeforeWrite
export const recordUndoLogEntry = undoLog.record
export const loadUndoLogEntry = undoLog.load
export const listUndoLogEntries = undoLog.list
export const deleteUndoLogEntry = undoLog.remove
export const buildShellUndoLogEntry = undoLog.buildShellEntry
export const buildRevertPlan = undoLog.revertPlan
export const diffSnapshots = undoWorkspaceDiff
export const snapshotWorkspaceTree = workspaceSnapshot

/** Per-file cap: a file over this size is reported as skipped, never partially captured. */
export const UNDO_SNAPSHOT_MAX_FILE_BYTES = SNAPSHOT_MAX_FILE_BYTES
/** Overall file-count ceiling for one walk; hitting it truncates the whole snapshot. */
export const UNDO_SNAPSHOT_MAX_FILES = SNAPSHOT_MAX_FILES
export const UNDO_SNAPSHOT_EXCLUDED_DIRS = SNAPSHOT_EXCLUDED_DIRS
