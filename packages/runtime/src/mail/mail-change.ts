import { InMemoryAdapter } from '../memory/in-memory'
import type { MemoryAdapter } from '../memory/adapter'
import type { ActionKind } from '../parts/approval'
import { adapterLogStore, createChangeLog, type ChangeEntry, type LogRecord, type Subject } from '../parts/change-log'
import type { EmailCache } from './mail-cache'
import type { Account, Folder, Message } from './model'
import { EmailProviderError, SkippedMessagesError, type EmailProvider, type MessageLocator } from './provider'
import { messages } from '../i18n'

const english = {
  laterToday: 'Later today (in 3 hours)',
  tomorrow: 'Tomorrow at 8:00',
  nextMonday: 'Next Monday at 8:00',
  accountNotOpen: 'That account is not open.',
  notAllowed: 'This account does not allow that.',
  noTrash: 'This account has no Trash folder.',
  noJunk: 'This account has no Junk folder.',
  noArchive: 'This account has no Archive folder.',
}
const t = messages('runtime.mail-actions', english)

/**
 * The shared part `mail_change`. Action log, undo and bulk preview for reversible organising (plans/aielia_email_plan.html, sections 6 and 9, decision 5).
 * Every change is recorded with the pre-image needed to restore it (folders, read and starred flags). One message runs and
 * can be undone; more than one message always previews first and runs only when confirmed, capped per turn. Undo never
 * guesses: a message that changed since the action is reported, not touched. The logging and the undo are the shared change
 * log (runtime, parts/change-log); this file says what a message is to it. Pure over the cache and the provider;
 * no node:* and no DOM imports, no LLM client.
 */

/** The three cache calls the part makes; any mailbox cache (the app's `EmailCache`) has them. */
export interface MailCachePort {
  getMessage(id: string): Promise<Message | undefined>
  upsertMessages(messages: Message[]): Promise<void>
  deleteMessages(ids: string[]): Promise<void>
}

/** The most messages one turn may change. The single place this number lives. */
export const BULK_CEILING_PER_TURN = 200

export type EmailChange =
  | { type: 'move'; folderId: string }
  | { type: 'label'; folderId: string; add: boolean }
  | { type: 'flag'; starred: boolean }
  | { type: 'read'; read: boolean }

/** A phrase for what a change does ("move to X", "star"), for previews and decisions on every surface. */
export function describeChange(c: EmailChange, folderName: (id: string) => string = (id) => id): string {
  switch (c.type) {
    case 'move': return `move to ${folderName(c.folderId)}`
    case 'label': return `${c.add ? 'add' : 'remove'} the label ${folderName(c.folderId)}`
    case 'flag': return c.starred ? 'star' : 'remove the star from'
    case 'read': return c.read ? 'mark as read' : 'mark as unread'
  }
}

export interface MessageState {
  folderIds: string[]
  read: boolean
  starred: boolean
}

export interface ActionEntry {
  /** The id the message has now: a provider may give a moved message a new one. */
  messageId: string
  /** How to find the message again when its id does not survive a move. */
  locator?: MessageLocator
  /** State before the change: what undo restores. */
  before: MessageState
  /** State right after the change: undo only proceeds while the message still has it. */
  after: MessageState
}

export interface MailAction {
  id: string
  accountId: string
  at: string
  change: EmailChange
  entries: ActionEntry[]
  undoneAt?: string
}

export interface PreviewRow {
  messageId: string
  subject: string
  before: MessageState
  after: MessageState
  locator?: MessageLocator
}

export interface BulkPreview {
  change: EmailChange
  /** Messages the change would alter. */
  rows: PreviewRow[]
  /** Requested messages the change would leave as they are. */
  unchanged: string[]
  /** Requested ids the mailbox does not know. */
  missing: string[]
  overCeiling: boolean
  /** True whenever more than one message is affected. */
  needsConfirmation: boolean
}

export type UndoConflict = { messageId: string; reason: 'changed_since' | 'not_found' | 'failed' }
export interface UndoResult {
  actionId: string
  restored: string[]
  conflicts: UndoConflict[]
}

export class EmailActionError extends Error {
  /** For `partial`: the changes that did happen, logged so they can be undone. */
  action?: MailAction
  constructor(public readonly code: 'ceiling' | 'needs_confirmation' | 'not_found' | 'already_undone' | 'partial', message: string) {
    super(message)
    this.name = 'EmailActionError'
  }
}

/** Counts messages changed in one turn against the ceiling. */
export class TurnCeiling {
  private used = 0
  constructor(private readonly limit: number = BULK_CEILING_PER_TURN) {}
  remaining(): number {
    return Math.max(0, this.limit - this.used)
  }
  take(n: number): boolean {
    if (n > this.remaining()) return false
    this.used += n
    return true
  }
}

