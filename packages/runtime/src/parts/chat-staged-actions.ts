// Actions staged for a yes in the conversation, kept as files `<root>/.pending-actions/<id>.json` in Chat's format (version 1, or the
// version 2 superset while the app's switch says so), and approved by id: stage, load, discard, sweep the abandoned, and apply through
// the shared approve over the `trusted_by_conversation` kind. The part does not know what an action does: the app passes the function
// that carries a record out. No Node import. Shared part (parts.chat_staged_actions).
import type { FsBackend } from '../memory/fs-backend'
import type { ShellExecutionResult } from './approval-kinds'
import { createApprovals, NotAppliedError, type Pending, type PendingStore } from './approval'
import { chatPendingCodec } from './approval-chat-format'
import { fileStore } from './approval-file-store'
import { trustedByConversationKind, trustedStamp } from './approval-trusted'

/** What can be staged. An email is never delivered until approved; a revert is staged by the app itself and writes no undo entry. */
export type StagedActionPayload =
  | { kind: 'write'; path: string; content: string }
  | { kind: 'shell'; command: string; cwd: string }
  | { kind: 'email'; to: string; subject: string; body: string; cc?: string; bcc?: string }
  | { kind: 'revert'; revertedEntryId: string; restore: { path: string; content: string }[]; remove: string[] }
  /** A call of a tool on an outside server. `input` is the arguments as JSON; the server's token is never part of the record. */
  | { kind: 'external'; server: string; url: string; tool: string; input: string }
  /** A reminder proposed after outside content was read: saved only once approved. `due` is the stored ISO time. */
  | { kind: 'reminder'; text: string; due?: string }
  /** A web search or page fetch waiting for a yes: kept by the app, carried out by it, never by `apply`. `input` is the arguments as JSON. */
  | { kind: 'web'; tool: string; input: string }

/** A staged record as the app reads it. `nextPendingActionId` chains a later action of the same turn; `chainedFrom` marks the target of such a chain. */
export type StagedActionRecord = { id: string; stagedAt: string; nextPendingActionId?: string; chainedFrom?: boolean } & StagedActionPayload

/** The staged actions a host that owns approval keeps and carries out. An email is sent by the mail transport, which asks for itself. */
export type HostedAction = Exclude<StagedActionPayload, { kind: 'email' | 'external' | 'reminder' | 'web' }>

/**
 * A host that owns approval (the desktop app): it keeps each staged action itself and carries one out by its id, after asking
 * the person. The page's record of the action is then only what it shows, and a command or a file change cannot happen any other way.
 */
export interface StagedActionHost {
  /** Keeps the action; the returned id is the only name it can be carried out by. */
  stage(action: HostedAction): Promise<string>
  /** Carries it out. A command answers with its result. Rejects when the person says no, and with a message starting `unknown_action` for an id it does not hold. */
  execute(id: string): Promise<ShellExecutionResult | undefined>
  discard(id: string): Promise<void>
}

/** A workspace backend whose host owns approval. */
export type HostedFsBackend = FsBackend & { actionHost?: StagedActionHost }

/** Records older than this are abandoned, not pending. */
export const PENDING_ACTION_MAX_AGE_MS = 24 * 60 * 60 * 1000

const SAFE_ID = /^[A-Za-z0-9_-]+$/
const APPLIABLE_KINDS: readonly string[] = ['write', 'shell', 'email', 'revert', 'external', 'reminder']

export interface ChatStagedActionsOptions {
  /** Folder under the workspace root (default `.pending-actions`). */
  dirName?: string
  /** New records are written as format version 2 while this says so (default: version 1). Reading never depends on it. */
  versionTwo?: () => boolean
  maxAgeMs?: number
  newId?: () => string
  now?: () => Date
}

export interface ChatStagedActions {
  stage(backend: FsBackend, workspaceRoot: string, payload: StagedActionPayload): Promise<{ id: string }>
  load(backend: FsBackend, workspaceRoot: string, id: string): Promise<StagedActionRecord | undefined>
  /** Delete without applying; no-op for an id that is not staged. */
  discard(backend: FsBackend, workspaceRoot: string, id: string): Promise<void>
  /** Delete records older than the cap. `now` is a parameter so a test can pin it; a corrupt record is left alone. */
  sweep(backend: FsBackend, workspaceRoot: string, now?: number): Promise<{ swept: string[] }>
  /**
   * Carry the staged record out through the shared approve. `run` gets the record merged with its stored payload. Anything it throws
   * leaves the record in place and reaches the caller unchanged. Throws for an unknown id, a record of another kind, an overlapping
   * apply, or a payload edited since staging.
   */
  apply<R>(backend: FsBackend, workspaceRoot: string, id: string, run: (record: StagedActionRecord) => Promise<R>): Promise<R>
}

