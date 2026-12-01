import type { FsBackend, ToolDefinition } from '@buildaharness/runtime'
import { requireStringArg } from '@buildaharness/runtime/tool-args'
import type { EmailMessage, SendEmail, SendEmailResult } from './email.js'
import {
  snapshotBeforeWrite,
  snapshotWorkspaceTree,
  buildShellUndoLogEntry,
  recordUndoLogEntry,
  deleteUndoLogEntry,
  type UndoLogEntry,
} from './action-snapshot.js'

/**
 * Thrown by resolveInWorkspace/assertRealPathInWorkspace instead of returning
 * a falsy value, so callers can't accidentally proceed past a rejected path.
 */
export class PathOutsideWorkspaceError extends Error {
  constructor(public readonly requestedPath: string) {
    super(`Path "${requestedPath}" resolves outside the workspace root.`)
    this.name = 'PathOutsideWorkspaceError'
  }
}

/**
 * Splits on both `/` and `\`, and recognizes a Windows drive-letter prefix (`C:\` / `C:/`) as
 * absolute alongside a leading `/` — a real Windows desktop deployment can hand this a
 * backslash-style workspaceRoot/requestedPath. This isn't cosmetic: the original `/`-only split
 * treated an entire backslash-joined string (e.g. `..\..\..\Windows\System32`) as one opaque,
 * un-poppable segment, so a Windows-style `..` traversal was never recognized as `..` here even
 * though the real OS-aware fs backend downstream *would* resolve it — resolveInWorkspace's
 * startsWith(root + '/') containment check passed on a request that actually landed far outside
 * workspaceRoot. Output is always forward-slash-joined (a bare drive-letter prefix kept as-is);
 * every fs backend in use here (Node's, and Tauri's std::fs) accepts '/' as a separator on
 * Windows too, so there's no need to preserve '\' past this point.
 */
function normalizePath(path: string): string {
  const driveMatch = /^([A-Za-z]:)[\\/]/.exec(path)
  const absolute = driveMatch !== null || path.startsWith('/') || path.startsWith('\\')
  const prefix = driveMatch ? driveMatch[1] : ''
  const rest = driveMatch ? path.slice(driveMatch[0].length) : path
  const segments: string[] = []
  for (const part of rest.split(/[\\/]/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
      else if (!absolute) segments.push('..')
      // else: '..' past an absolute root is a no-op, matching real filesystem semantics
    } else {
      segments.push(part)
    }
  }
  return prefix + (absolute ? '/' : '') + segments.join('/')
}

/**
 * Resolves `requestedPath` against `workspaceRoot` and rejects anything that
 * escapes it (`../` traversal, or an absolute path outside the root). Purely
 * string-based — no real filesystem access, no node:path — so this module has
 * no environment-specific dependency and stays safe to import from assistant.ts,
 * which is bundled into both the Node CLI and the browser (chat-ui) builds.
 *
 * This alone cannot catch a symlink *inside* the workspace that points outside
 * it; see assertRealPathInWorkspace for that (needs real I/O via FsBackend).
 */
export function resolveInWorkspace(workspaceRoot: string, requestedPath: string): string {
  const root = normalizePath(workspaceRoot)
  // A Windows-style absolute requestedPath (drive-letter or leading '\') must also be treated as
  // absolute here, not silently nested under root as a literal segment — same reasoning as
  // normalizePath's own absolute detection just above.
  const requestedIsAbsolute = /^[A-Za-z]:[\\/]/.test(requestedPath) || requestedPath.startsWith('/') || requestedPath.startsWith('\\')
  const combined = requestedIsAbsolute ? requestedPath : `${root}/${requestedPath}`
  const resolved = normalizePath(combined)
  if (resolved !== root && !resolved.startsWith(`${root}/`)) {
    throw new PathOutsideWorkspaceError(requestedPath)
  }
  return resolved
}