/** Where to find an entry's message again: the provider's handle for it, and the folder it should be in now. */
interface Locator { sent?: MessageLocator; folderId?: string }

function toAction(record: LogRecord<MessageState>, undoneAt: string | undefined): MailAction {
  const { accountId, change } = JSON.parse(record.label) as { accountId: string; change: EmailChange }
  const entries = record.entries.map((e: ChangeEntry<MessageState>): ActionEntry => {
    const sent = (e.locator as Locator | undefined)?.sent
    return { messageId: e.id, ...(sent ? { locator: sent } : {}), before: e.before!, after: e.after! }
  })
  return { id: record.actionId, accountId, at: record.at, change, entries, ...(undoneAt ? { undoneAt } : {}) }
}

const META_KEY = 'mail:changes:meta'

/**
 * The mail actions of one session. By default kept in memory; give an adapter (`MemoryAdapter`, e.g. the app's storage) and the log, which undone
 * actions were put back, and the id counter survive a restart. What is stored holds the messages' earlier states: "delete all my data" must clear it.
 */
export class EmailActionLog {
  readonly store: ReturnType<typeof adapterLogStore>
  private readonly undone = new Map<string, string>()
  private seq = 0
  private queue: Promise<unknown> = Promise.resolve()
  private loaded?: Promise<void>

  constructor(private readonly adapter: MemoryAdapter = new InMemoryAdapter()) {
    this.store = adapterLogStore(adapter, { prefix: 'mail:changes:', retain: Number.MAX_SAFE_INTEGER })
  }

  /** Reads what an earlier session stored (once). */
  private ready(): Promise<void> {
    return (this.loaded ??= (async () => {
      const meta = (await this.adapter.get(META_KEY)) as { seq?: unknown; undone?: unknown } | undefined
      if (typeof meta?.seq === 'number') this.seq = meta.seq
      if (meta?.undone && typeof meta.undone === 'object') for (const [k, v] of Object.entries(meta.undone)) if (typeof v === 'string') this.undone.set(k, v)
    })())
  }
  private save(): Promise<void> {
    return this.adapter.set(META_KEY, { seq: this.seq, undone: Object.fromEntries(this.undone) }, 'overwrite')
  }

  /** Changes and undos run one at a time. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(() => this.ready()).then(work)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
  /** The id the next logged action gets; `used` once it is in the log (call inside `exclusive`). */
  nextId(): string { return `act-${this.seq + 1}` }
  used(): Promise<void> { this.seq++; return this.save() }
  undoneAt(id: string): string | undefined { return this.undone.get(id) }
  markUndone(id: string, at: string): Promise<void> { this.undone.set(id, at); return this.save() }

  async get(id: string): Promise<MailAction | undefined> {
    await this.ready()
    const record = (await this.store.get(id)) as LogRecord<MessageState> | undefined
    return record && record.status !== 'applying' ? toAction(record, this.undone.get(id)) : undefined
  }
  /** Newest first. */
  async list(): Promise<MailAction[]> {
    await this.ready()
    const all = (await this.store.list()) as LogRecord<MessageState>[]
    return all.filter((r) => r.status !== 'applying').reverse().map((r) => toAction(r, this.undone.get(r.actionId)))
  }
  /** The newest action not yet undone, for a bare undo. */
  async latestUndoable(): Promise<MailAction | undefined> {
    return (await this.list()).find((a) => !a.undoneAt)
  }
}

export interface ActionContext {
  cache: MailCachePort
  provider: EmailProvider
  log: EmailActionLog
  /** Injected so tests are deterministic. */
  now?: () => string
  turn?: TurnCeiling
  /** Set only for a change the owner confirmed on a review screen (filing suggestions): it is not held to the per-turn ceiling. Anything triggered by a tool, a rule or the model keeps the ceiling. */
  noCeiling?: boolean
  /** How often, and how long apart, to look for a moved message the mail program has not written yet. */
  settle?: { attempts: number; sleep: (ms: number) => Promise<void>; delayMs: number }
}

const stateOf = (m: Message): MessageState => ({ folderIds: [...m.folderIds], read: m.flags.read, starred: m.flags.starred })
const sameState = (a: MessageState, b: MessageState): boolean =>
  a.read === b.read && a.starred === b.starred && a.folderIds.length === b.folderIds.length &&
  [...a.folderIds].sort().every((f, i) => f === [...b.folderIds].sort()[i])

/** What a change does to a state (pure). */
export function applyToState(s: MessageState, change: EmailChange): MessageState {
  switch (change.type) {
    case 'move': return { ...s, folderIds: [change.folderId] }
    case 'label': {
      const has = s.folderIds.includes(change.folderId)
      if (change.add) return has ? s : { ...s, folderIds: [...s.folderIds, change.folderId] }
      return has ? { ...s, folderIds: s.folderIds.filter((f) => f !== change.folderId) } : s
    }
    case 'flag': return { ...s, starred: change.starred }
    case 'read': return { ...s, read: change.read }
  }
}

