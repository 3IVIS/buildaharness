import { messages } from '../i18n'
import { z } from 'zod'
import { createAppSession, resultOf } from '../parts/app'
import { createApprovals, memoryStore } from '../parts/approval'
import type { ActionKind } from '../parts/approval'
import type { ActionSpec, AppActionContext, AppSession, Decision, StopSupport } from '../parts/app'
import { InMemoryEmailCache } from './mail-cache'
import type { MovePlan } from './mail-filing-review'
import { searchMail } from './mail-search'
import { VoiceProfileSchema } from './mail-voice'
import type { Message } from './model'
import { filedMoveKind, junkMoveApprovalKind, organiseApprovalKind, type PendingChangePort } from './mail-change'
import { MAIL_ORGANISE_TOOL_NAMES, confirmPending, runEmailUndo, type OrganiseDeps, type OrganiseResult, type PendingChange } from './mail-organise-tools'
import type { RunOrganise } from './mail-rules-apply'
import type { EmailProvider } from './provider'
import { REVIEW_WINDOW_DAYS, TASK_DAYS } from './mail-review-window'
import type { MailWorkbench, FilingMoveReport, WorkbenchOrganiseDeps } from './mail-workbench'

const words = messages('runtime.mail-app', {
  noAnswer: { one: 'The AI did not answer ({count} call failed), so nothing was reviewed. This is not an empty result. {error}', other: 'The AI did not answer ({count} calls failed), so nothing was reviewed. This is not an empty result. {error}' },
})

/**
 * The part `mail_app`. Email behind the shared app-to-screen interface (runtime, parts/app): one list of action names and inputs for the screens, the
 * command line and the offline sample. A backend supplies the actions it can do. Moving and sending are approval kinds: an action
 * only puts them up, and the surface's `resolve`, called for a person, is what runs them. No action and no model tool holds `resolve`.
 * Prompts and model answers are never events here; the workbench's own `onEvent` carries them. No `node:*` and no DOM imports.
 */

export { resultOf, createAppSession, createApprovals, memoryStore }
export type { ActionSpec, AppActionContext, AppSession, Decision, StopSupport, ActionKind }
export type { AppEvent as EmailAppEvent, Decision as EmailDecision } from '../parts/app'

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
  useRule: z.object({ id: z.string() }),
  removeRule: z.object({ id: z.string() }),
  todo: nothing,
  senderRecords: nothing,
  ask: z.object({
    question: z.string(),
    tasks: z.boolean().optional(),
    open: z.object({ messageId: z.string(), threadId: z.string() }).optional(),
    history: z.array(z.object({ from: z.enum(['you', 'aielia']), text: z.string() })).optional(),
    abilities: z.object({ move: z.boolean(), trash: z.boolean(), saveDraft: z.boolean(), send: z.boolean() }).optional(),
    propose: z.boolean().optional(),
  }),
  draft: z.object({ threadId: z.string(), told: z.string().optional(), voice: z.string().max(8000).optional() }),
  learnVoice: z.object({ profile: VoiceProfileSchema }),
  reply: z.object({ threadId: z.string().optional() }),
  oneLine: z.object({ threadId: z.string() }),
  locate: z.object({ threadId: z.string() }),
  search: z.object({ text: z.string() }),
  moveFiled: z.object({
    moves: z.array(z.object({ folderId: z.string(), folder: z.string(), threadIds: threads })),
    needsFolder: z.array(z.object({ name: z.string(), threadIds: threads })),
    staying: z.number(),
    total: z.number(),
  }),
  undoMoves: z.object({ actionIds: z.array(z.string()) }),
  /** One organising change (move, label, archive, mark read, flag, snooze) asked for by a person. Several messages wait for a decision. */
  organise: z.object({ tool: z.enum(MAIL_ORGANISE_TOOL_NAMES), args: z.record(z.string(), z.unknown()) }),
  /** Undo one organising change, or the newest not yet undone. */
  undoChange: z.object({ actionId: z.string().optional() }),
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