async function realpathOfNearestExistingAncestor(backend: FsBackend, path: string): Promise<string> {
  if (!backend.realpath) return path
  try {
    return await backend.realpath(path)
  } catch {
    const parent = path.slice(0, path.lastIndexOf('/')) || '/'
    if (parent === path) return path
    // Something is there but cannot be followed (a link to a missing target): where it leads is unknown, so refuse.
    const entries = await backend.readDir(parent).catch((): string[] => [])
    if (entries.includes(path.slice(path.lastIndexOf('/') + 1))) throw new PathOutsideWorkspaceError(path)
    const realParent = await realpathOfNearestExistingAncestor(backend, parent)
    return `${realParent}${path.slice(parent.length)}`
  }
}

/**
 * Defense in depth beyond resolveInWorkspace's string-prefix check: resolves
 * symlinks (via the injected backend's optional `realpath`) on the nearest
 * existing ancestor of `resolvedPath` and re-verifies it's still under the
 * workspace root's real path. A no-op (best-effort only) if the backend
 * doesn't implement `realpath`.
 */
export async function assertRealPathInWorkspace(backend: FsBackend, workspaceRoot: string, resolvedPath: string): Promise<void> {
  if (!backend.realpath) return

  const realRoot = await backend.realpath(workspaceRoot).catch(() => workspaceRoot)
  const realTarget = await realpathOfNearestExistingAncestor(backend, resolvedPath)

  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}/`)) {
    throw new PathOutsideWorkspaceError(resolvedPath)
  }
}

async function resolveAndVerify(ctx: FileToolsContext, requestedPath: string): Promise<string> {
  const resolved = resolveInWorkspace(ctx.workspaceRoot, requestedPath)
  await assertRealPathInWorkspace(ctx.backend, ctx.workspaceRoot, resolved)
  return resolved
}

/**
 * Reads a file's current on-disk content for building a diff preview against a proposed write
 * (see diff-format.ts's formatWriteDiff) — `undefined` if the file doesn't exist yet, the same
 * "nothing to diff against" signal `applyPendingAction`'s own `previousContent` uses.
 */
export async function readCurrentFileContent(backend: FsBackend, workspaceRoot: string, requestedPath: string): Promise<string | undefined> {
  const resolved = resolveInWorkspace(workspaceRoot, requestedPath)
  await assertRealPathInWorkspace(backend, workspaceRoot, resolved)
  return backend.readTextFile(resolved)
}

/** A workspace file path in one comparable form: relative to the workspace root, no leading "./" or "/". Absolute paths inside the workspace and relative ones name the same file. */
export function workspaceRelative(workspaceRoot: string, requestedPath: string): string {
  const root = workspaceRoot.replace(/\/+$/, '')
  let p = requestedPath.trim()
  if (root && (p === root || p.startsWith(root + '/'))) p = p.slice(root.length)
  return p.replace(/^(\.\/|\/)+/, '').replace(/\/{2,}/g, '/')
}

export const READ_FILE_TOOL: ToolDefinition = {
  name: 'read_file',
  description:
    'Read a text file inside the sandboxed workspace directory. `path` is relative to the workspace root ' +
    '(or an absolute path that is still inside it) — any path outside the workspace is rejected.',
  input_schema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'File path to read.' } },
    required: ['path'],
  },
}

export const LIST_DIRECTORY_TOOL: ToolDefinition = {
  name: 'list_directory',
  description:
    'List file and directory names inside a directory in the sandboxed workspace, non-recursive. ' +
    '`path` is relative to the workspace root — any path outside the workspace is rejected.',
  input_schema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Directory path to list.' } },
    required: ['path'],
  },
}

export const WRITE_FILE_TOOL: ToolDefinition = {
  name: 'write_file',
  description:
    'Propose writing text content to a file inside the sandboxed workspace. This never writes immediately — ' +
    'it stages the proposal for the user to explicitly approve or decline before anything touches disk. ' +
    '`path` outside the workspace is rejected immediately, before anything is staged. Do NOT call this to check ' +
    'or verify what a file currently contains — that is a read, not a write, and re-proposing the same write ' +
    'just to answer a question about existing content forces a pointless second approval prompt. Use read_file ' +
    'for that instead (or answer directly if you already know the content from a write earlier in this ' +
    'conversation).',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path to write.' },
      content: { type: 'string', description: 'Full text content to write to the file.' },
    },
    required: ['path', 'content'],
  },
}

export const FILE_TOOLS: ToolDefinition[] = [READ_FILE_TOOL, LIST_DIRECTORY_TOOL, WRITE_FILE_TOOL]

export interface FileToolsContext {
  backend: FsBackend
  workspaceRoot: string
}

export type FileToolResult =
  | { kind: 'text'; text: string }
  | { kind: 'staged_write'; id: string; path: string; content: string }

export { requireStringArg }

/** A read that worked and found nothing there — an answer ("no such file"), not a tool fault. Typed so the turn's control plane can tell a probe from a broken tool without matching message text. */
export class ToolNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolNotFoundError'
  }
}

/** Executes one of the three file tools by name. Real I/O for read/list; write_file only stages (see T2). */
export async function executeFileTool(ctx: FileToolsContext, toolName: string, input: Record<string, unknown>): Promise<FileToolResult> {
  switch (toolName) {
    case 'read_file': {
      const resolved = await resolveAndVerify(ctx, requireStringArg(input, 'path'))
      const content = await ctx.backend.readTextFile(resolved)
      if (content === undefined) throw new ToolNotFoundError(`File not found: ${input.path as string}`)
      return { kind: 'text', text: content }
    }
    case 'list_directory': {
      const resolved = await resolveAndVerify(ctx, requireStringArg(input, 'path'))
      const names = await ctx.backend.readDir(resolved)
      return { kind: 'text', text: names.join('\n') }
    }
    case 'write_file': {
      const path = requireStringArg(input, 'path')
      let content = requireStringArg(input, 'content')
      // Validate now — a proposal for an out-of-scope path fails immediately
      // rather than getting staged for approval.
      const resolved = await resolveAndVerify(ctx, path)
      // Keep the file's end-of-file newline: model output routinely drops the last "\n", so a rewrite of a file that ended with one would
      // silently change its last line (benchmark scenario 06: a "reverted" file differed from the original by that one byte).
      const existing = await ctx.backend.readTextFile(resolved)
      if (existing !== undefined && existing.endsWith('\n') && content !== '' && !content.endsWith('\n')) content += '\n'
      const { id } = await stagePendingAction(ctx.backend, ctx.workspaceRoot, { kind: 'write', path, content })
      return { kind: 'staged_write', id, path, content }
    }
    default:
      throw new Error(`Unknown file tool: ${toolName}`)
  }
}

// ── Pending-action staging (generalized from pending-write staging, T2 of the file-tools plan) ──

export type PendingActionPayload =
  | { kind: 'write'; path: string; content: string }
  | { kind: 'shell'; command: string; cwd: string }
  /**
   * An email the model has proposed via send_email (action-tools.ts). Staged like write/shell and
   * never delivered until a human approves — see applyPendingAction's email branch, which calls the
   * injected SendEmail transport. Deliberately not in the undo-log: a sent email is one-shot and
   * irreversible, the same reason `kind: 'revert'` below writes no undo entry either.
   */
  | { kind: 'email'; to: string; subject: string; body: string; cc?: string; bcc?: string }
  /**
   * Staged by /undo-action (T3), never by the model — reverts a previously-applied write/shell
   * action back to its pre-action state. `revertedEntryId` names the undo-log entry this reverts
   * (deleted once applied — see applyPendingAction's revert branch). `restore`/`remove` are the
   * concrete filesystem operations (see action-snapshot.ts's buildRevertPlan), computed once at
   * staging time so apply doesn't need to re-derive them from a (possibly since-pruned) undo-log
   * entry.
   */
  | { kind: 'revert'; revertedEntryId: string; restore: { path: string; content: string }[]; remove: string[] }

/**
 * `nextPendingActionId` chains a second (or later) approval-gated action staged from the same
 * originating turn — e.g. the claude-cli MCP server (file-tools-mcp-server.mjs) links
 * consecutive stagePendingAction calls within one `claude -p` subprocess this way, so
 * resolvePendingAction (assistant.ts) can surface the next one as its own needs_approval instead
 * of silently dropping it once the first resolves. Absent for a standalone staged action.
 *
 * `chainedFrom` marks a record as itself being the *target* of such a chain — i.e. a preceding
 * action from the same turn was already resolved (approved-and-applied, or declined) before this
 * one was ever shown for approval. resolvePendingAction's decline branch (assistant.ts) uses this
 * to avoid claiming "nothing was written or run" when something from earlier in the same chain
 * may already have been.
 */
export type PendingActionRecord = { id: string; stagedAt: string; nextPendingActionId?: string; chainedFrom?: boolean } & PendingActionPayload

/** Result of actually running a previously staged shell command — see shell-executor.ts. */
export interface ShellExecutionResult {
  /** Combined stdout+stderr, truncated to a byte cap. */
  output: string
  exitCode: number | null
  timedOut: boolean
}

export type ApplyPendingActionResult =
  | ({ kind: 'write' } & PendingActionRecord & { previousContent?: string })
  | ({ kind: 'shell' } & PendingActionRecord & { execution: ShellExecutionResult })
  | ({ kind: 'revert' } & PendingActionRecord)
  | ({ kind: 'email' } & PendingActionRecord & { delivery: SendEmailResult })

const PENDING_ACTIONS_DIR = '.pending-actions'

function pendingActionsDir(workspaceRoot: string): string {
  return `${workspaceRoot}/${PENDING_ACTIONS_DIR}`
}

function pendingActionPath(workspaceRoot: string, id: string): string {
  // An id is only ever a UUID minted by stagePendingAction; reject anything that could climb out of
  // `.pending-actions/` (e.g. "../../x") before it is used to read or delete a file.
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid pending action id "${id}"`)
  return `${pendingActionsDir(workspaceRoot)}/${id}.json`
}

