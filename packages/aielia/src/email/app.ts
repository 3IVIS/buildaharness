import { z } from 'zod'
import { createAppSession, createApprovals, memoryStore, NotAppliedError, type ActionKind, type ActionSpec, type AppActionContext, type AppSession, type StopSupport } from '../shared-parts.js'
import { InMemoryEmailCache } from './cache.js'
import type { MovePlan } from './filing-review.js'
import { searchMail } from './mail-search.js'
import type { Message } from './model.js'
import { confirmPending, type OrganiseDeps } from './organise-tools.js'
import type { EmailProvider } from './provider.js'
import { REVIEW_WINDOW_DAYS, TASK_DAYS } from './review-window.js'
import { EmailSendError, MAYBE_SENT_WARNING, type SendCoordinator } from './send.js'
import type { EmailWorkbench, FilingMoveReport } from './workbench.js'

/**
 * Email behind the shared app-to-screen interface (runtime, parts/app): one list of action names and inputs for the screens, the
 * command line and the offline sample. A backend supplies the actions it can do. Moving and sending are approval kinds: an action
 * only puts them up, and the surface's `resolve`, called for a person, is what runs them. No action and no model tool holds `resolve`.
 * Prompts and model answers are never events here; the workbench's own `onEvent` carries them. No `node:*` and no DOM imports.
 */

export { resultOf } from '../shared-parts.js'
export type { AppEvent as EmailAppEvent, Decision as EmailDecision } from '../shared-parts.js'

const days = z.union([z.literal(TASK_DAYS[0]), z.literal(TASK_DAYS[1]), z.literal(TASK_DAYS[2]), z.literal(TASK_DAYS[3]), z.literal(TASK_DAYS[4])])
const window = z.union([z.literal(1), z.literal(REVIEW_WINDOW_DAYS[0]), z.literal(REVIEW_WINDOW_DAYS[1]), z.literal(REVIEW_WINDOW_DAYS[2]), z.literal(REVIEW_WINDOW_DAYS[3]), z.literal('all')])
const nothing = z.object({})
const period = z.object({ days: days.default(30) })
const threads = z.array(z.string())

/** Every Email action's input, by name. */
export const EMAIL_ACTION_INPUTS = {
  review: nothing,
  catchUp: z.object({ window: window.optional() }),
  senders: period,
  filing: period,
  spam: period,
  rules: nothing,
  todo: nothing,
  ask: z.object({ question: z.string() }),
  draft: z.object({ threadId: z.string(), told: z.string().optional() }),
  reply: z.object({ threadId: z.string().optional() }),
  locate: z.object({ threadId: z.string() }),
  search: z.object({ text: z.string() }),
  moveFiled: z.object({
    moves: z.array(z.object({ folderId: z.string(), folder: z.string(), threadIds: threads })),
    needsFolder: z.array(z.object({ name: z.string(), threadIds: threads })),
    staying: z.number(),
    total: z.number(),
  }),
  undoMoves: z.object({ actionIds: z.array(z.string()) }),
}

export type EmailActionName = keyof typeof EMAIL_ACTION_INPUTS
type Input<K extends EmailActionName> = z.output<(typeof EMAIL_ACTION_INPUTS)[K]>

function action<K extends EmailActionName, R>(
  name: K, stop: StopSupport, run: (input: Input<K>, ctx: AppActionContext) => Promise<R>, userText?: (input: Input<K>) => string | undefined,
): ActionSpec<Input<K>, R> {
  return { input: EMAIL_ACTION_INPUTS[name] as unknown as ActionSpec<Input<K>, R>['input'], stop, takesMessages: false, run, ...(userText ? { userText } : {}) }
}

// ---------- the live mailbox (screens) ----------

const MOVE_KIND = 'email_move_filed'

/** A confirmed filing move. What is approved is the inbox messages the ticked threads hold when it is shown. */
function moveKind(wb: EmailWorkbench): ActionKind<MovePlan, FilingMoveReport> {
  return {
    parse: (raw) => EMAIL_ACTION_INPUTS.moveFiled.parse(raw),
    lockKey: () => 'mail-move',
    preview: async (plan) => {
      const basis = plan.moves.map((m) => ({ folderId: m.folderId, ids: wb.inboxIdsOf(m.threadIds) }))
      const n = basis.reduce((sum, b) => sum + b.ids.length, 0)
      return { basis, shown: { summary: `Move ${n} message(s)`, details: plan.moves.map((m) => `${m.threadIds.length} thread(s) to ${m.folder}`).join('\n'), reversible: true } }
    },
    apply: (plan) => wb.moveFiled(plan),
  }
}

/** Passes the counts and steps of the workbench to the job while one action runs. Actions running together see each other's. */
async function watched<T>(wb: EmailWorkbench, ctx: AppActionContext, work: () => Promise<T>): Promise<T> {
  const stop = wb.listen((e) => {
    if (e.kind === 'count') ctx.progress({ kind: 'count', label: e.label, done: e.done, total: e.total })
    else if (e.kind === 'step') ctx.note(e.text)
  })
  try { return await work() } finally { stop() }
}

