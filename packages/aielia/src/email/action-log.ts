import { InMemoryAdapter, adapterLogStore, createChangeLog, type ChangeEntry, type LogRecord, type Subject } from '../shared-parts.js'
import type { EmailCache } from './cache.js'
import type { Message } from './model.js'
import { EmailProviderError, type EmailProvider, type MessageLocator } from './provider.js'

/**
 * Action log, undo and bulk preview for reversible organising (plans/aielia_email_plan.html, sections 6 and 9, decision 5).
 * Every change is recorded with the pre-image needed to restore it (folders, read and starred flags). One message runs and
 * can be undone; more than one message always previews first and runs only when confirmed, capped per turn. Undo never
 * guesses: a message that changed since the action is reported, not touched. The logging and the undo are the shared change
 * log (runtime, parts/change-log); this file says what a message is to it. Pure over the cache and the provider;
 * no node:* and no DOM imports, no LLM client.
 */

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

export interface EmailAction {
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
  action?: EmailAction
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

function toAction(record: LogRecord<MessageState>, undoneAt: string | undefined): EmailAction {
  const { accountId, change } = JSON.parse(record.label) as { accountId: string; change: EmailChange }
  const entries = record.entries.map((e: ChangeEntry<MessageState>): ActionEntry => {
    const sent = (e.locator as Locator | undefined)?.sent
    return { messageId: e.id, ...(sent ? { locator: sent } : {}), before: e.before!, after: e.after! }
  })
  return { id: record.actionId, accountId, at: record.at, change, entries, ...(undoneAt ? { undoneAt } : {}) }
}

/** The mail actions of one session, kept in memory in the shared change log's store. */
export class EmailActionLog {
  readonly store = adapterLogStore(new InMemoryAdapter(), { prefix: 'mail:changes:', retain: Number.MAX_SAFE_INTEGER })
  private readonly undone = new Map<string, string>()
  private seq = 0
  private queue: Promise<unknown> = Promise.resolve()

  /** Changes and undos run one at a time. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }
  /** The id the next logged action gets; `used` once it is in the log. */
  nextId(): string { return `act-${this.seq + 1}` }
  used(): void { this.seq++ }
  undoneAt(id: string): string | undefined { return this.undone.get(id) }
  markUndone(id: string, at: string): void { this.undone.set(id, at) }

  async get(id: string): Promise<EmailAction | undefined> {
    const record = (await this.store.get(id)) as LogRecord<MessageState> | undefined
    return record && record.status !== 'applying' ? toAction(record, this.undone.get(id)) : undefined
  }
  /** Newest first. */
  async list(): Promise<EmailAction[]> {
    const all = (await this.store.list()) as LogRecord<MessageState>[]
    return all.filter((r) => r.status !== 'applying').reverse().map((r) => toAction(r, this.undone.get(r.actionId)))
  }
  /** The newest action not yet undone, for a bare undo. */
  async latestUndoable(): Promise<EmailAction | undefined> {
    return (await this.list()).find((a) => !a.undoneAt)
  }
}

export interface ActionContext {
  cache: EmailCache
  provider: EmailProvider
  log: EmailActionLog
  /** Injected so tests are deterministic. */
  now?: () => string
  turn?: TurnCeiling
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
const ceilingOf = (ctx: ActionContext): number => Math.min(BULK_CEILING_PER_TURN, (ctx.turn ?? new TurnCeiling()).remaining())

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
        const found = await find(ctx, targets, failed.error === undefined)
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
): Promise<EmailAction | undefined> {
  const preview = await previewChange(ctx, change, messageIds)
  if (preview.rows.length === 0) return undefined
  if (preview.overCeiling) {
    throw new EmailActionError('ceiling', `${preview.rows.length} messages is more than the ${ceilingOf(ctx)} allowed in one turn`)
  }
  if (preview.needsConfirmation && !opts.confirmed) {
    throw new EmailActionError('needs_confirmation', `${preview.rows.length} messages: preview and confirm first`)
  }
  const ids = preview.rows.map((r) => r.messageId)
  if (ctx.turn && !ctx.turn.take(ids.length)) throw new EmailActionError('ceiling', 'turn ceiling reached')

  const failed: { error?: unknown } = {}
  const rows = preview.rows.map((r) => ({
    id: r.messageId, before: r.before, after: r.after,
    locator: { ...(r.locator ? { sent: r.locator } : {}), ...(r.after.folderIds[0] !== undefined ? { folderId: r.after.folderIds[0] } : {}) } satisfies Locator,
  }))
  const result = await ctx.log.exclusive(async () => {
    const done = await changeLog(ctx, applySubject(ctx, change, preview.rows, failed)).apply(
      { rows, unchanged: [], missing: [], overCeiling: false, needsConfirmation: preview.needsConfirmation },
      { label: JSON.stringify({ accountId: ctx.provider.account.id, change }), confirmed: true },
    )
    if (done.status === 'applied' || done.status === 'partial') ctx.log.used()
    return done
  })
  if (result.status !== 'applied' && result.status !== 'partial') {
    if (failed.error !== undefined) throw failed.error
    return undefined
  }
  const action = toAction(result.record, undefined)
  if (failed.error === undefined) return action
  const err = new EmailActionError('partial', `${action.entries.length} of ${ids.length} changed before an error: ${reasonOf(failed.error)}`)
  err.action = action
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
    if (out.restored.length > 0) ctx.log.markUndone(actionId, clock(ctx))
    return { actionId, restored: out.restored.map((id) => current.get(id)?.id ?? id), conflicts: out.conflicts.map((c) => ({ messageId: c.id, reason: c.reason })) }
  })
}