/**
 * Stages an action for later approval. `id` is a random UUID, not derived from the session — see
 * T4 of the file-tools plan.
 *
 * Structural hardening principle (the internal plan Phase 4 step 1):
 * this gate runs unconditionally on the tool call's own concrete arguments (the literal path/
 * content or command/cwd being proposed), independent of whatever risk-classifier.ts's pre-flight
 * text patterns concluded about the user's phrasing. That's deliberate — it's the same "gate on
 * the concrete tool call, not the free text" pattern Claude Code and Codex CLI use (matching
 * literal tool-call/command strings, not classifying natural-language risk). Any future
 * consequential tool (an MCP-provided send_email, a payments API, a social-posting integration)
 * must get this same unconditional stagePendingAction-style gate on its own call arguments — it
 * must not rely solely on risk-classifier.ts catching the request first, since a classifier can
 * always miss a phrasing it wasn't built to recognize.
 */
export async function stagePendingAction(
  backend: FsBackend,
  workspaceRoot: string,
  payload: PendingActionPayload,
): Promise<{ id: string }> {
  const id = crypto.randomUUID()
  const record: PendingActionRecord = { id, stagedAt: new Date().toISOString(), ...payload }
  await backend.mkdir(pendingActionsDir(workspaceRoot))
  await backend.writeTextFile(pendingActionPath(workspaceRoot, id), JSON.stringify(record))
  return { id }
}