function workbenchActions(wb: EmailWorkbench) {
  return {
    catchUp: action('catchUp', 'soft', ({ window: w }, ctx) => watched(wb, ctx, () => wb.catchUp(w === 'all' ? 'all' : (w ?? 7), ctx.shouldStop))),
    senders: action('senders', 'none', (i, ctx) => watched(wb, ctx, () => wb.senders(i.days))),
    filing: action('filing', 'none', (i, ctx) => watched(wb, ctx, () => wb.filing(i.days))),
    spam: action('spam', 'none', (i, ctx) => watched(wb, ctx, () => wb.spam(i.days))),
    rules: action('rules', 'none', (_i, ctx) => watched(wb, ctx, () => wb.ruleProposals())),
    todo: action('todo', 'none', async () => ({ items: await wb.todo() })),
    ask: action('ask', 'hard', (i, ctx) => watched(wb, ctx, () => wb.ask(i.question)), (i) => i.question),
    draft: action('draft', 'hard', (i, ctx) => watched(wb, ctx, () => wb.draft(i.threadId, i.told)), (i) => i.told),
    locate: action('locate', 'none', async (i) => wb.locate(i.threadId) ?? null),
    moveFiled: action('moveFiled', 'none', (plan, ctx) => ctx.stage(MOVE_KIND, plan)),
    undoMoves: action('undoMoves', 'none', (i) => wb.undoMoves(i.actionIds)),
  }
}

function searchActions(provider: EmailProvider) {
  return {
    /** Asks the mail server. */
    search: action('search', 'none', async (i): Promise<{ messages: Message[]; error?: string }> => {
      const r = await searchMail({ text: i.text }, 'server', { account: provider.account, cache: new InMemoryEmailCache(), provider, limit: 30 })
      return { messages: r.hits.map((h) => h.message), ...(r.serverError ? { error: r.serverError.message } : {}) }
    }),
  }
}

export type MailboxEmailActions = ReturnType<typeof workbenchActions> & ReturnType<typeof searchActions>
export type MailboxEmailApp = AppSession<MailboxEmailActions>

/** The app of one open mailbox. Without a workbench (no model) only search is there: `describe()` says which actions exist. */
export function createMailboxEmailApp(o: { provider: EmailProvider; workbench?: EmailWorkbench }): MailboxEmailApp {
  const wb = o.workbench
  return createAppSession({
    name: 'email',
    approvals: createApprovals({ store: memoryStore(), kinds: wb ? { [MOVE_KIND]: moveKind(wb) } : {} }),
    actions: { ...searchActions(o.provider), ...(wb ? workbenchActions(wb) : {}) } as MailboxEmailActions,
  })
}

// ---------- the staged effects of the offline sample ----------

export const JUNK_MOVE_KIND = 'email_move_to_junk'
export const SEND_KIND = 'email_send'

/** A spam move already proposed in the organise session: approving confirms exactly that pending change. */
export function junkMoveKind(deps: OrganiseDeps): ActionKind<{ pendingId: string }, { status: string; text: string; actionId?: string }> {
  return {
    parse: (raw) => z.object({ pendingId: z.string() }).parse(raw),
    preview: async ({ pendingId }) => {
      const p = deps.session.get(pendingId)
      if (!p) throw new Error(`No pending change ${pendingId}.`)
      return { basis: { change: p.change, messageIds: p.messageIds }, shown: { summary: `Move ${p.messageIds.length} message(s) to Junk`, details: p.preview.rows.map((r) => r.subject).join('\n'), reversible: true } }
    },
    apply: async ({ pendingId }) => {
      const r = await confirmPending(deps, pendingId)
      return { status: r.status, text: r.text, ...(r.actionId ? { actionId: r.actionId } : {}) }
    },
  }
}

/** A message staged in a `SendCoordinator`, which stays the only thing that sends. */
export function sendKind(sender: SendCoordinator): ActionKind<{ stagedId: string }, { status: 'sent' | 'held'; messageId: string; releaseAt?: number }> {
  return {
    maybeAppliedWarning: MAYBE_SENT_WARNING,
    parse: (raw) => z.object({ stagedId: z.string() }).parse(raw),
    preview: async ({ stagedId }) => {
      const s = sender.staged(stagedId)
      if (!s) throw new Error(`${stagedId} is not waiting for approval`)
      return {
        basis: s.fingerprint,
        shown: { summary: `Send "${s.message.subject}"`, details: s.approvalText, warnings: s.warnings.filter((w) => w !== MAYBE_SENT_WARNING), reversible: false },
      }
    },
    apply: async ({ stagedId }, { basis }) => {
      try {
        return await sender.approve(stagedId, basis as string)
      } catch (e) {
        if (e instanceof EmailSendError && e.code === 'maybe_sent') throw e
        throw new NotAppliedError(e instanceof Error ? e.message : String(e))
      }
    },
  }
}