async function load(ctx: ActionContext, id: string): Promise<Message | undefined> {
  const cached = await ctx.cache.getMessage(id)
  if (cached) return cached
  try {
    return await ctx.provider.getMessage(id)
  } catch (e) {
    if (e instanceof EmailProviderError && e.code === 'not_found') return undefined
    throw e
  }
}

const sameOrGone = (a: MessageState | null, b: MessageState | null): boolean => (a === null || b === null ? a === b : sameState(a, b))
const clock = (ctx: ActionContext): string => (ctx.now ?? (() => new Date().toISOString()))()
const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const ceilingOf = (ctx: ActionContext): number => ctx.noCeiling ? Number.POSITIVE_INFINITY : Math.min(BULK_CEILING_PER_TURN, (ctx.turn ?? new TurnCeiling()).remaining())

function changeLog(ctx: ActionContext, subject: Subject<MessageState>, ceiling?: number) {
  return createChangeLog<MessageState>({
    kind: 'mail', subject, store: ctx.log.store, now: () => Date.parse(clock(ctx)), newId: () => ctx.log.nextId(),
    ...(ceiling !== undefined ? { ceiling } : {}),
  })
}

/** Lists exactly what a change would touch. Changes nothing. */
export async function previewChange(ctx: ActionContext, change: EmailChange, messageIds: string[]): Promise<BulkPreview> {
  const seen = new Map<string, Message>()
  const reader: Subject<MessageState> = {
    async read(id) {
      const m = await load(ctx, id)
      if (!m) return null
      seen.set(id, m)
      return stateOf(m)
    },
    write: async () => [],
    same: sameOrGone,
  }
  const preview = await changeLog(ctx, reader, ceilingOf(ctx)).preview(messageIds.map((id) => ({ id, next: (s) => (s ? applyToState(s, change) : null) })))
  const rows = preview.rows.map((r): PreviewRow => {
    const m = seen.get(r.id)!
    const header = m.headers['message-id']
    return { messageId: r.id, subject: m.subject, before: r.before!, after: r.after!, locator: { ...(header ? { messageIdHeader: header } : {}), date: m.date } }
  })
  return { change, rows, unchanged: preview.unchanged, missing: preview.missing, overCeiling: preview.overCeiling, needsConfirmation: preview.needsConfirmation }
}

async function callProvider(provider: EmailProvider, change: EmailChange, ids: string[]): Promise<void> {
  switch (change.type) {
    case 'move': return provider.move(ids, change.folderId)
    case 'label': return provider.label(ids, change.folderId, change.add)
    case 'flag': return provider.flag(ids, change.starred)
    case 'read': return provider.markRead(ids, change.read)
  }
}

const gone = (e: unknown): boolean => e instanceof EmailProviderError && e.code === 'not_found'
async function fetchOrNone(provider: EmailProvider, id: string): Promise<Message | undefined> {
  try { return await provider.getMessage(id) } catch (e) { if (gone(e)) return undefined; throw e }
}

interface Target { messageId: string; locator?: MessageLocator; folderId?: string }

/**
 * The messages as the provider has them now, in the order asked (undefined: not found). When the provider's ids do not survive a move, a message
 * with a target folder is looked up there, waiting a little for a mail program that writes its store a moment after the move.
 */
async function find(ctx: ActionContext, targets: Target[], wait: boolean): Promise<Array<Message | undefined>> {
  const out: Array<Message | undefined> = new Array(targets.length)
  const locate = ctx.provider.locateMoved?.bind(ctx.provider)
  const settle = ctx.settle ?? { attempts: 6, delayMs: 700, sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }
  let pending = targets.map((_, i) => i)
  for (let attempt = 0; pending.length > 0; attempt++) {
    const still: number[] = []
    for (const i of pending) {
      const t = targets[i]!
      if (locate && t.folderId && t.locator) {
        const id = await locate(t.locator, t.folderId)
        if (id !== undefined) out[i] = await fetchOrNone(ctx.provider, id)
        if (!out[i]) still.push(i)
      } else out[i] = await fetchOrNone(ctx.provider, t.messageId)
    }
    pending = still
    if (!wait || attempt + 1 >= settle.attempts || pending.length === 0) break
    await settle.sleep(settle.delayMs)
  }
  return out
}

/** Mirror the provider's truth into the cache, dropping ids the messages no longer have. */
async function mirror(ctx: ActionContext, oldIds: string[], found: Array<Message | undefined>): Promise<void> {
  const stale = oldIds.filter((id, i) => found[i]?.id !== id)
  if (stale.length) await ctx.cache.deleteMessages(stale)
  const fresh = found.filter((m): m is Message => !!m)
  if (fresh.length) await ctx.cache.upsertMessages(fresh)
}