export async function loadPendingAction(backend: FsBackend, workspaceRoot: string, id: string): Promise<PendingActionRecord | undefined> {
  const raw = await backend.readTextFile(pendingActionPath(workspaceRoot, id))
  return raw === undefined ? undefined : (JSON.parse(raw) as PendingActionRecord)
}

/**
 * Applies a previously staged action for real, then deletes its staging record. Throws if `id`
 * isn't staged. `kind: 'write'` is applied directly (pure FsBackend I/O, safe in any environment
 * this package runs in). `kind: 'shell'` requires an injected `executeShell` callback instead of
 * this module spawning a process itself — file-tools.ts has no Node dependency of its own (it's
 * bundled into the browser build via assistant.ts/index.ts), so the real child_process.spawn call
 * lives in shell-executor.ts and is only ever wired in by Node-only callers (cli.ts).
 */
export async function applyPendingAction(
  backend: FsBackend,
  workspaceRoot: string,
  id: string,
  options: {
    executeShell?: (command: string, cwd: string) => Promise<ShellExecutionResult>
    sendEmail?: SendEmail
  } = {},
): Promise<ApplyPendingActionResult> {
  const record = await loadPendingAction(backend, workspaceRoot, id)
  if (!record) throw new Error(`No pending action staged with id "${id}"`)

  if (record.kind === 'revert') {
    // Deliberately does NOT call snapshotBeforeWrite/snapshotWorkspaceTree the way the write/shell
    // branches below do — a revert is one-shot and must never itself produce a new undo-log entry
    // (T3 step 3). Applying it directly, bypassing both snapshot hooks entirely, is what keeps that
    // guarantee true structurally rather than by convention.
    for (const { path, content } of record.restore) {
      const resolved = resolveInWorkspace(workspaceRoot, path)
      await assertRealPathInWorkspace(backend, workspaceRoot, resolved)
      await backend.writeTextFile(resolved, content)
    }
    for (const path of record.remove) {
      const resolved = resolveInWorkspace(workspaceRoot, path)
      await assertRealPathInWorkspace(backend, workspaceRoot, resolved)
      await backend.removeFile(resolved)
    }
    await deleteUndoLogEntry(backend, workspaceRoot, record.revertedEntryId)
    await backend.removeFile(pendingActionPath(workspaceRoot, id))
    return record as ApplyPendingActionResult
  }

  if (record.kind === 'write') {
    // Defense in depth — the workspace root shouldn't have changed between
    // staging and approval, but don't trust that; re-validate before writing.
    const resolved = resolveInWorkspace(workspaceRoot, record.path)
    await assertRealPathInWorkspace(backend, workspaceRoot, resolved)

    // Capture what's there now, before it's gone — the only chance to ever undo this write.
    const snapshot = await snapshotBeforeWrite(backend, workspaceRoot, resolved)
    const undoEntryBase = {
      id: crypto.randomUUID(),
      appliedActionId: id,
      kind: 'write' as const,
      path: record.path,
      appliedAt: new Date().toISOString(),
    }
    const undoEntry: UndoLogEntry = snapshot.undoable
      ? { ...undoEntryBase, undoable: true, previousContent: snapshot.previousContent }
      : { ...undoEntryBase, undoable: false, reason: snapshot.reason }

    // The write itself must succeed before the undo-log entry is persisted — recording it first
    // (the previous order) meant a write that threw partway (or an external failure between
    // approval and completion) still left behind an undo-log entry claiming the write applied and
    // could be reverted, even though nothing landed on disk (found live: convE, an
    // archive/.keep write that never completed was still listed [undoable] by /undo-action).
    await backend.writeTextFile(resolved, record.content)
    // The write has landed: a failure recording its undo entry must not leave the staging record behind
    // (a second approval would re-apply the write and capture the new content as "previous").
    try {
      await recordUndoLogEntry(backend, workspaceRoot, undoEntry)
    } catch (err) {
      console.error('[undo-log] could not record the undo entry for an applied write:', err)
    }
    await backend.removeFile(pendingActionPath(workspaceRoot, id))
    // `snapshot.previousContent` is `string | null` when undoable (null meaning "new file, no
    // prior content"); collapsed to `undefined` here since both that case and !undoable (binary,
    // couldn't capture) mean the same thing to a diff: nothing to diff against.
    return {
      ...record,
      previousContent: snapshot.undoable ? (snapshot.previousContent ?? undefined) : undefined,
    } as ApplyPendingActionResult
  }

  if (record.kind === 'email') {
    // One-shot and irreversible — like the revert branch above, it deliberately writes no
    // undo-log entry. Delivery is the injected transport's job (email.ts / email-smtp.ts); this
    // module never talks to a mail server itself, the same reason the shell branch takes an
    // injected executeShell. A delivery failure propagates to the caller with the staging record
    // left in place, so an approved-but-failed send can be retried rather than silently lost.
    if (!options.sendEmail) {
      throw new Error(`Cannot apply a staged email action ("${id}") — no sendEmail transport was provided`)
    }
    const message: EmailMessage = { to: record.to, subject: record.subject, body: record.body }
    if (record.cc) message.cc = record.cc
    if (record.bcc) message.bcc = record.bcc
    const delivery = await options.sendEmail(message)
    await backend.removeFile(pendingActionPath(workspaceRoot, id))
    return { ...record, delivery }
  }

  // The record is a plain file on disk: an unknown or malformed one must never fall through to being run as a shell command.
  if (record.kind !== 'shell' || typeof record.command !== 'string' || typeof record.cwd !== 'string') {
    throw new Error(`Staged action "${id}" is not a valid pending action`)
  }
  if (!options.executeShell) {
    throw new Error(`Cannot apply a staged shell action ("${id}") — no executeShell callback was provided`)
  }
  // Same defense in depth as the write branch: the cwd was validated when the command was staged, but a
  // record is a plain file on disk, so re-validate before anything is spawned in it.
  const resolvedCwd = resolveInWorkspace(workspaceRoot, record.cwd)
  await assertRealPathInWorkspace(backend, workspaceRoot, resolvedCwd)
  // A shell command's effects aren't scoped to one known path the way a write's are — snapshot
  // the whole tree before and after, so the diff (whatever it turns out to be) can still be
  // reverted later. See action-snapshot.ts's snapshotWorkspaceTree/buildShellUndoLogEntry.
  const before = await snapshotWorkspaceTree(backend, workspaceRoot)
  const execution = await options.executeShell(record.command, resolvedCwd)
  // The command has already run: bookkeeping failures must not leave the staging record behind, or a
  // second approval would run the command again.
  try {
    const after = await snapshotWorkspaceTree(backend, workspaceRoot)
    const undoEntry = buildShellUndoLogEntry(id, record.command, before, after)
    await recordUndoLogEntry(backend, workspaceRoot, undoEntry)
  } catch (err) {
    console.error('[undo-log] could not record the undo entry for an applied shell command:', err)
  }
  await backend.removeFile(pendingActionPath(workspaceRoot, id))
  return { ...record, execution }
}

