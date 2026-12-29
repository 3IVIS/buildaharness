/** Change, log and undo (`@buildaharness/runtime/changes`). Browser-safe. */
export { createChangeLog, adapterLogStore, undoKind } from './parts/change-log'
export { fileLogStore } from './parts/change-log-files'
export type { FileLogOptions } from './parts/change-log-files'
export { chatUndoCodec } from './parts/change-log-chat-format'
export type { ChatUndoCodecOptions } from './parts/change-log-chat-format'
export type { Subject, ChangeEntry, LogRecord, ChangeLogStore, ChangeLog, ChangePreview, ChangeResult, UndoPreview, UndoOutcome, UndoRefusal } from './parts/change-log'
export { fileSubject, workspaceSnapshot, diffSnapshots, snapshotEntries, shellUndoOutcome, revertPlanOf, looksBinary, SNAPSHOT_MAX_FILE_BYTES, SNAPSHOT_MAX_FILES, SNAPSHOT_EXCLUDED_DIRS, SNAPSHOT_EXCLUDED_MAX_ENTRIES } from './parts/file-changes'
export type { WorkspaceSnapshot, WorkspaceDiff, ShellUndoOutcome, RevertPlan, RevertibleEntry } from './parts/file-changes'