/**
 * One change as the change log writes it: one provider call for all the messages, then the cache follows the provider. After a
 * failure, a message still where and as it was did not change; anything else did, and is logged.
 */
function applySubject(ctx: ActionContext, change: EmailChange, rows: readonly PreviewRow[], failed: { error?: unknown }): Subject<MessageState> {
  return {
    async read(id) {
      const m = await load(ctx, id)
      return m ? stateOf(m) : null
    },
    async write(changes) {
      const byId = new Map(rows.map((r) => [r.messageId, r]))
      const wanted = changes.map((c) => byId.get(c.id)!)
      const ids = changes.map((c) => c.id)
      const targets = wanted.map((r): Target => ({ messageId: r.messageId, ...(r.locator ? { locator: r.locator } : {}), ...(change.type === 'move' ? { folderId: change.folderId } : {}) }))
      const result = (id: string, m: Message | undefined) => ({ id, ...(m && m.id !== id ? { newId: m.id } : {}) })
      try {
        try { await callProvider(ctx.provider, change, ids) } catch (e) { failed.error = e }
        // Skipped messages were never asked for; the others moved as usual and are waited for as usual.
        const found = await find(ctx, targets, failed.error === undefined || failed.error instanceof SkippedMessagesError)
        if (failed.error === undefined) {
          await mirror(ctx, ids, found)
          return ids.map((id, i) => result(id, found[i]))
        }
        const out: Array<{ id: string; newId?: string; error?: string }> = []
        for (const [i, r] of wanted.entries()) {
          const m = found[i] ?? (await fetchOrNone(ctx.provider, r.messageId).catch(() => undefined))
          if (m && sameState(stateOf(m), r.before)) { out.push({ id: r.messageId, error: reasonOf(failed.error) }); continue }
          await mirror(ctx, [r.messageId], [m])
          out.push(result(r.messageId, m))
        }
        return out
      } catch (e) {
        failed.error ??= e
        throw e
      }
    },
    same: sameOrGone,
  }
}

/**
 * Applies a change and logs it with its pre-image. More than one affected message needs `confirmed: true` (the caller
 * gets the preview first from `previewChange`); more than the ceiling is refused outright, even when confirmed.
 * Returns undefined when nothing would change. When the provider fails part way, what did change is still logged (so it
 * can be undone) and an error with code `partial` carries that action.
 */
export async function applyChange(
  ctx: ActionContext, change: EmailChange, messageIds: string[], opts: { confirmed?: boolean } = {},
): Promise<MailAction | undefined> {
  const failed: { error?: unknown } = {}
  // Looked at and changed under one lock: a change still running (the mark-read of a message just opened) would otherwise make this one's
  // look stale, and it would be dropped without a word.
  const done = await ctx.log.exclusive(async () => {
    const preview = await previewChange(ctx, change, messageIds)
    if (preview.rows.length === 0) return undefined
    if (preview.overCeiling) {
      throw new EmailActionError('ceiling', `${preview.rows.length} messages is more than the ${ceilingOf(ctx)} allowed in one turn`)
    }
    if (preview.needsConfirmation && !opts.confirmed) {
      throw new EmailActionError('needs_confirmation', `${preview.rows.length} messages: preview and confirm first`)
    }
    const ids = preview.rows.map((r) => r.messageId)
    if (!ctx.noCeiling && ctx.turn && !ctx.turn.take(ids.length)) throw new EmailActionError('ceiling', 'turn ceiling reached')

    const rows = preview.rows.map((r) => ({
      id: r.messageId, before: r.before, after: r.after,
      locator: { ...(r.locator ? { sent: r.locator } : {}), ...(r.after.folderIds[0] !== undefined ? { folderId: r.after.folderIds[0] } : {}) } satisfies Locator,
    }))
    const result = await changeLog(ctx, applySubject(ctx, change, preview.rows, failed)).apply(
      { rows, unchanged: [], missing: [], overCeiling: false, needsConfirmation: preview.needsConfirmation },
      { label: JSON.stringify({ accountId: ctx.provider.account.id, change }), confirmed: true },
    )
    if (result.status === 'applied' || result.status === 'partial') await ctx.log.used()
    return { result, ids }
  })
  if (!done) return undefined
  const { result, ids } = done
  if (result.status !== 'applied' && result.status !== 'partial') {
    if (failed.error !== undefined) throw failed.error
    return undefined
  }
  const action = toAction(result.record, undefined)
  if (failed.error === undefined) return action
  const err = new EmailActionError('partial', `${action.entries.length} of ${ids.length} changed before an error: ${reasonOf(failed.error)}`)
  err.action = action
  err.cause = failed.error
  throw err
}

