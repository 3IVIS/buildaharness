import type { FsBackend } from '@buildaharness/runtime'
import {
  looksBinary,
  workspaceSnapshot,
  diffSnapshots as sharedDiffSnapshots,
  SNAPSHOT_MAX_FILE_BYTES,
  SNAPSHOT_MAX_FILES,
  SNAPSHOT_EXCLUDED_DIRS,
  type WorkspaceSnapshot,
} from '@buildaharness/runtime/changes'

/*
 * Share-or-keep (owner rule, 2026-11-30): the workspace walk, the before/after diff, the binary check and the
 * path guard are the same job as the shared parts in `@buildaharness/runtime/changes` (`file-changes.ts`,
 * `workspace-path.ts`), which this file used to copy, so they are SHARED and re-exported here under the old
 * names. KEPT in Chat: the `.undo-log/` entry shapes, the cap of 20, `buildRevertPlan` and the staged 'revert'
 * kind, because they are on-disk formats read by the MCP server and by existing sessions (pinned by `stored-formats.test.ts`).
 * The shared `createChangeLog` records `{actionId, kind, label, at, status, entries[{id,before,after}], notUndoable}` through a
 * Subject and checks each item has not changed since; the `.undo-log` entries are flat per-kind records with no such check, so
 * moving would change stored data and what undo promises (2026-12-02). Behaviour is the same
 * except two supersets that come with the shared part: a NUL byte also counts as binary, and `.changes` is also
 * an excluded directory.
 */

// T3 will add a 'revert'-kind variant (one-shot, never itself logged) to this union — out of
// scope here.
export type UndoLogEntry =
  | {
      id: string
      appliedActionId: string
      kind: 'write'
      path: string
      previousContent: string | null
      appliedAt: string
      undoable: true
    }
  | {
      id: string
      appliedActionId: string
      kind: 'write'
      path: string
      appliedAt: string
      undoable: false
      reason: string
    }
  | {
      id: string
      appliedActionId: string
      kind: 'shell'
      command: string
      appliedAt: string
      undoable: true
      added: string[]
      modified: { path: string; previousContent: string }[]
      deleted: { path: string; previousContent: string }[]
      // Paths the diff saw change but couldn't capture (excluded dir, binary, oversized) —
      // surfaced so a revert says "incomplete" instead of looking whole. Non-empty here still
      // means undoable: true for the paths that WERE captured; see buildShellUndoLogEntry's doc
      // comment for why only a truncated tree walk (the ceiling), not this, escalates to false.
      unsnapshottableChanges: string[]
    }
  | {
      id: string
      appliedActionId: string
      kind: 'shell'
      command: string
      appliedAt: string
      undoable: false
      reason: string
    }

export type SnapshotBeforeWriteResult =
  | { previousContent: string | null; undoable: true }
  | { previousContent?: undefined; undoable: false; reason: string }

/**
 * Reads a write_file target's current content before it gets overwritten, so an undo-log entry
 * can later restore it. `path` must already be resolved/verified against the workspace root by
 * the caller (file-tools.ts's applyPendingAction) — this does no path validation of its own.
 * `workspaceRoot` is accepted for signature parity with T2's snapshotWorkspaceTree, which does
 * need it for a recursive walk; a single-file read has no use for it.
 *
 * A read error other than "file doesn't exist" (FsBackend.readTextFile resolves `undefined` only
 * for that case) is intentionally left to propagate rather than caught here, so a genuine I/O
 * failure surfaces as a failed approval instead of silently producing a wrong/empty snapshot.
 */
export async function snapshotBeforeWrite(
  backend: FsBackend,
  workspaceRoot: string,
  path: string,
): Promise<SnapshotBeforeWriteResult> {
  void workspaceRoot
  const existing = await backend.readTextFile(path)
  if (existing === undefined) return { previousContent: null, undoable: true }
  if (looksBinary(existing)) {
    return { undoable: false, reason: 'existing file is binary, cannot capture its prior content' }
  }
  return { previousContent: existing, undoable: true }
}

const UNDO_LOG_DIR = '.undo-log'

/** One shared cap across every entry kind (write, and later shell/revert) — not a per-kind cap. */
export const UNDO_LOG_MAX_ENTRIES = 20

function undoLogDir(workspaceRoot: string): string {
  return `${workspaceRoot}/${UNDO_LOG_DIR}`
}

/** Undo-log ids are UUIDs minted by this module; `/undo-action <id>` passes user text, so anything that could climb out of `.undo-log/` is rejected. */
function isSafeUndoLogId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id)
}

function undoLogPath(workspaceRoot: string, id: string): string {
  if (!isSafeUndoLogId(id)) throw new Error(`Invalid undo-log entry id "${id}"`)
  return `${undoLogDir(workspaceRoot)}/${id}.json`
}

/**
 * Persists an undo-log entry, then prunes the oldest entries once UNDO_LOG_MAX_ENTRIES is
 * exceeded — mirrors the "cap it, don't let it grow forever" convention already used elsewhere
 * in this package (e.g. the batch-budget plan's ABSOLUTE_TURN_CEILING).
 */
export async function recordUndoLogEntry(backend: FsBackend, workspaceRoot: string, entry: UndoLogEntry): Promise<void> {
  await backend.mkdir(undoLogDir(workspaceRoot))
  await backend.writeTextFile(undoLogPath(workspaceRoot, entry.id), JSON.stringify(entry))
  await pruneUndoLog(backend, workspaceRoot)
}

export async function loadUndoLogEntry(backend: FsBackend, workspaceRoot: string, id: string): Promise<UndoLogEntry | undefined> {
  if (!isSafeUndoLogId(id)) return undefined
  const raw = await backend.readTextFile(undoLogPath(workspaceRoot, id))
  return raw === undefined ? undefined : (JSON.parse(raw) as UndoLogEntry)
}