/** Deletes a staged action without applying it. Used when the user declines. No-op if `id` isn't staged. */
export async function discardPendingAction(backend: FsBackend, workspaceRoot: string, id: string): Promise<void> {
  await backend.removeFile(pendingActionPath(workspaceRoot, id))
}

/**
 * A staged action left behind by a crashed or abandoned turn is harmless (never applied without
 * its matching id — see applyPendingAction) but, left unswept, accumulates forever. Records older
 * than this are considered abandoned rather than legitimately pending — mirrors the naming
 * convention of action-snapshot.ts's UNDO_LOG_MAX_ENTRIES (T12 of the gap-coverage plan).
 */
export const PENDING_ACTION_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * Deletes `.pending-actions/` records older than `PENDING_ACTION_MAX_AGE_MS`. Called from
 * PersonalAssistant's startup sweep (see assistant.ts), which is itself responsible for first
 * confirming no session has a checkpoint still eligible for resume — this function only applies
 * the age cutoff and has no knowledge of checkpoints itself. `now` is a parameter (not read
 * directly from Date.now()) so tests can pin a fixed reference time. Corrupt records are left in
 * place rather than swept — not this function's job to repair malformed JSON.
 */
export async function sweepAbandonedPendingActions(
  backend: FsBackend,
  workspaceRoot: string,
  now: number = Date.now(),
): Promise<{ swept: string[] }> {
  const dir = pendingActionsDir(workspaceRoot)
  const names = await backend.readDir(dir)
  const swept: string[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const path = `${dir}/${name}`
    const raw = await backend.readTextFile(path)
    if (raw === undefined) continue
    let record: PendingActionRecord
    try {
      record = JSON.parse(raw) as PendingActionRecord
    } catch {
      continue
    }
    if (now - new Date(record.stagedAt).getTime() > PENDING_ACTION_MAX_AGE_MS) {
      await backend.removeFile(path)
      swept.push(record.id)
    }
  }
  return { swept }
}