/** What the change log needs to put messages back: where each one is now, and the provider calls that restore it. */
function undoSubject(ctx: ActionContext, failed: { read?: unknown; write?: unknown }) {
  /** The message behind each entry id, as last read, and which were written. */
  const current = new Map<string, Message>()
  const written = new Set<string>()
  const subject: Subject<MessageState> = {
    async read(id, locator) {
      const at = locator as Locator | undefined
      try {
        const [there] = await find(ctx, [{ messageId: id, ...(at?.sent ? { locator: at.sent } : {}), ...(at?.folderId !== undefined ? { folderId: at.folderId } : {}) }], false)
        const m = there ?? (await fetchOrNone(ctx.provider, id))
        if (!m) return null
        current.set(id, m)
        return stateOf(m)
      } catch (e) {
        failed.read ??= e
        throw e
      }
    },
    async write(changes) {
      try {
        const moved: Array<{ from: string; target: Target }> = []
        // Messages going back to the same folder move in one call: a mail program runs one script per call.
        const back = new Map<string, string[]>()
        const labels: Array<{ id: string; folder: string }> = []
        for (const c of changes) {
          const m = current.get(c.id)!
          const before = c.to!
          const id = [m.id]
          const cur = stateOf(m)
          // Read and star marks first: after a move the message may have a new id.
          if (cur.read !== before.read) await ctx.provider.markRead(id, before.read)
          if (cur.starred !== before.starred) await ctx.provider.flag(id, before.starred)
          const [first, ...rest] = before.folderIds
          if (first !== undefined && !sameState({ ...cur, read: before.read, starred: before.starred }, before)) {
            back.set(first, [...(back.get(first) ?? []), m.id])
            for (const f of rest) labels.push({ id: m.id, folder: f })
          }
          const sent = (c.locator as Locator | undefined)?.sent
          written.add(c.id)
          moved.push({ from: m.id, target: { messageId: m.id, ...(sent ? { locator: sent } : {}), ...(first !== undefined ? { folderId: first } : {}) } })
        }
        for (const [folder, ids] of back) await ctx.provider.move(ids, folder)
        for (const l of labels) await ctx.provider.label([l.id], l.folder, true)
        await mirror(ctx, moved.map((m) => m.from), await find(ctx, moved.map((m) => m.target), true))
        return changes.map((c) => ({ id: c.id }))
      } catch (e) {
        failed.write = e
        throw e
      }
    },
    same: sameOrGone,
    // A restore is marks, then the move, then the labels: a state between the two ends is our own unfinished undo.
    halfway(now, from, to) {
      if (!now || !from || !to) return false
      const moved = to.folderIds[0] !== undefined && now.folderIds.includes(to.folderIds[0]) && now.folderIds.every((f) => to.folderIds.includes(f))
      return (now.read === from.read || now.read === to.read) && (now.starred === from.starred || now.starred === to.starred) &&
        (moved || sameState({ ...now, read: from.read, starred: from.starred }, from))
    },
  }
  return { subject, current, written }
}

/** Restores each message's pre-image, unless the message has changed since the action or is gone: those are reported. */
export function undoAction(ctx: ActionContext, actionId: string): Promise<UndoResult> {
  return ctx.log.exclusive(async () => {
    const action = await ctx.log.get(actionId)
    if (!action) throw new EmailActionError('not_found', `no action ${actionId}`)
    if (action.undoneAt) throw new EmailActionError('already_undone', `action ${actionId} was already undone`)
    const failed: { read?: unknown; write?: unknown } = {}
    const { subject, current, written } = undoSubject(ctx, failed)
    const out = await changeLog(ctx, subject).undo(actionId)
    if (out.refused) throw new EmailActionError('already_undone', `action ${actionId} was already undone`)
    // What a failed call did put back is remembered, so undoing again continues from there.
    if (failed.write !== undefined) throw failed.write
    if (failed.read !== undefined && out.restored.length === 0) throw failed.read
    // Found already as they were: nothing was written, but the cache may not know.
    for (const id of out.restored) {
      const m = current.get(id)
      if (m && !written.has(id)) await mirror(ctx, [m.id], [m])
    }
    if (out.restored.length > 0) await ctx.log.markUndone(actionId, clock(ctx))
    return { actionId, restored: out.restored.map((id) => current.get(id)?.id ?? id), conflicts: out.conflicts.map((c) => ({ messageId: c.id, reason: c.reason })) }
  })
}

// ---------- the approval kinds of organising ----------

/** What the kinds need of a change that waits for a person: the change, its messages and the preview rows. */
export interface PendingChangeView {
  change: EmailChange
  messageIds: string[]
  preview: { rows: ReadonlyArray<{ subject: string }> }
}

/** The pending changes of the organise session, and the one way to confirm one. */
export interface PendingChangePort {
  get(pendingId: string): PendingChangeView | undefined
  confirm(pendingId: string): Promise<{ status: string; text: string; actionId?: string }>
}

