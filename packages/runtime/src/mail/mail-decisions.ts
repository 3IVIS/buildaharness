// The mail decisions of a design (`send`, `organise`, `junk_move`, `restore`) over the parts `mail_send` and `mail_change`: each is put up for a
// person (nothing leaves or moves until an approval), shown exactly, and applied only if what was shown is still what is applied. The generated
// app holds one of these and names its approval kinds after the design's decisions. Pure over a provider the host supplies; no node:* and no DOM.
// The change log lives in memory for the session unless the host gives `logStore`, so a restore reaches changes made since the app opened.
import type { MemoryAdapter } from '../memory/adapter'
import type { ActionKind } from '../parts/approval'
import { DEFAULT_PERMISSIONS, GuardedProvider, type AccountPermissions } from './guarded-provider'
import {
  BULK_CEILING_PER_TURN, EmailActionLog, EmailActionError, NO_MAIL_CACHE, applyChange, previewChange, undoAction, undoChangeKind, pendingChangeKind, describeChange,
  type ActionContext, type EmailChange, type MailAction, type PendingChangeView,
} from './mail-change'
import { EmailSendError, MAYBE_SENT_WARNING, SendCoordinator, sendKind, type StagedMessage } from './mail-send'
import type { Folder } from './model'
import type { EmailProvider } from './provider'

/** What the host gives: the mailbox's provider (opened when first needed) and the owner's switches. */
export interface MailDecisionsHost {
  provider(): EmailProvider
  /** The account's switches, read on every call. Absent: moving is on, sending and permanent deletion are off. */
  permissions?(): AccountPermissions
}

/** What an action may do with a decision: put it up. `AppActionContext` has this. */
export interface DecisionStager { stage(kind: string, payload: unknown): Promise<unknown> }

export interface MailDecisionsOptions {
  /** The decisions' names in the design, which the kinds are registered under. */
  names: { send?: string; organise?: string; junkMove?: string; restore?: string }
  delaySeconds?: number
  /** Most messages one request may change (default and limit 200). */
  ceiling?: number
  now?: () => string
  /**
   * The words of a change that was applied. Default `assistantAppliedText`, Aielia's: "mail_move changed 6 message(s) (action act-1). The user
   * can undo it." Pass another to word it differently; `plainAppliedText` is the earlier "Changed 6 message(s): move to fld-junk.".
   */
  /**
   * Where the change log is kept (R4 `changes()` reads it; a restore reaches it). Default: memory, for this session only. An adapter keeps the log
   * and which actions were put back across restarts; it holds the messages' earlier states, so "delete all my data" must clear it.
   */
  logStore?: MemoryAdapter
  /** `restore()` puts the change back at once instead of asking (Aielia's undo). Default false. */
  immediateRestore?: boolean
  /** Read on every call: while true, `organise` for ONE message applies at once (logged, restorable). Bulk changes still ask. Default: always asks. */
  applyWithoutAsking?: () => Promise<boolean> | boolean
  appliedText?: (applied: { change: EmailChange; count: number; actionId: string }) => string
}

/** The tool of Aielia's that makes a change (a move to the archive folder reads as a move). */
const ASSISTANT_TOOL: Record<EmailChange['type'], string> = { move: 'mail_move', label: 'mail_label', read: 'mail_mark_read', flag: 'mail_flag' }
export const assistantAppliedText = (a: { change: EmailChange; count: number; actionId: string }): string =>
  `${ASSISTANT_TOOL[a.change.type]} changed ${a.count} message(s) (action ${a.actionId}). The user can undo it.`
export const plainAppliedText = (a: { change: EmailChange; count: number }): string => `Changed ${a.count} message(s): ${describeChange(a.change)}.`

export type MailOrganiseChange = 'move' | 'label' | 'unlabel' | 'archive' | 'read' | 'unread' | 'star' | 'unstar'
/**
 * What a decision did. `applied` is a change made at once (R2, R3): `staged` is false because nothing waits for a person; `reason` words it
 * ("mail_move changed 1 message(s) ...") so a caller that shows only `reason` still says what happened.
 */
export type MailStageResult =
  | { staged: true; count: number }
  | { staged: false; reason: string }
  | { staged: false; applied: true; count: number; reason: string; actionId: string; conflicts?: { messageId: string; reason: string }[] }

/** The folder of a kind, or one that carries its name (a backend that cannot tell kinds says only names). */
const folderOfKind = (folders: readonly Folder[], kind: 'junk' | 'archive'): Folder | undefined =>
  folders.find((f) => f.kind === kind) ?? folders.find((f) => f.name.trim().toLowerCase() === kind)

const idsOf = (text: string): string[] => [...new Set(text.split(',').map((s) => s.trim()).filter((s) => s !== ''))]

