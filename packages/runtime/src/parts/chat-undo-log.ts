// The undo log of an app that applies write and shell actions after a yes: one flat entry per applied action, kept as
// `<dir>/<id>.json` (Chat's `.undo-log/` shape, byte for byte), newest `retain` kept. Records what was there before a write, builds the
// entry of a command from its before/after workspace snapshots, and hands the revert plan of an entry. No Node import: the backend is
// injected. Shared part (parts.chat_undo_log); the entry shapes, the cap and the folder name are options of the app.
import type { FsBackend } from '../memory/fs-backend'
import type { ChangeLogStore, LogRecord } from './change-log'
import { chatUndoCodec } from './change-log-chat-format'
import { fileLogStore } from './change-log-files'
import { diffSnapshots, looksBinary, revertPlanOf, shellUndoOutcome, type RevertPlan, type WorkspaceSnapshot } from './file-changes'

export type UndoLogEntry =
  | { id: string; appliedActionId: string; kind: 'write'; path: string; previousContent: string | null; appliedAt: string; undoable: true }
  | { id: string; appliedActionId: string; kind: 'write'; path: string; appliedAt: string; undoable: false; reason: string }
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
      /** Paths the diff saw change but could not capture (excluded folder, binary, too large). Non-empty still means undoable for the paths that were captured; only a truncated tree walk makes the entry not undoable. */
      unsnapshottableChanges: string[]
    }
  | { id: string; appliedActionId: string; kind: 'shell'; command: string; appliedAt: string; undoable: false; reason: string }

export type SnapshotBeforeWriteResult = { previousContent: string | null; undoable: true } | { previousContent?: undefined; undoable: false; reason: string }

/** What one undo entry restores or removes. */
export type { RevertPlan }

/** The diff of two workspace snapshots as an undo entry stores it: only what to restore (no new content). */
export interface UndoWorkspaceDiff {
  added: string[]
  modified: { path: string; previousContent: string }[]
  deleted: { path: string; previousContent: string }[]
  unsnapshottableChanges: string[]
}

/** One shared cap across every entry kind. */
export const UNDO_LOG_MAX_ENTRIES = 20

const SAFE_ID = /^[A-Za-z0-9_-]+$/

export interface ChatUndoLogOptions {
  /** Folder under the workspace root (default `.undo-log`). */
  dirName?: string
  /** How many entries are kept (default 20). */
  retain?: number
  /** New entries are written as format version 2 while this says so (default: version 1). Reading never depends on it. */
  versionTwo?: () => boolean
  newId?: () => string
  now?: () => Date
}

export interface ChatUndoLog {
  /** Persist an entry, then prune the oldest beyond the cap. Throws on an unsafe id. */
  record(backend: FsBackend, workspaceRoot: string, entry: UndoLogEntry): Promise<void>
  load(backend: FsBackend, workspaceRoot: string, id: string): Promise<UndoLogEntry | undefined>
  /** Newest first by `appliedAt`; a corrupt entry is skipped. */
  list(backend: FsBackend, workspaceRoot: string): Promise<UndoLogEntry[]>
  remove(backend: FsBackend, workspaceRoot: string, id: string): Promise<void>
  /** What a write target holds now, for a later restore. A read error other than "no such file" propagates. */
  snapshotBeforeWrite(backend: FsBackend, workspaceRoot: string, path: string): Promise<SnapshotBeforeWriteResult>
  /** The entry of a completed command. Only a truncated walk makes it not undoable. */
  buildShellEntry(appliedActionId: string, command: string, before: WorkspaceSnapshot, after: WorkspaceSnapshot): UndoLogEntry
  /** Undefined when the entry is not undoable. */
  revertPlan(entry: UndoLogEntry): RevertPlan | undefined
}

export function createChatUndoLog(options: ChatUndoLogOptions = {}): ChatUndoLog {
  const dirName = options.dirName ?? '.undo-log'
  const codec = chatUndoCodec()
  const codecV2 = chatUndoCodec({ formatVersion: 2 })
  const store = (backend: FsBackend, root: string, c: typeof codec = codec): ChangeLogStore => fileLogStore(backend, `${root}/${dirName}`, { retain: options.retain ?? UNDO_LOG_MAX_ENTRIES, ...c })
  const entryOf = (record: LogRecord<unknown>): UndoLogEntry => codec.encode(record) as UndoLogEntry
  return {
    async record(backend, root, entry) {
      if (!SAFE_ID.test(entry.id)) throw new Error(`Invalid undo-log entry id "${entry.id}"`)
      const record = codec.decode(entry)
      if (!record) throw new Error(`Undo-log entry "${entry.id}" has no stored shape`)
      await store(backend, root, options.versionTwo?.() ? codecV2 : codec).put(record)
    },
    async load(backend, root, id) {
      if (!SAFE_ID.test(id)) return undefined
      const record = await store(backend, root).get(id)
      return record && entryOf(record)
    },
    async list(backend, root) {
      const entries = (await store(backend, root).list()).map(entryOf)
      entries.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt))
      return entries
    },
    async remove(backend, root, id) {
      if (SAFE_ID.test(id)) await store(backend, root).remove(id)
    },
    async snapshotBeforeWrite(backend, _root, path) {
      const existing = await backend.readTextFile(path)
      if (existing === undefined) return { previousContent: null, undoable: true }
      if (looksBinary(existing)) return { undoable: false, reason: 'existing file is binary, cannot capture its prior content' }
      return { previousContent: existing, undoable: true }
    },
    buildShellEntry(appliedActionId, command, before, after) {
      const base = { id: (options.newId ?? (() => crypto.randomUUID()))(), appliedActionId, kind: 'shell' as const, command, appliedAt: (options.now?.() ?? new Date()).toISOString() }
      return { ...base, ...shellUndoOutcome(before, after) }
    },
    revertPlan: (entry) => revertPlanOf(entry),
  }
}

/** The shared diff without its `newContent` field: an undo entry stores only what to restore. */
export function undoWorkspaceDiff(before: WorkspaceSnapshot, after: WorkspaceSnapshot): UndoWorkspaceDiff {
  const diff = diffSnapshots(before, after)
  return { ...diff, modified: diff.modified.map(({ path, previousContent }) => ({ path, previousContent })) }
}