export type PendingChangeResult = { status: string; text: string; actionId?: string }

/** A change already proposed: approving confirms exactly that pending change. The basis is the change and its message ids. */
export function pendingChangeKind(port: PendingChangePort, summary: (p: PendingChangeView) => string): ActionKind<{ pendingId: string }, PendingChangeResult> {
  return {
    parse: (raw) => {
      const id = (raw as { pendingId?: unknown } | null)?.pendingId
      if (typeof id !== 'string') throw new Error('pendingId must be a string')
      return { pendingId: id }
    },
    preview: async ({ pendingId }) => {
      const p = port.get(pendingId)
      if (!p) throw new Error(`No pending change ${pendingId}.`)
      return { basis: { change: p.change, messageIds: p.messageIds }, shown: { summary: summary(p), details: p.preview.rows.map((r) => r.subject).join('\n'), reversible: true } }
    },
    apply: async ({ pendingId }) => {
      const r = await port.confirm(pendingId)
      return { status: r.status, text: r.text, ...(r.actionId ? { actionId: r.actionId } : {}) }
    },
  }
}

/** Any organising change waiting for a person (a bulk change, or one proposed after mail was read). */
export const organiseApprovalKind = (port: PendingChangePort): ActionKind<{ pendingId: string }, PendingChangeResult> =>
  pendingChangeKind(port, (p) => `${describeChange(p.change)} ${p.messageIds.length} message(s)`)

/** A move to the junk folder already proposed. */
export const junkMoveApprovalKind = (port: PendingChangePort): ActionKind<{ pendingId: string }, PendingChangeResult> =>
  pendingChangeKind(port, (p) => `Move ${p.messageIds.length} message(s) to Junk`)

/** A confirmed filing move. What is approved is the inbox messages the ticked threads hold when it is shown. */
export interface FiledMovePlan { moves: ReadonlyArray<{ folderId: string; folder: string; threadIds: string[] }> }
export function filedMoveKind<P extends FiledMovePlan, R>(port: { parse(raw: unknown): P; inboxIdsOf(threadIds: string[]): string[]; apply(plan: P): Promise<R> }): ActionKind<P, R> {
  return {
    parse: (raw) => port.parse(raw),
    lockKey: () => 'mail-move',
    preview: async (plan) => {
      const basis = plan.moves.map((m) => ({ folderId: m.folderId, ids: port.inboxIdsOf(m.threadIds) }))
      const n = basis.reduce((sum, b) => sum + b.ids.length, 0)
      return { basis, shown: { summary: `Move ${n} message(s)`, details: plan.moves.map((m) => `${m.threadIds.length} thread(s) to ${m.folder}`).join('\n'), reversible: true } }
    },
    apply: (plan) => port.apply(plan),
  }
}

/** A cache that remembers nothing: for a session with no local copy of the mailbox, the provider is always asked. */
export const NO_MAIL_CACHE: MailCachePort = { getMessage: async () => undefined, upsertMessages: async () => {}, deleteMessages: async () => {} }

/** Putting back an earlier change (the newest not yet undone, or the one named). What is approved is the action to be put back. */
export function undoChangeKind(ctx: ActionContext): ActionKind<{ actionId?: string }, UndoResult> {
  const target = async (actionId?: string): Promise<MailAction> => {
    const action = actionId ? await ctx.log.get(actionId) : await ctx.log.latestUndoable()
    if (!action) throw new EmailActionError('not_found', actionId ? `no action ${actionId}` : 'there is no change to put back')
    if (action.undoneAt) throw new EmailActionError('already_undone', `action ${action.id} was already undone`)
    return action
  }
  return {
    parse: (raw) => {
      const id = (raw as { actionId?: unknown } | null)?.actionId
      if (id !== undefined && typeof id !== 'string') throw new Error('actionId must be a string')
      return id === undefined ? {} : { actionId: id }
    },
    preview: async ({ actionId }) => {
      const a = await target(actionId)
      return {
        basis: { actionId: a.id },
        shown: { summary: `Put back ${a.entries.length} message(s): undo ${describeChange(a.change)}`, details: a.entries.map((e) => e.messageId).join('\n'), reversible: false },
      }
    },
    apply: async ({ actionId }, { basis }) => undoAction(ctx, actionId ?? (basis as { actionId: string }).actionId),
  }
}

// ---------- what a person does from the screen ----------

/** What one account can do from the screen: its kind of backend and its switches. A control for a `false` is not offered at all. */
export interface MailboxAbilities {
  /** Archive, move, mark read or unread. */
  move: boolean
  /** Move to Trash. Never a permanent removal. */
  trash: boolean
  /** Save a message to the Drafts folder. */
  saveDraft: boolean
  /** Send (always behind the send approval). */
  send: boolean
}