/** A confirmed filing move (the shared kind). What is approved is the inbox messages the ticked threads hold when it is shown. */
function moveKind(wb: MailWorkbench<unknown>): ActionKind<MovePlan, FilingMoveReport> {
  return filedMoveKind<MovePlan, FilingMoveReport>({ parse: (raw) => EMAIL_ACTION_INPUTS.moveFiled.parse(raw), inboxIdsOf: (ids) => wb.inboxIdsOf(ids), apply: (plan) => wb.moveFiled(plan) })
}

/** Passes the counts and steps of the workbench to the job while one action runs. Actions running together see each other's. */
async function watched<T>(wb: MailWorkbench<unknown>, ctx: AppActionContext, work: () => Promise<T>, abandon = false): Promise<T> {
  let answered = 0
  let failed = 0
  let lastError = ''
  const release = wb.stopWhen(ctx.shouldStop, abandon)
  const stop = wb.listen((e) => {
    if (e.kind === 'count') ctx.progress({ kind: 'count', label: e.label, done: e.done, total: e.total })
    else if (e.kind === 'step') ctx.note(e.text)
    else if (e.kind === 'model_end') answered++
    else if (e.kind === 'model_error') { failed++; lastError = e.error }
  })
  try {
    const result = await work()
    // Every task swallows a failed model call and carries on with what it has, so with no answer at all its result would read as "nothing found".
    // Say that the model did not answer instead of returning that result.
    if (failed > 0 && answered === 0) throw new Error(words('noAnswer', { count: failed, error: lastError }).trim())
    return result
  } finally { stop(); release() }
}

/** Records one action that calls a model, by its name. It must return the job's value and pass its error on. */
export type MailActionRecord = <T>(action: string, job: () => Promise<T>, stopped: () => boolean) => Promise<T>

