import type { EmailCache } from './cache.js'
import type { Message } from './model.js'
import { EmailProviderError, type EmailProvider, type MessageLocator } from './provider.js'

/**
 * Action log, undo and bulk preview for reversible organising (plans/aielia_email_plan.html, sections 6 and 9, decision 5).
 * Every change is recorded with the pre-image needed to restore it (folders, read and starred flags). One message runs and
 * can be undone; more than one message always previews first and runs only when confirmed, capped per turn. Undo never
 * guesses: a message that changed since the action is reported, not touched. Pure over the cache and the provider;
 * no node:* and no DOM imports, no LLM client.
 */

/** The most messages one turn may change. The single place this number lives. */
export const BULK_CEILING_PER_TURN = 200

export type EmailChange =
  | { type: 'move'; folderId: string }
  | { type: 'label'; folderId: string; add: boolean }
  | { type: 'flag'; starred: boolean }
  | { type: 'read'; read: boolean }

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

export type UndoConflict = { messageId: string; reason: 'changed_since' | 'not_found' }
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

export class EmailActionLog {
  private actions: EmailAction[] = []
  private seq = 0
  append(a: Omit<EmailAction, 'id'>): EmailAction {
    const action: EmailAction = { ...a, id: `act-${++this.seq}` }
    this.actions.push(action)
    return structuredClone(action)
  }
  get(id: string): EmailAction | undefined {
    const a = this.actions.find((x) => x.id === id)
    return a ? structuredClone(a) : undefined
  }
  /** Newest first. */
  list(): EmailAction[] {
    return structuredClone([...this.actions].reverse())
  }
  /** The newest action not yet undone, for a bare undo. */
  latestUndoable(): EmailAction | undefined {
    return this.list().find((a) => !a.undoneAt)
  }
  markUndone(id: string, at: string): void {
    const a = this.actions.find((x) => x.id === id)
    if (a) a.undoneAt = at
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

/** Lists exactly what a change would touch. Changes nothing. */
export async function previewChange(ctx: ActionContext, change: EmailChange, messageIds: string[]): Promise<BulkPreview> {
  const ids = [...new Set(messageIds)]
  const rows: PreviewRow[] = []
  const unchanged: string[] = []
  const missing: string[] = []
  for (const id of ids) {
    const m = await load(ctx, id)
    if (!m) { missing.push(id); continue }
    const before = stateOf(m)
    const after = applyToState(before, change)
    if (sameState(before, after)) unchanged.push(id)
    else {
      const header = m.headers['message-id']
      rows.push({ messageId: id, subject: m.subject, before, after, locator: { ...(header ? { messageIdHeader: header } : {}), date: m.date } })
    }
  }
  const remaining = (ctx.turn ?? new TurnCeiling()).remaining()
  return { change, rows, unchanged, missing, overCeiling: rows.length > Math.min(BULK_CEILING_PER_TURN, remaining), needsConfirmation: rows.length > 1 }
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
    throw new EmailActionError('ceiling', `${preview.rows.length} messages is more than the ${Math.min(BULK_CEILING_PER_TURN, (ctx.turn ?? new TurnCeiling()).remaining())} allowed in one turn`)
  }
  if (preview.needsConfirmation && !opts.confirmed) {
    throw new EmailActionError('needs_confirmation', `${preview.rows.length} messages: preview and confirm first`)
  }
  const ids = preview.rows.map((r) => r.messageId)
  if (ctx.turn && !ctx.turn.take(ids.length)) throw new EmailActionError('ceiling', 'turn ceiling reached')
  const record = (entries: ActionEntry[]): EmailAction =>
    ctx.log.append({ accountId: ctx.provider.account.id, at: (ctx.now ?? (() => new Date().toISOString()))(), change, entries })
  const targetOf = (r: PreviewRow): Target => ({ messageId: r.messageId, ...(r.locator ? { locator: r.locator } : {}), ...(change.type === 'move' ? { folderId: change.folderId } : {}) })
  const entryOf = (r: PreviewRow, m: Message | undefined): ActionEntry =>
    ({ messageId: m?.id ?? r.messageId, ...(r.locator ? { locator: r.locator } : {}), before: r.before, after: m ? stateOf(m) : r.after })

  let failure: unknown
  try { await callProvider(ctx.provider, change, ids) } catch (e) { failure = e }
  const found = await find(ctx, preview.rows.map(targetOf), failure === undefined)
  if (failure === undefined) {
    await mirror(ctx, ids, found)
    return record(preview.rows.map((r, i) => entryOf(r, found[i])))
  }
  // Part of it may have happened. A message still where and as it was did not; anything else is logged.
  const done: ActionEntry[] = []
  for (const [i, r] of preview.rows.entries()) {
    const m = found[i] ?? (await fetchOrNone(ctx.provider, r.messageId).catch(() => undefined))
    if (m && sameState(stateOf(m), r.before)) continue
    done.push(entryOf(r, m))
    await mirror(ctx, [r.messageId], [m])
  }
  if (done.length === 0) throw failure
  const err = new EmailActionError('partial', `${done.length} of ${ids.length} changed before an error: ${failure instanceof Error ? failure.message : String(failure)}`)
  err.action = record(done)
  throw err
}

/** Restores each message's pre-image, unless the message has changed since the action or is gone: those are reported. */
export async function undoAction(ctx: ActionContext, actionId: string): Promise<UndoResult> {
  const action = ctx.log.get(actionId)
  if (!action) throw new EmailActionError('not_found', `no action ${actionId}`)
  if (action.undoneAt) throw new EmailActionError('already_undone', `action ${actionId} was already undone`)
  const restored: string[] = []
  const conflicts: UndoConflict[] = []
  const now = await find(ctx, action.entries.map((e) => ({ messageId: e.messageId, ...(e.locator ? { locator: e.locator } : {}), ...(e.after.folderIds[0] !== undefined ? { folderId: e.after.folderIds[0] } : {}) })), false)
  const moved: Array<{ from: string; target: Target }> = []
  // Messages going back to the same folder move in one call: a mail program runs one script per call.
  const back = new Map<string, string[]>()
  const labels: Array<{ id: string; folder: string }> = []
  for (const [i, e] of action.entries.entries()) {
    const current = now[i] ?? (await fetchOrNone(ctx.provider, e.messageId))
    if (!current) { conflicts.push({ messageId: e.messageId, reason: 'not_found' }); continue }
    if (!sameState(stateOf(current), e.after)) { conflicts.push({ messageId: e.messageId, reason: 'changed_since' }); continue }
    const id = [current.id]
    const cur = stateOf(current)
    // Read and star marks first: after a move the message may have a new id.
    if (cur.read !== e.before.read) await ctx.provider.markRead(id, e.before.read)
    if (cur.starred !== e.before.starred) await ctx.provider.flag(id, e.before.starred)
    const [first, ...rest] = e.before.folderIds
    if (first !== undefined && !sameState({ ...cur, read: e.before.read, starred: e.before.starred }, e.before)) {
      back.set(first, [...(back.get(first) ?? []), current.id])
      for (const f of rest) labels.push({ id: current.id, folder: f })
    }
    restored.push(current.id)
    moved.push({ from: current.id, target: { messageId: current.id, ...(e.locator ? { locator: e.locator } : {}), ...(first !== undefined ? { folderId: first } : {}) } })
  }
  for (const [folder, ids] of back) await ctx.provider.move(ids, folder)
  for (const l of labels) await ctx.provider.label([l.id], l.folder, true)
  await mirror(ctx, moved.map((m) => m.from), await find(ctx, moved.map((m) => m.target), true))
  if (restored.length > 0) ctx.log.markUndone(actionId, (ctx.now ?? (() => new Date().toISOString()))())
  return { actionId, restored, conflicts }
}