/** Mail read from a program on this computer is never sent or deleted by Aielia; a signed-in account follows its switches (sending needs a draft, so it needs both). */
export function mailboxAbilities(backend: Account['provider'], switches: { move: boolean; send: boolean }): MailboxAbilities {
  const local = backend === 'apple_mail'
  return { move: switches.move, trash: switches.move && !local, saveDraft: switches.move, send: switches.move && switches.send && !local }
}

/** What the screen's own buttons can do, said to the chat model: it changes nothing itself, so it has to point at the button rather than at another mail program. */
export function screenActionsText(can: MailboxAbilities, proposes = false): string {
  const have = [
    ...(can.send || can.saveDraft ? [`Reply, Reply all and Forward on the open message, and Write above the message list (${can.send ? 'sending always shows "Review and send" first' : 'here a message can only be saved to Drafts'})`] : []),
    ...(can.move ? [`Archive${can.trash ? ', Delete' : ''}, Snooze, Mark unread and Move (under More) on the open message and on selected rows, each with Undo`] : []),
  ]
  return `This app has its own buttons for acting on mail. ${proposes ? 'You cannot act yourself: you may propose a change (below), or say which button does it' : 'You cannot act from this chat; when asked to, say which button does it'}, and never send the user to another mail program or website. ${have.length ? `Available here: ${have.join('; ')}.` : 'This mailbox is read-only: nothing can be sent, moved or deleted from it in this app.'}`
}

export type MailboxVerb = { type: 'archive' } | { type: 'trash' } | { type: 'junk' } | { type: 'move'; folderId: string } | { type: 'read'; read: boolean }
  /** Out of the inbox until then: the message waits in Archive and is brought back by `wake`. */
  | { type: 'snooze'; until: string }
export interface MailboxChangeResult { action?: MailAction; error?: string; /** What a snooze left to bring back. The host keeps these (they outlive the session) and hands them to `wake`. */ snoozed?: MailSnooze[] }

/** A message waiting to come back. */
export interface MailSnooze {
  accountId: string
  messageId: string
  threadId: string
  until: string
  /** The change that put it away: undoing that change forgets the snooze. */
  actionId: string
  holdFolderId: string
  returnFolderId: string
  locator?: MessageLocator
}

export interface MailWakeResult {
  /** The conversations now back in the inbox. */
  threadIds: string[]
  /** The changes made to bring them back, for a screen that keeps its own counts. */
  actions: MailAction[]
  /** Still to be brought back: not due, another account's, or a try that failed. */
  pending: MailSnooze[]
}

/** The times a person is offered for a snooze, in their own time zone. */
export function snoozeChoices(now: Date): Array<{ label: string; until: string }> {
  const at = (days: number, hour: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, 0, 0, 0)
  const later = new Date(now.getTime() + 3 * 3_600_000)
  const toMonday = ((8 - now.getDay()) % 7) || 7
  return [
    { label: t('laterToday'), until: later.toISOString() },
    { label: t('tomorrow'), until: at(1, 8).toISOString() },
    { label: t('nextMonday'), until: at(toMonday, 8).toISOString() },
  ]
}

/** Kept snoozes as read back from storage; anything of the wrong shape is dropped. */
export function readMailSnoozes(raw: string | null | undefined): MailSnooze[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(list) ? list.filter((s): s is MailSnooze => !!s && ['accountId', 'messageId', 'threadId', 'until', 'actionId', 'holdFolderId', 'returnFolderId'].every((k) => typeof s[k] === 'string')) : []
  } catch { return [] }
}

export interface MailboxActions {
  abilities(accountId: string): MailboxAbilities
  providerFor(accountId: string): EmailProvider | undefined
  /** A change the person asked for on messages of one account, logged so it can be undone. Their click is the confirmation. */
  apply(accountId: string, verb: MailboxVerb, messageIds: string[]): Promise<MailboxChangeResult>
  undo(actionId: string): Promise<UndoResult>
  /** Bring back the snoozed messages that are due, as unread. One the person has moved or deleted meanwhile is left where they put it. */
  wake(snoozes: readonly MailSnooze[]): Promise<MailWakeResult>
  /** Read a message the provider has just written (a sent one) into the cache, so its folder shows it. */
  remember(accountId: string, messageId: string): Promise<void>
}