export function workbenchActions<D>(wb: MailWorkbench<D>, record?: MailActionRecord) {
  const model = <T>(name: EmailActionName, ctx: AppActionContext, work: () => Promise<T>): Promise<T> => {
    // A question, a draft or the writing style is one answer: Stop leaves the call in flight behind. A review keeps what each step gave.
    const abandon = name === 'ask' || name === 'draft' || name === 'learnVoice'
    return record ? record(name, () => watched(wb, ctx, work, abandon), ctx.shouldStop) : watched(wb, ctx, work, abandon)
  }
  return {
    catchUp: action('catchUp', 'soft', ({ window: w }, ctx) => model('catchUp', ctx, () => wb.catchUp(w === 'all' ? 'all' : (w ?? 7), ctx.shouldStop))),
    senders: action('senders', 'soft', (i, ctx) => model('senders', ctx, () => wb.senders(i.days))),
    filing: action('filing', 'soft', (i, ctx) => model('filing', ctx, () => wb.filing(i.days))),
    spam: action('spam', 'soft', (i, ctx) => model('spam', ctx, () => wb.spam(i.days))),
    rules: action('rules', 'soft', (_i, ctx) => model('rules', ctx, () => wb.ruleProposals())),
    useRule: action('useRule', 'none', async (i) => wb.useRule(i.id)),
    removeRule: action('removeRule', 'none', async (i) => wb.removeRule(i.id)),
    todo: action('todo', 'none', async () => ({ items: await wb.todo(), notWaiting: await wb.notWaiting() })),
    ask: action('ask', 'hard', (i, ctx) => model('ask', ctx, () => wb.ask(i.question, { ...(i.open ? { open: i.open } : {}), ...(i.history ? { history: i.history } : {}), ...(i.abilities ? { abilities: i.abilities } : {}), ...(i.propose === false ? { propose: false } : {}), ...(i.tasks ? { tasks: true } : {}) })), (i) => i.question),
    draft: action('draft', 'hard', (i, ctx) => model('draft', ctx, () => wb.draft(i.threadId, i.told, i.voice)), (i) => i.told),
    learnVoice: action('learnVoice', 'hard', (i, ctx) => model('learnVoice', ctx, () => wb.learnVoice(i.profile))),
    oneLine: action('oneLine', 'hard', (i, ctx) => model('oneLine', ctx, () => wb.summaryLine(i.threadId))),
    senderRecords: action('senderRecords', 'none', async () => ({ records: wb.senderStore.all() })),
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

export type MailboxEmailActionsOf<D> = ReturnType<typeof workbenchActions<D>> & ReturnType<typeof searchActions> & ReturnType<typeof organiseActionsWith<WorkbenchOrganiseDeps>>
export type MailboxEmailAppOf<D> = AppSession<MailboxEmailActionsOf<D>>

/** The app of one open mailbox. Without a workbench (no model) only search is there: `describe()` says which actions exist. */
export function createMailboxEmailAppWith<D>(o: { provider: EmailProvider; workbench?: MailWorkbench<D>; record?: MailActionRecord }, runOrganise: RunOrganise<WorkbenchOrganiseDeps>): MailboxEmailAppOf<D> {
  const wb = o.workbench
  return createAppSession({
    name: 'email',
    approvals: createApprovals({ store: memoryStore(), kinds: wb ? { [MOVE_KIND]: moveKind(wb), [ORGANISE_KIND]: organiseKind(wb.organiseDeps()) } : {} }),
    actions: { ...searchActions(o.provider), ...(wb ? { ...workbenchActions(wb, o.record), ...organiseActionsWith(wb.organiseDeps(), runOrganise) } : {}) } as MailboxEmailActionsOf<D>,
  })
}

// ---------- the staged effects of the offline sample ----------

export const JUNK_MOVE_KIND = 'email_move_to_junk'
export const SEND_KIND = 'email_send'

/** The organise session's pending changes, as the shared approval kinds read them. */
const pendingPort = (deps: OrganiseDeps): PendingChangePort => ({ get: (id) => deps.session.get(id), confirm: (id) => confirmPending(deps, id) })

/** A spam move already proposed in the organise session: approving confirms exactly that pending change. */
export function junkMoveKind(deps: OrganiseDeps): ActionKind<{ pendingId: string }, { status: string; text: string; actionId?: string }> {
  return junkMoveApprovalKind(pendingPort(deps))
}

export const ORGANISE_KIND = 'email_organise'

/** Any organising change waiting for a person (a bulk change, or one proposed after mail was read). */
export function organiseKind(deps: OrganiseDeps): ActionKind<{ pendingId: string }, { status: string; text: string; actionId?: string }> {
  return organiseApprovalKind(pendingPort(deps))
}

/** What the screen shows of an organise request that was not applied yet: the rows (with subjects, for a person only) and the decision. */
export interface OrganiseOutcome { status: string; text: string; actionId?: string; preview?: PendingChange['preview']; decision?: Decision }

/** The organise and undo actions over one organise session. A change that needs a look first is staged; only the surface's `resolve` runs it. */
export function organiseActionsWith<O extends OrganiseDeps>(deps: O, runOrganise: RunOrganise<O>) {
  return {
    organise: action('organise', 'none', async (i, ctx): Promise<OrganiseOutcome> => {
      deps.session.newTurn() // each request from a person is its own turn
      const r: OrganiseResult = await runOrganise(i.tool, i.args, { ...deps, origin: 'user' })
      const out: OrganiseOutcome = { status: r.status, text: r.text, ...(r.actionId ? { actionId: r.actionId } : {}) }
      if (!r.pending) return out
      return { ...out, preview: r.pending.preview, decision: await ctx.stage(ORGANISE_KIND, { pendingId: r.pending.id }) }
    }),
    undoChange: action('undoChange', 'none', async (i) => (await runEmailUndo(deps, i.actionId)).lines),
  }
}

