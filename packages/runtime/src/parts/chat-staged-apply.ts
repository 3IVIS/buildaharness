// Carrying out one staged action for real, after the person said yes: a write (path re-checked, what was there recorded for undo, the
// write, the undo entry), a command (cwd re-checked, workspace snapshots before and after, an undo entry from the difference), an undo
// (restore and remove, the reverted entry deleted, never itself logged) and an email (the check repeated, then the injected transport).
// The part has no Node import: the app injects the command runner, the mail transport and the wording of the outgoing-text check.
// Shared part (parts.chat_staged_apply).
import type { FsBackend } from '../memory/fs-backend'
import type { ShellExecutionResult } from './approval-kinds'
import type { ChatUndoLog, UndoLogEntry } from './chat-undo-log'
import type { HostedAction, StagedActionHost, StagedActionRecord } from './chat-staged-actions'
import { workspaceSnapshot } from './file-changes'
import { partialDeliveryOf, type PartialDelivery } from './partial-delivery'
import { assertRealPathInWorkspace, resolveInWorkspace } from './workspace-path'

/** What `apply` returns: the record, plus what the action produced. */
export type StagedApplyResult<Delivery = unknown> =
  | ({ kind: 'write' } & Extract<StagedActionRecord, { kind: 'write' }> & { previousContent?: string })
  | ({ kind: 'shell' } & Extract<StagedActionRecord, { kind: 'shell' }> & { execution: ShellExecutionResult })
  | ({ kind: 'revert' } & Extract<StagedActionRecord, { kind: 'revert' }>)
  | ({ kind: 'email' } & Extract<StagedActionRecord, { kind: 'email' }> & { delivery?: Delivery; partial?: PartialDelivery })
  | ({ kind: 'external' } & Extract<StagedActionRecord, { kind: 'external' }> & { output: string })
  | ({ kind: 'reminder' } & Extract<StagedActionRecord, { kind: 'reminder' }>)

export interface StagedApplyOptions<Delivery = unknown> {
  /** A host that owns approval: it makes the file changes and runs the command, by id, in place of the backend and `executeShell`. */
  host?: StagedActionHost
  /** Runs an approved command. Absent: a staged command cannot be applied. */
  executeShell?: (command: string, cwd: string) => Promise<ShellExecutionResult>
  /** Delivers an approved email. Absent: a staged email cannot be applied. */
  sendEmail?: (message: { to: string; subject: string; body: string; cc?: string; bcc?: string }) => Promise<Delivery>
  /** Calls an approved outside tool. Absent: a staged call cannot be applied. */
  callExternal?: (url: string, tool: string, input: Record<string, unknown>) => Promise<string>
  /** Saves an approved reminder. Absent: a staged reminder cannot be applied. */
  createReminder?: (text: string, due: string | null) => Promise<unknown>
}

export interface StagedApplyPorts {
  undo: ChatUndoLog
  /** The same check as at staging, repeated: a record can be staged by a path that never ran it. A problem has the message to throw. */
  outgoingProblem?: (subject: string, body: string) => { message: string } | undefined
  /** Where a failure to record bookkeeping after the action has landed is reported (default `console.error`). */
  logError?: (message: string, error: unknown) => void
}

