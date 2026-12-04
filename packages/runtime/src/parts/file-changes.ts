// Files of a workspace as things that can be changed, logged and undone. Browser-safe: all I/O goes through FsBackend.
import type { FsBackend } from '../memory/fs-backend'
import type { ChangeEntry, Subject } from './change-log'
import { assertRealPathInWorkspace, resolveInWorkspace } from './workspace-path'

/** Text I/O only: a binary file read as text and written back would be corrupted, so U+FFFD or a NUL byte marks content that is not captured. */
export const looksBinary = (content: string): boolean => content.includes('\uFFFD') || content.includes('\u0000')

/** One file per id (relative to the root, or absolute inside it); the state is its text. */
export function fileSubject(fs: FsBackend, root: string): Subject<string> {
  const inside = async (path: string): Promise<string> => {
    const resolved = resolveInWorkspace(root, path)
    await assertRealPathInWorkspace(fs, root, resolved)
    return resolved
  }
  return {
    async read(id) {
      const content = await fs.readTextFile(await inside(id))
      if (content !== undefined && looksBinary(content)) throw new Error(`${id} is not a text file: its content cannot be captured`)
      return content ?? null
    },
    async write(changes) {
      const out: { id: string; error?: string }[] = []
      for (const { id, to } of changes) {
        try {
          const path = await inside(id)
          if (to === null) await fs.removeFile(path)
          else {
            await fs.mkdir(path.slice(0, path.lastIndexOf('/')) || '/')
            await fs.writeTextFile(path, to)
          }
          out.push({ id })
        } catch (e) {
          out.push({ id, error: e instanceof Error ? e.message : String(e) })
        }
      }
      return out
    },
    same: (a, b) => a === b,
  }
}

/** Per-file cap — a file over this size is reported as skipped, never partially captured. */
export const SNAPSHOT_MAX_FILE_BYTES = 1_000_000

/** Overall file-count ceiling for one walk — hitting it truncates the whole snapshot (see
 * WorkspaceSnapshot.truncated), not just the files past the ceiling, since a walk that stops
 * partway through gives no reliable picture of "everything else is unchanged" either. */
export const SNAPSHOT_MAX_FILES = 2000

/**
 * Directory names skipped by default during a workspace walk — this feature's own bookkeeping
 * plus conventionally-heavy, rarely-hand-edited directories. Without this, a walk would blow
 * SNAPSHOT_MAX_FILES on node_modules/ alone for any real npm-monorepo workspace.
 */
export const SNAPSHOT_EXCLUDED_DIRS = [
  '.pending-actions',
  '.undo-log',
  '.changes',
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'target',
  'venv',
  '__pycache__',
]

export interface WorkspaceSnapshot {
  files: Map<string, string>
  skipped: { path: string; reason: string; size?: number }[]
  truncated: boolean
  truncationReason?: string
  /**
   * A cheap, non-recursive immediate-child-name listing taken once per
   * excluded directory encountered, keyed by that directory's path. Excluded directories are
   * never walked into (that's the whole point — see SNAPSHOT_EXCLUDED_DIRS's doc comment),
   * so there is no per-file record of their contents to diff. This one-level signature is the
   * cheapest available signal that lets diffSnapshots notice "something was added to or removed
   * from node_modules/ directly" without paying to walk its full subtree. It's necessarily
   * best-effort — a content-only change to a file already inside an excluded directory, or a
   * change nested more than one level deep inside it, isn't detected by this signature alone.
   */
  excludedDirSignatures: Map<string, string>
}

/** A pattern with more wildcards than this is dropped: `*a*a*a*…b` compiles to a regex that backtracks catastrophically, and the .gitignore may come from an untrusted checkout. */
const MAX_GITIGNORE_WILDCARDS = 4

function gitignoreLineToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/\*{2,}/g, '*')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`)
}

/**
 * Best-effort, line-based only — not a full gitignore-spec implementation (no negation, no
 * directory-only `/` trailing-slash distinction, no path-anchored `/leading/slash` patterns).
 * Matched against a bare file/directory *name*, not a full relative path, which is enough to
 * extend a project's own "don't track this" boundary to "don't snapshot this either" for the
 * common case (a name or glob per line) without building a real gitignore matcher.
 */
function parseGitignore(content: string): RegExp[] {
  return content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('!'))
    .map((line) => line.replace(/^\/+/, '').replace(/\/+$/, ''))
    .filter((line) => line.length > 0)
    .filter((line) => (line.match(/[*?]/g)?.length ?? 0) <= MAX_GITIGNORE_WILDCARDS)
    .map(gitignoreLineToRegex)
}

function matchesGitignore(name: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(name))
}

interface WalkState {
  snapshot: WorkspaceSnapshot
  gitignorePatterns: RegExp[]
  fileCount: number
  /** Canonical workspace root, when the backend can resolve symlinks — entries resolving outside it are never read. */
  realRoot?: string
  backend: FsBackend
}

async function walk(backend: FsBackend, dir: string, state: WalkState): Promise<void> {
  if (state.snapshot.truncated) return
  const names = await backend.readDir(dir)
  for (const name of names) {
    if (state.snapshot.truncated) return
    const path = `${dir}/${name}`
    let info: { isDirectory: boolean; size: number } | undefined
    // backend.stat follows symlinks, so without this a link inside the workspace pointing outside it
    // would have its target's files read and copied into the undo log (and a link loop would be
    // walked until ELOOP). Anything that resolves outside the workspace is skipped, never read.
    if (state.realRoot !== undefined && state.backend.realpath) {
      try {
        const real = await state.backend.realpath(path)
        if (real !== state.realRoot && !real.startsWith(`${state.realRoot}/`)) {
          state.snapshot.skipped.push({ path, reason: 'symlink resolving outside the workspace' })
          continue
        }
      } catch {
        state.snapshot.skipped.push({ path, reason: 'could not resolve this path' })
        continue
      }
    }
    try {
      // backend.stat is asserted present by the caller (snapshotWorkspaceTree bails out before
      // ever calling walk() if it's missing) — the non-null assertion here just avoids repeating
      // that check on every recursion.
      info = await backend.stat!(path)
    } catch {
      // A stat failure mid-walk (permissions, a race with something else touching the tree)
      // must not take down the whole shell command — same "never a reason an approved action
      // silently fails" guardrail as the ceiling/size caps below. Record and move on.
      state.snapshot.skipped.push({ path, reason: 'could not stat this path' })
      continue
    }
    if (info === undefined) continue // vanished between readDir and stat — nothing to capture

    if (info.isDirectory) {
      const isExcludedByName = SNAPSHOT_EXCLUDED_DIRS.includes(name)
      const isExcludedByGitignore = matchesGitignore(name, state.gitignorePatterns)
      if (isExcludedByName || isExcludedByGitignore) {
        const children = await backend.readDir(path)
        state.snapshot.excludedDirSignatures.set(path, [...children].sort().join('\n'))
        state.snapshot.skipped.push({
          path,
          reason: isExcludedByName ? `inside default-excluded directory "${name}"` : 'directory matches .gitignore',
        })
        continue
      }
      await walk(backend, path, state)
      continue
    }

    if (state.fileCount >= SNAPSHOT_MAX_FILES) {
      state.snapshot.truncated = true
      state.snapshot.truncationReason = `workspace has more than ${SNAPSHOT_MAX_FILES} files, too large to snapshot fully`
      return
    }
    state.fileCount++

    if (matchesGitignore(name, state.gitignorePatterns)) {
      state.snapshot.skipped.push({ path, reason: 'matches .gitignore', size: info.size })
      continue
    }
    if (info.size > SNAPSHOT_MAX_FILE_BYTES) {
      state.snapshot.skipped.push({ path, reason: `exceeds the ${SNAPSHOT_MAX_FILE_BYTES}-byte snapshot size cap`, size: info.size })
      continue
    }

    let content: string | undefined
    try {
      content = await backend.readTextFile(path)
    } catch {
      state.snapshot.skipped.push({ path, reason: 'could not read this file', size: info.size })
      continue
    }
    if (content === undefined) continue // vanished between stat and read
    if (looksBinary(content)) {
      state.snapshot.skipped.push({ path, reason: 'binary file, cannot capture safely', size: info.size })
      continue
    }
    state.snapshot.files.set(path, content)
  }
}

/**
 * Recursively snapshots every text file under `workspaceRoot`, for diffing before/after a
 * shell command, since a shell command has no single known target path
 * the way write_file does. Skips default-excluded directories, oversized files, and binary
 * files (see the exported constants above) rather than either blowing past a sane cost ceiling
 * or silently corrupting a binary file via a lossy UTF-8 round-trip.
 *
 * Requires `backend.stat` (optional on FsBackend — only backends doing a recursive walk need
 * it). A backend without it can't distinguish a file from a directory, so this returns
 * immediately with `truncated: true` rather than attempting an unreliable walk.
 */
export async function workspaceSnapshot(backend: FsBackend, workspaceRoot: string): Promise<WorkspaceSnapshot> {
  const snapshot: WorkspaceSnapshot = { files: new Map(), skipped: [], truncated: false, excludedDirSignatures: new Map() }
  if (!backend.stat) {
    return { ...snapshot, truncated: true, truncationReason: 'this backend does not support recursive directory snapshotting' }
  }

  let gitignorePatterns: RegExp[] = []
  try {
    const gitignoreRaw = await backend.readTextFile(`${workspaceRoot}/.gitignore`)
    if (gitignoreRaw !== undefined) gitignorePatterns = parseGitignore(gitignoreRaw)
  } catch {
    // Best-effort only (see parseGitignore's doc comment) — an unreadable .gitignore just means
    // no extra patterns, not a reason to fail the whole snapshot.
  }

  let realRoot: string | undefined
  if (backend.realpath) {
    try {
      realRoot = await backend.realpath(workspaceRoot)
    } catch {
      realRoot = undefined
    }
  }
  await walk(backend, workspaceRoot, { snapshot, gitignorePatterns, fileCount: 0, realRoot, backend })
  return snapshot
}

export interface WorkspaceDiff {
  added: string[]
  /** `newContent` is absent when the file is no longer capturable. */
  modified: { path: string; previousContent: string; newContent?: string }[]
  deleted: { path: string; previousContent: string }[]
  unsnapshottableChanges: string[]
}

/**
 * Diffs two workspace snapshots taken before/after a shell command ran. Only the actual diff is
 * meant to be logged, not two full tree copies.
 */
export function diffSnapshots(before: WorkspaceSnapshot, after: WorkspaceSnapshot): WorkspaceDiff {
  const added: string[] = []
  const modified: WorkspaceDiff['modified'] = []
  const deleted: { path: string; previousContent: string }[] = []
  const unsnapshottableChanges = new Set<string>()

  for (const [path, afterContent] of after.files) {
    const beforeContent = before.files.get(path)
    if (beforeContent === undefined) {
      // A path that was skipped (not captured) before but is a plain captured file now has no
      // known prior content to revert to — flag it rather than claiming it's simply "new".
      if (before.skipped.some((s) => s.path === path)) unsnapshottableChanges.add(path)
      else added.push(path)
    } else if (beforeContent !== afterContent) {
      modified.push({ path, previousContent: beforeContent, newContent: afterContent })
    }
  }

  for (const [path, beforeContent] of before.files) {
    if (after.files.has(path)) continue
    // Still present but no longer capturable (grew past the size cap, turned binary) — the
    // prior content is still known, so this is a recoverable "modified", not a loss.
    if (after.skipped.some((s) => s.path === path)) modified.push({ path, previousContent: beforeContent })
    else deleted.push({ path, previousContent: beforeContent })
  }

  const beforeSkippedByPath = new Map(before.skipped.map((s) => [s.path, s]))
  const afterSkippedByPath = new Map(after.skipped.map((s) => [s.path, s]))
  for (const [path, afterSkip] of afterSkippedByPath) {
    const beforeSkip = beforeSkippedByPath.get(path)
    if (!beforeSkip || beforeSkip.size !== afterSkip.size) unsnapshottableChanges.add(path)
  }
  for (const [path] of beforeSkippedByPath) {
    if (!afterSkippedByPath.has(path) && !after.files.has(path)) unsnapshottableChanges.add(path)
  }

  for (const [dirPath, afterSignature] of after.excludedDirSignatures) {
    if (before.excludedDirSignatures.get(dirPath) !== afterSignature) unsnapshottableChanges.add(dirPath)
  }

  return { added, modified, deleted, unsnapshottableChanges: [...unsnapshottableChanges] }
}

/** What a command changed, ready for `changeLog.record(entries, label, notUndoable)`. */
export function snapshotEntries(before: WorkspaceSnapshot, after: WorkspaceSnapshot): {
  entries: ChangeEntry<string>[]
  notUndoable: { id: string; reason: string }[]
} {
  // A truncated walk makes the whole picture unreliable, so nothing from it is offered for undo.
  if (before.truncated || after.truncated) {
    return { entries: [], notUndoable: [{ id: '.', reason: before.truncationReason ?? after.truncationReason ?? 'workspace too large to snapshot' }] }
  }
  const diff = diffSnapshots(before, after)
  return {
    entries: [
      ...diff.added.map((id) => ({ id, before: null, after: after.files.get(id)! })),
      ...diff.modified.map((m) => (m.newContent === undefined
        ? { id: m.path, before: m.previousContent, after: null, unchecked: true }
        : { id: m.path, before: m.previousContent, after: m.newContent })),
      ...diff.deleted.map((d) => ({ id: d.path, before: d.previousContent, after: null })),
    ],
    notUndoable: diff.unsnapshottableChanges.map((id) => ({ id, reason: 'changed, but its prior content was not captured' })),
  }
}

/** What a shell command's before/after snapshots say about undoing it: nothing to revert (a truncated walk makes the picture unreliable), or what to put back. */
export type ShellUndoOutcome =
  | { undoable: false; reason: string }
  | { undoable: true; added: string[]; modified: { path: string; previousContent: string }[]; deleted: { path: string; previousContent: string }[]; unsnapshottableChanges: string[] }

/**
 * The undoable part of an undo-log entry for a completed command, from its before/after snapshots. Only a *truncated* walk makes it
 * not undoable; a complete walk with some paths it could not capture stays undoable for the paths that were captured, with those listed in
 * `unsnapshottableChanges` so a later revert can say it is incomplete. The diff keeps only what is needed to restore (no new content).
 */
export function shellUndoOutcome(before: WorkspaceSnapshot, after: WorkspaceSnapshot): ShellUndoOutcome {
  if (before.truncated || after.truncated) {
    return { undoable: false, reason: before.truncationReason ?? after.truncationReason ?? 'workspace too large to snapshot' }
  }
  const diff = diffSnapshots(before, after)
  return { undoable: true, ...diff, modified: diff.modified.map(({ path, previousContent }) => ({ path, previousContent })) }
}

/** The operations a revert performs, derived from one flat undo-log entry. */
export interface RevertPlan {
  restore: { path: string; content: string }[]
  remove: string[]
}

/** The flat entry shapes `revertPlanOf` reads. */
export type RevertibleEntry =
  | { undoable: false }
  | { undoable: true; kind: 'write'; path: string; previousContent: string | null }
  | { undoable: true; kind: 'shell'; added: readonly string[]; modified: readonly { path: string; previousContent: string }[]; deleted: readonly { path: string; previousContent: string }[] }

/** Undefined when the entry is not undoable. A write restores its previous content, or removes the file when there was none; a command restores what it changed or deleted and removes what it added. */
export function revertPlanOf(entry: RevertibleEntry): RevertPlan | undefined {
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