export function createChatStagedActions(options: ChatStagedActionsOptions = {}): ChatStagedActions {
  const dirName = options.dirName ?? '.pending-actions'
  const dirOf = (root: string): string => `${root}/${dirName}`
  const codec = chatPendingCodec()
  const codecV2 = chatPendingCodec({ formatVersion: 2 })
  const store = (backend: FsBackend, root: string, c: typeof codec = codec): PendingStore => fileStore(backend, dirOf(root), { ...c, claim: 'in_place' })
  const assertSafe = (id: string): void => {
    if (!SAFE_ID.test(id)) throw new Error(`Invalid pending action id "${id}"`)
  }
  const recordOf = (p: Pending): StagedActionRecord => codec.encode(p) as StagedActionRecord
  /** The approve step's codec: reads both versions; a record it must put back keeps version 2 only when the switch is on and the record is not a legacy one. */
  const approvalCodec = (): { decode(raw: unknown): Pending | undefined; encode(p: Pending): unknown } => ({
    decode: (raw) => codec.decode(raw),
    encode: (p) => (options.versionTwo?.() && !p.legacy ? codecV2 : codec).encode(p),
  })
  const load = async (backend: FsBackend, root: string, id: string): Promise<StagedActionRecord | undefined> => {
    assertSafe(id)
    const pending = await store(backend, root).get(id)
    return pending && recordOf(pending)
  }
  return {
    async stage(backend, root, payload) {
      const host = (backend as HostedFsBackend).actionHost
      const id = host && payload.kind !== 'email' && payload.kind !== 'external' && payload.kind !== 'reminder' && payload.kind !== 'web' ? await host.stage(payload) : (options.newId ?? (() => crypto.randomUUID()))()
      const { kind, ...rest } = payload
      const stagedAt = (options.now?.() ?? new Date()).toISOString()
      if (options.versionTwo?.()) {
        // Approved by id after a yes in the conversation: the fingerprint is over the stored payload.
        await store(backend, root, codecV2).put({ id, kind, payload: rest, ...(await trustedStamp(kind, rest)), stagedAt })
        return { id }
      }
      await store(backend, root).put({ id, kind, payload: rest, basis: null, shown: { summary: kind, reversible: false }, fingerprint: '', stagedAt })
      return { id }
    },
    load,
    async discard(backend, root, id) {
      assertSafe(id)
      // The record goes even if the host cannot be told: it drops an action nobody approves after a day.
      await (backend as HostedFsBackend).actionHost?.discard(id).catch(() => undefined)
      await store(backend, root).remove(id)
    },
    async sweep(backend, root, now = Date.now()) {
      const s = store(backend, root)
      const swept: string[] = []
      for (const pending of await s.list()) {
        if (now - new Date(pending.stagedAt).getTime() > (options.maxAgeMs ?? PENDING_ACTION_MAX_AGE_MS)) {
          await s.remove(pending.id)
          swept.push(pending.id)
        }
      }
      return { swept }
    },
    async apply<R>(backend: FsBackend, root: string, id: string, run: (record: StagedActionRecord) => Promise<R>): Promise<R> {
      const record = await load(backend, root, id)
      if (!record) throw new Error(`No pending action staged with id "${id}"`)
      if (!APPLIABLE_KINDS.includes(record.kind)) throw new Error(`Staged action "${id}" is not a valid pending action`)
      // The caller reaches this only after the person's yes. A version 2 record is approved with the fingerprint stored at staging (an
      // edited payload no longer matches and is refused); a version 1 record with the one computed over its stored payload now.
      let failure: { error: unknown } | undefined
      const kind = trustedByConversationKind<Record<string, unknown>, R>({
        parse: (raw) => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}),
        async apply(payload) {
          try {
            return await run({ ...record, ...payload } as StagedActionRecord)
          } catch (error) {
            failure = { error }
            throw new NotAppliedError(error instanceof Error ? error.message : String(error))
          }
        },
      })
      const approvalStore = fileStore(backend, dirOf(root), { ...approvalCodec(), claim: 'in_place' })
      const approvals = createApprovals({ kinds: { write: kind, shell: kind, email: kind, revert: kind, external: kind, reminder: kind }, store: approvalStore })
      const stored = await approvalStore.get(id)
      const fingerprint = stored && !stored.legacy ? stored.fingerprint : ((await approvals.get(id))?.fingerprint ?? '')
      const outcome = await approvals.approve(id, fingerprint)
      if (outcome.status === 'applied') return outcome.result as R
      if (outcome.status === 'not_applied') throw failure ? failure.error : new Error(outcome.error)
      if (outcome.status === 'outcome_unknown') throw new Error(outcome.error)
      if (outcome.reason === 'unknown') throw new Error(`No pending action staged with id "${id}"`)
      if (outcome.reason === 'in_progress') throw new Error(`Pending action "${id}" is already being applied`)
      if (outcome.reason === 'changed') throw new Error(`Staged action "${id}" changed after it was staged; it was not applied`)
      throw new Error(`Staged action "${id}" is not a valid pending action${outcome.error ? ` (${outcome.error})` : ''}`)
    },
  }
}