export async function applyStagedRecord<Delivery = unknown>(
  ports: StagedApplyPorts,
  backend: FsBackend,
  workspaceRoot: string,
  id: string,
  record: StagedActionRecord,
  options: StagedApplyOptions<Delivery> = {},
): Promise<StagedApplyResult<Delivery>> {
  const logError = ports.logError ?? ((message, error) => console.error(message, error))
  const checked = async (path: string): Promise<string> => {
    const resolved = resolveInWorkspace(workspaceRoot, path)
    await assertRealPathInWorkspace(backend, workspaceRoot, resolved)
    return resolved
  }
  /** A file may name folders that are not there (yet, or any more). `resolved` has passed the workspace check, links included. */
  const write = async (resolved: string, content: string): Promise<void> => {
    const slash = resolved.lastIndexOf('/')
    if (slash > 0) await backend.mkdir(resolved.slice(0, slash))
    await backend.writeTextFile(resolved, content)
  }
  const { host } = options
  const onHost = async (action: HostedAction): Promise<ShellExecutionResult | undefined> => {
    try {
      return await host!.execute(id)
    } catch (error) {
      if (!String(error instanceof Error ? error.message : error).startsWith('unknown_action')) throw error
      // Staged where the host did not see it (an earlier version): it is registered now and confirmed like any other.
      return host!.execute(await host!.stage(action))
    }
  }
  if (record.kind === 'revert') {
    // Deliberately no snapshot hook: an undo is one-shot and must never itself produce an undo entry.
    if (host) {
      for (const path of [...record.restore.map((r) => r.path), ...record.remove]) await checked(path)
      await onHost({ kind: 'revert', revertedEntryId: record.revertedEntryId, restore: record.restore, remove: record.remove })
    } else {
      for (const { path, content } of record.restore) await write(await checked(path), content)
      for (const path of record.remove) await backend.removeFile(await checked(path))
    }
    await ports.undo.remove(backend, workspaceRoot, record.revertedEntryId)
    return record
  }

  if (record.kind === 'write') {
    // Defence in depth: the workspace root should not have changed between staging and approval, but it is checked again.
    const resolved = await checked(record.path)
    // What is there now, before it is gone: the only chance to undo this write.
    const snapshot = await ports.undo.snapshotBeforeWrite(backend, workspaceRoot, resolved)
    const undoEntryBase = { id: crypto.randomUUID(), appliedActionId: id, kind: 'write' as const, path: record.path, appliedAt: new Date().toISOString() }
    const undoEntry: UndoLogEntry = snapshot.undoable ? { ...undoEntryBase, undoable: true, previousContent: snapshot.previousContent } : { ...undoEntryBase, undoable: false, reason: snapshot.reason }
    // The write must succeed before its undo entry is saved: an entry for a write that never landed would offer to revert nothing.
    if (host) await onHost({ kind: 'write', path: record.path, content: record.content })
    else await write(resolved, record.content)
    // The write has landed: a failure to record its undo entry must not leave the staging record behind (a second approval would
    // re-apply the write and capture the new content as "previous").
    try {
      await ports.undo.record(backend, workspaceRoot, undoEntry)
    } catch (err) {
      logError('[undo-log] could not record the undo entry for an applied write:', err)
    }
    // Null previous content (a new file) and a file that could not be captured both mean "nothing to diff against".
    return { ...record, previousContent: snapshot.undoable ? (snapshot.previousContent ?? undefined) : undefined }
  }

  if (record.kind === 'email') {
    // One-shot and irreversible: no undo entry. A delivery failure leaves the staging record in place so an approved-but-failed send can be retried.
    if (!options.sendEmail) throw new Error(`Cannot apply a staged email action ("${id}") — no sendEmail transport was provided`)
    const problem = ports.outgoingProblem?.(record.subject, record.body)
    if (problem) throw new Error(problem.message)
    const message: { to: string; subject: string; body: string; cc?: string; bcc?: string } = { to: record.to, subject: record.subject, body: record.body }
    if (record.cc) message.cc = record.cc
    if (record.bcc) message.bcc = record.bcc
    try {
      return { ...record, delivery: await options.sendEmail(message) }
    } catch (error) {
      // Sent to some: the action counts as carried out, so its record goes and no later yes (or restart) can send it again.
      const partial = partialDeliveryOf(error)
      if (!partial) throw error
      return { ...record, partial }
    }
  }

  if (record.kind === 'external') {
    if (!options.callExternal) throw new Error(`Cannot apply a staged tool call ("${id}") — no tool servers are set up`)
    // No undo entry: what a server did cannot be taken back from here.
    return { ...record, output: await options.callExternal(record.url, record.tool, JSON.parse(record.input) as Record<string, unknown>) }
  }

  if (record.kind === 'reminder') {
    if (!options.createReminder) throw new Error(`Cannot apply a staged reminder ("${id}") — no reminder store was provided`)
    await options.createReminder(record.text, record.due ?? null)
    return record
  }

  // The record is a plain file on disk: an unknown or malformed one must never fall through to being run as a command.
  if (record.kind !== 'shell' || typeof record.command !== 'string' || typeof record.cwd !== 'string') throw new Error(`Staged action "${id}" is not a valid pending action`)
  if (!host && !options.executeShell) throw new Error(`Cannot apply a staged shell action ("${id}") — no executeShell callback was provided`)
  const resolvedCwd = await checked(record.cwd)
  // A command's effects are not scoped to one known path: the whole tree before and after, so whatever changed can still be reverted.
  const before = await workspaceSnapshot(backend, workspaceRoot)
  const execution = host
    ? (await onHost({ kind: 'shell', command: record.command, cwd: record.cwd }))!
    : await options.executeShell!(record.command, resolvedCwd)
  // The command has run: bookkeeping failures must not leave the staging record behind, or a second approval would run it again.
  try {
    const after = await workspaceSnapshot(backend, workspaceRoot)
    await ports.undo.record(backend, workspaceRoot, ports.undo.buildShellEntry(id, record.command, before, after))
  } catch (err) {
    logError('[undo-log] could not record the undo entry for an applied shell command:', err)
  }
  return { ...record, execution }
}