export function createMailboxActions(o: {
  parts: ReadonlyArray<{ provider: EmailProvider; cache: EmailCache }>
  /** Read at each call: switches can change while the mailbox is open. */
  switches: () => { move: boolean; send: boolean }
  /** Called after every change and undo. */
  onChanged?: () => void
  now?: () => string
  settle?: ActionContext['settle']
}): MailboxActions {
  const log = new EmailActionLog()
  const owner = new Map<string, ActionContext>()
  const partOf = (accountId: string) => o.parts.find((p) => p.provider.account.id === accountId)
  const contextOf = (p: { provider: EmailProvider; cache: EmailCache }): ActionContext =>
    ({ cache: p.cache, provider: p.provider, log, noCeiling: true, ...(o.now ? { now: o.now } : {}), ...(o.settle ? { settle: o.settle } : {}) })
  const abilities = (accountId: string): MailboxAbilities => {
    const p = partOf(accountId)
    return p ? mailboxAbilities(p.provider.account.provider, o.switches()) : { move: false, trash: false, saveDraft: false, send: false }
  }
  return {
    abilities,
    providerFor: (accountId) => partOf(accountId)?.provider,
    async apply(accountId, verb, messageIds) {
      const p = partOf(accountId)
      if (!p) return { error: t('accountNotOpen') }
      const can = abilities(accountId)
      if (!(verb.type === 'trash' ? can.trash : can.move)) return { error: t('notAllowed') }
      let change: EmailChange
      if (verb.type === 'read') change = { type: 'read', read: verb.read }
      else if (verb.type === 'move') change = { type: 'move', folderId: verb.folderId }
      else {
        const kind = verb.type === 'snooze' ? 'archive' : verb.type
        const folder = (await p.cache.getFolders(accountId)).find((f: Folder) => f.kind === kind)
        if (!folder) return { error: kind === 'trash' ? t('noTrash') : kind === 'junk' ? t('noJunk') : t('noArchive') }
        change = { type: 'move', folderId: folder.id }
      }
      const ctx = contextOf(p)
      // Where each message was and which conversation it is, read before it moves.
      const before = new Map<string, Message>()
      if (verb.type === 'snooze') for (const id of messageIds) { const m = await load(ctx, id); if (m) before.set(id, m) }
      const snoozesOf = (action: MailAction): { snoozed?: MailSnooze[] } => {
        if (verb.type !== 'snooze' || change.type !== 'move') return {}
        const snoozed = action.entries.flatMap((e): MailSnooze[] => {
          const m = [...before.values()].find((x) => x.id === e.messageId || (!!e.locator?.messageIdHeader && x.headers['message-id'] === e.locator.messageIdHeader))
          const back = e.before.folderIds[0]
          return m && back ? [{ accountId, messageId: e.messageId, threadId: m.threadId, until: verb.until, actionId: action.id, holdFolderId: change.folderId, returnFolderId: back, ...(e.locator ? { locator: e.locator } : {}) }] : []
        })
        return { snoozed }
      }
      try {
        const action = await applyChange(ctx, change, messageIds, { confirmed: true })
        if (!action) return {}
        owner.set(action.id, ctx)
        o.onChanged?.()
        return { action, ...snoozesOf(action) }
      } catch (e) {
        const action = e instanceof EmailActionError ? e.action : undefined
        if (action) { owner.set(action.id, ctx); o.onChanged?.() }
        return { ...(action ? { action, ...snoozesOf(action) } : {}), error: reasonOf(e) }
      }
    },
    async wake(snoozes) {
      const now = (o.now ?? (() => new Date().toISOString()))()
      const threadIds: string[] = []
      const actions: MailAction[] = []
      const pending: MailSnooze[] = []
      for (const s of snoozes) {
        const p = partOf(s.accountId)
        if (!p || s.until > now || !abilities(s.accountId).move) { pending.push(s); continue }
        const ctx = contextOf(p)
        try {
          let m = await load(ctx, s.messageId)
          if (!m && s.locator && p.provider.locateMoved) {
            const id = await p.provider.locateMoved(s.locator, s.holdFolderId)
            if (id !== undefined) m = await load(ctx, id)
          }
          if (!m || !m.folderIds.includes(s.holdFolderId)) continue
          const moved = await applyChange(ctx, { type: 'move', folderId: s.returnFolderId }, [m.id], { confirmed: true })
          const id = moved?.entries[0]?.messageId ?? m.id
          const unread = await applyChange(ctx, { type: 'read', read: false }, [id], { confirmed: true })
          actions.push(...[moved, unread].filter((a): a is MailAction => !!a))
          threadIds.push(s.threadId)
          o.onChanged?.()
        } catch { pending.push(s) }
      }
      return { threadIds: [...new Set(threadIds)], actions, pending }
    },
    async undo(actionId) {
      const ctx = owner.get(actionId)
      if (!ctx) throw new EmailActionError('not_found', `no action ${actionId}`)
      const result = await undoAction(ctx, actionId)
      o.onChanged?.()
      return result
    },
    async remember(accountId, messageId) {
      const p = partOf(accountId)
      if (!p) return
      try { await p.cache.upsertMessages([await p.provider.getMessage(messageId)]) } catch { /* the next sync brings it in */ }
    },
  }
}
