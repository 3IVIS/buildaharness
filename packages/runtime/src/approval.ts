/** Approval bound to what was shown (`@buildaharness/runtime/approval`). Browser-safe. */
export { createApprovals, memoryStore, NotAppliedError, MAYBE_APPLIED_WARNING } from './parts/approval'
export type { Shown, Pending, ActionKind, ApplyContext, PendingStore, ApproveResult, Approvals } from './parts/approval'
export { fileStore } from './parts/approval-file-store'
export type { FileStoreOptions } from './parts/approval-file-store'
export { fileWriteKind, shellKind } from './parts/approval-kinds'
export type { FileWritePayload, FileWriteResult, ShellPayload, ShellExecutionResult } from './parts/approval-kinds'
export { resolveInWorkspace, assertRealPathInWorkspace, PathOutsideWorkspaceError } from './parts/workspace-path'