/** Newest first (by appliedAt) — feeds /undo-action's no-argument listing view (T3). */
export async function listUndoLogEntries(backend: FsBackend, workspaceRoot: string): Promise<UndoLogEntry[]> {
  const names = await backend.readDir(undoLogDir(workspaceRoot))
  const entries: UndoLogEntry[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const raw = await backend.readTextFile(`${undoLogDir(workspaceRoot)}/${name}`)
    if (raw === undefined) continue
    try {
      entries.push(JSON.parse(raw) as UndoLogEntry)
    } catch {
      // A corrupted entry shouldn't take down the whole listing — skip it.
    }
  }
  entries.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
  return entries
}

export async function deleteUndoLogEntry(backend: FsBackend, workspaceRoot: string, id: string): Promise<void> {
  if (!isSafeUndoLogId(id)) return
  await backend.removeFile(undoLogPath(workspaceRoot, id))
}

async function pruneUndoLog(backend: FsBackend, workspaceRoot: string): Promise<void> {
  const entries = await listUndoLogEntries(backend, workspaceRoot) // newest first
  if (entries.length <= UNDO_LOG_MAX_ENTRIES) return
  const oldest = entries.slice(UNDO_LOG_MAX_ENTRIES)
  for (const entry of oldest) {
    await deleteUndoLogEntry(backend, workspaceRoot, entry.id)
  }
}

// ── Workspace-wide snapshot + diff for run_shell_command: shared part, old names kept ──

/** Per-file cap — a file over this size is reported as skipped, never partially captured. */
export const UNDO_SNAPSHOT_MAX_FILE_BYTES = SNAPSHOT_MAX_FILE_BYTES
/** Overall file-count ceiling for one walk; hitting it truncates the whole snapshot. */
export const UNDO_SNAPSHOT_MAX_FILES = SNAPSHOT_MAX_FILES
export const UNDO_SNAPSHOT_EXCLUDED_DIRS = SNAPSHOT_EXCLUDED_DIRS

export type { WorkspaceSnapshot }
export const snapshotWorkspaceTree = workspaceSnapshot

export interface WorkspaceDiff {
  added: string[]
  modified: { path: string; previousContent: string }[]
  deleted: { path: string; previousContent: string }[]
  unsnapshottableChanges: string[]
}

/** The shared diff, without its `newContent` field: an undo-log entry stores only what to restore. */
export function diffSnapshots(before: WorkspaceSnapshot, after: WorkspaceSnapshot): WorkspaceDiff {
  const diff = sharedDiffSnapshots(before, after)
  return { ...diff, modified: diff.modified.map(({ path, previousContent }) => ({ path, previousContent })) }
}

/**
 * Builds the undo-log entry for a completed run_shell_command approval from its before/after
 * workspace snapshots (T2 step 7).
 *
 * Deviation / judgment call: step 7's prose says a non-empty `unsnapshottableChanges` escalates
 * the whole entry to `undoable: false`, but the Files tab's own type-level doc comment on the
 * `undoable: true` shell variant says the opposite ("non-empty here still means undoable: true
 * for the paths that WERE captured"), and the Test Plan tab's cases for node_modules-only and
 * binary-file changes describe the command "executing normally" with the change merely
 * "reported in unsnapshottableChanges" — neither test expects undoable: false for those cases.
 * Following the type comment and the Test Plan tab (the more precise, mutually-consistent
 * sources) over the summary prose: only a *truncated* tree walk — meaning the before/after
 * picture itself is unreliable, not just a subset of paths within it — escalates to
 * `undoable: false`. A non-empty `unsnapshottableChanges` on an otherwise-complete walk keeps
 * `undoable: true`, offering a partial revert for the paths that were captured, with the
 * incompleteness surfaced on the entry for a later /undo-action to warn about (T3).
 */
export function buildShellUndoLogEntry(
  appliedActionId: string,
  command: string,
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
): UndoLogEntry {
  const base = {
    id: crypto.randomUUID(),
    appliedActionId,
    kind: 'shell' as const,
    command,
    appliedAt: new Date().toISOString(),
  }
  if (before.truncated || after.truncated) {
    return {
      ...base,
      undoable: false,
      reason: before.truncationReason ?? after.truncationReason ?? 'workspace too large to snapshot',
    }
  }
  const diff = diffSnapshots(before, after)
  return { ...base, undoable: true, ...diff }
}

// ── Revert plan (T3) ────────────────────────────────────────────────────────────────────

/**
 * The concrete filesystem operations a revert needs to perform, derived from one undo-log
 * entry: every path in `restore` gets its `content` written back; every path in `remove` gets
 * deleted (it didn't exist, or wasn't created, before the original action ran). Kept as its own
 * plain-data shape (rather than handing the raw UndoLogEntry to applyPendingAction) so the
 * staged `kind: 'revert'` PendingActionPayload carries exactly what it needs to apply, the same
 * way `kind: 'write'`/`kind: 'shell'` already carry their own complete, self-sufficient payload.
 */
export interface RevertPlan {
  restore: { path: string; content: string }[]
  remove: string[]
}

/** `undefined` when `entry.undoable` is false — an undoable:false entry has nothing to revert. */
export function buildRevertPlan(entry: UndoLogEntry): RevertPlan | undefined {
  if (!entry.undoable) return undefined
  if (entry.kind === 'write') {
    if (entry.previousContent === null) return { restore: [], remove: [entry.path] }
    return { restore: [{ path: entry.path, content: entry.previousContent }], remove: [] }
  }
  return {
    restore: [...entry.modified, ...entry.deleted].map((e) => ({ path: e.path, content: e.previousContent })),
    remove: [...entry.added],
  }
}