export interface MailDecisions {
  /** The approval kinds, by the design's decision names. */
  kinds: Record<string, ActionKind<any, any>>
  send(ctx: DecisionStager, message: { to: string; cc?: string; bcc?: string; subject: string; body: string; threadId?: string }): Promise<MailStageResult>
  organise(ctx: DecisionStager, request: { messageIds: string; change: MailOrganiseChange; folder?: string }): Promise<MailStageResult>
  junkMove(ctx: DecisionStager, request: { messageIds: string }): Promise<MailStageResult>
  restore(ctx: DecisionStager, request: { actionId?: string }): Promise<MailStageResult>
  /** The change log, newest first (R4). */
  changes(): Promise<MailAction[]>
}

export function createMailDecisions(host: MailDecisionsHost, options: MailDecisionsOptions): MailDecisions {
  let opened: { provider: EmailProvider; send: SendCoordinator; ctx: ActionContext } | undefined
  const open = () => {
    if (!opened) {
      const provider = new GuardedProvider(host.provider(), () => host.permissions?.() ?? DEFAULT_PERMISSIONS)
      opened = {
        provider,
        send: new SendCoordinator(provider, { delaySeconds: options.delaySeconds ?? 0 }),
        ctx: { cache: NO_MAIL_CACHE, provider, log: new EmailActionLog(options.logStore), ...(options.now ? { now: options.now } : {}) },
      }
    }
    return opened
  }
  const ceiling = Math.min(options.ceiling ?? BULK_CEILING_PER_TURN, BULK_CEILING_PER_TURN)

  /** Changes waiting for a person, by id. */
  const pending = new Map<string, PendingChangeView & { id: string }>()
  let seq = 0
  const pendingKind = (summary: (p: PendingChangeView) => string) => pendingChangeKind({
    get: (id) => pending.get(id),
    confirm: async (id) => {
      const p = pending.get(id)
      if (!p) return { status: 'refused', text: `No pending change ${id}.` }
      pending.delete(id)
      try {
        const a = await applyChange(open().ctx, p.change, p.messageIds, { confirmed: true })
        return a ? { status: 'applied', text: (options.appliedText ?? assistantAppliedText)({ change: p.change, count: a.entries.length, actionId: a.id }), actionId: a.id } : { status: 'unchanged', text: 'Nothing needed to change.' }
      } catch (e) {
        if (e instanceof EmailActionError && e.action) return { status: 'partial', text: e.message, actionId: e.action.id }
        throw e
      }
    },
  }, summary)

  const stageChange = async (ctx: DecisionStager, kind: string, change: EmailChange, ids: string[]): Promise<MailStageResult> => {
    if (ids.length === 0) return { staged: false, reason: 'No message was named.' }
    if (ids.length > ceiling) return { staged: false, reason: `${ids.length} messages is more than the ${ceiling} allowed in one request.` }
    const preview = await previewChange(open().ctx, change, ids)
    if (preview.rows.length === 0) return { staged: false, reason: preview.missing.length ? `No such message: ${preview.missing.join(', ')}.` : 'Nothing would change.' }
    const id = `pending-${++seq}`
    pending.set(id, { id, change, messageIds: preview.rows.map((r) => r.messageId), preview })
    await ctx.stage(kind, { pendingId: id })
    return { staged: true, count: preview.rows.length }
  }

  /** Apply one change now: logged, so it can be put back. */
  const applyAtOnce = async (change: EmailChange, ids: string[]): Promise<MailStageResult> => {
    const preview = await previewChange(open().ctx, change, ids)
    if (preview.rows.length === 0) return { staged: false, reason: preview.missing.length ? `No such message: ${preview.missing.join(', ')}.` : 'Nothing would change.' }
    try {
      const a = await applyChange(open().ctx, change, preview.rows.map((r) => r.messageId))
      if (!a) return { staged: false, reason: 'Nothing needed to change.' }
      return { staged: false, applied: true, count: a.entries.length, actionId: a.id, reason: (options.appliedText ?? assistantAppliedText)({ change, count: a.entries.length, actionId: a.id }) }
    } catch (e) {
      if (e instanceof EmailActionError) return { staged: false, reason: e.message }
      throw e
    }
  }

  /** A pending change's kind that also says which messages it moved or changed (what a case or a screen lists). */
  const changing = (kind: ActionKind<{ pendingId: string }, { status: string; text: string; actionId?: string }>): ActionKind<{ pendingId: string }, unknown> => ({
    ...kind,
    apply: async (payload, c) => {
      const p = pending.get(payload.pendingId)
      const r = await kind.apply(payload, c)
      const done = p && (r.status === 'applied' || r.status === 'partial') ? p.messageIds : []
      return { ...r, [p?.change.type === 'move' ? 'moved' : 'changed']: done }
    },
  })

  const kinds: Record<string, ActionKind<any, any>> = {}
  const { names } = options
  if (names.send) {
    const real = lazy(() => sendKind(open().send), { parse: (raw) => sendKind(undefined as never).parse(raw), warning: true })
    kinds[names.send] = { ...real, apply: async (payload, c) => { const r = await real.apply(payload, c); return { ...r, ...(r.status === 'sent' ? { sent: [r.messageId] } : {}) } } }
  }
  if (names.organise) kinds[names.organise] = changing(pendingKind((p) => `${describeChange(p.change)} ${p.messageIds.length} message(s)`))
  if (names.junkMove) kinds[names.junkMove] = names.junkMove === names.organise ? kinds[names.organise]! : changing(pendingKind((p) => `Move ${p.messageIds.length} message(s) to Junk`))
  if (names.restore) {
    const real = lazy(() => undoChangeKind(open().ctx), { parse: (raw) => undoChangeKind(undefined as never).parse(raw) })
    kinds[names.restore] = { ...real, apply: async (payload, c) => { const r = await real.apply(payload, c); return { ...r, conflicts: r.conflicts.map((x) => ({ ...x, id: x.messageId })) } } }
  }

  return {
    kinds,
    async send(ctx, m) {
      if (!names.send) return { staged: false, reason: 'The design has no send decision.' }
      const list = (v: string | undefined) => idsOf(v ?? '').map((address) => ({ address }))
      try {
        const staged: StagedMessage = { ...(m.threadId ? { threadId: m.threadId } : {}), to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject, textBody: m.body }
        const s = await open().send.stage(staged)
        await ctx.stage(names.send, { stagedId: s.id })
        return { staged: true, count: 1 }
      } catch (e) {
        if (e instanceof EmailSendError) return { staged: false, reason: e.message }
        throw e
      }
    },
    async organise(ctx, r) {
      if (!names.organise) return { staged: false, reason: 'The design has no organise decision.' }
      const folder = r.folder?.trim()
      const needsFolder = r.change === 'move' || r.change === 'label' || r.change === 'unlabel'
      let change: EmailChange
      if (needsFolder && !folder) return { staged: false, reason: `"${r.change}" needs a folder.` }
      switch (r.change) {
        case 'move': change = { type: 'move', folderId: folder! }; break
        case 'label': change = { type: 'label', folderId: folder!, add: true }; break
        case 'unlabel': change = { type: 'label', folderId: folder!, add: false }; break
        case 'archive': {
          const archive = folderOfKind(await open().provider.listFolders(), 'archive')
          if (!archive) return { staged: false, reason: 'This mailbox has no archive folder.' }
          change = { type: 'move', folderId: archive.id }
          break
        }
        case 'read': change = { type: 'read', read: true }; break
        case 'unread': change = { type: 'read', read: false }; break
        case 'star': change = { type: 'flag', starred: true }; break
        case 'unstar': change = { type: 'flag', starred: false }; break
      }
      const ids = idsOf(r.messageIds)
      if (ids.length === 1 && (await options.applyWithoutAsking?.())) return applyAtOnce(change, ids)
      return stageChange(ctx, names.organise, change, ids)
    },
    async junkMove(ctx, r) {
      if (!names.junkMove) return { staged: false, reason: 'The design has no junk_move decision.' }
      const junk = folderOfKind(await open().provider.listFolders(), 'junk')
      if (!junk) return { staged: false, reason: 'This mailbox has no junk folder.' }
      return stageChange(ctx, names.junkMove, { type: 'move', folderId: junk.id }, idsOf(r.messageIds))
    },
    async restore(ctx, r) {
      if (!names.restore) return { staged: false, reason: 'The design has no restore decision.' }
      const log = open().ctx.log
      const action = r.actionId ? await log.get(r.actionId) : await log.latestUndoable()
      if (!action) return { staged: false, reason: r.actionId ? `There is no change ${r.actionId}.` : 'There is no change to put back.' }
      if (action.undoneAt) return { staged: false, reason: `Change ${action.id} was already put back.` }
      if (options.immediateRestore) {
        try {
          const u = await undoAction(open().ctx, action.id)
          return { staged: false, applied: true, count: u.restored.length, actionId: u.actionId, reason: `Put back ${u.restored.length} message(s).`, ...(u.conflicts.length ? { conflicts: u.conflicts.map((c) => ({ messageId: c.messageId, reason: c.reason })) } : {}) }
        } catch (e) {
          if (e instanceof EmailActionError) return { staged: false, reason: e.message }
          throw e
        }
      }
      await ctx.stage(names.restore, r.actionId ? { actionId: r.actionId } : {})
      return { staged: true, count: action.entries.length }
    },
    changes: () => open().ctx.log.list(),
  }
}

/** A kind whose real one needs the provider, which the host opens on first use. */
function lazy<P, R>(make: () => ActionKind<P, R>, o: { parse: (raw: unknown) => P; warning?: boolean }): ActionKind<P, R> {
  let kind: ActionKind<P, R> | undefined
  const get = (): ActionKind<P, R> => (kind ??= make())
  return {
    parse: o.parse,
    ...(o.warning ? { maybeAppliedWarning: MAYBE_SENT_WARNING } : {}),
    preview: (p) => get().preview(p),
    apply: (p, c) => get().apply(p, c),
  }
}
