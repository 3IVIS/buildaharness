import type { z } from 'zod'
import { FakeEmailProvider } from './fake-provider'
import { generateSyntheticMailbox, type SyntheticMailbox, type SyntheticCategory } from './synthetic-mailbox'
import { InMemoryEmailCache } from '../mail-cache'
import { syncAccount } from '../mail-sync'
import { InMemoryTriageStore, triageThreads, type TriageModel } from '../mail-triage'
import { buildTodoList, groupTodo, type ScoredTodo } from '../mail-todo'
import { saveReplyDraftOf, type DraftModel, type EmailReplyDraftOf } from '../mail-draft'
import { EmailSendError, type SendCoordinator, type StagedSend } from '../mail-send'
import { JUNK_MOVE_KIND, ORGANISE_KIND, SEND_KIND, junkMoveKind, organiseActionsWith, organiseKind, resultOf, EMAIL_ACTION_INPUTS, createAppSession, createApprovals, memoryStore, type EmailDecision, type ActionSpec, type AppActionContext } from '../mail-app'
import { sendKind } from '../mail-send'
import type { Message, Thread, Triage, Account, Folder } from '../model'
import type { EmailProvider } from '../provider'
import { catchUpParts, estimateCatchUp, runCatchUp } from '../mail-review'
import type { MailToolResult } from '../mail-read-tools'
import { InMemoryJunkStore, classifyJunk, learnJunkSignals, proposeJunkMoves, type JunkModel, type JunkVerdict } from '../mail-junk'
import { EmailActionLog, TurnCeiling } from '../mail-change'
import { OrganiseSession, SnoozeStore } from '../mail-organise-tools'
import type { RunOrganise } from '../mail-rules-apply'
import { REVIEW_WINDOWS, reviewWindowLabel, windowSince, type ReviewWindow } from '../mail-review-window'
import type { CatchUpView, SpamRow, WorkbenchOrganiseDeps, WorkbenchToolDeps } from '../mail-workbench'

/**
 * `/email` over the fake provider and the invented sample mailbox, with no network and no model: the whole read, triage, to-do and draft
 * path runs through the same shared code a connected account uses, so it can be driven by piped input. Models are injectable; the defaults
 * are fixed stand-ins for the sample (they answer from the generator's own category labels), never a real model. Sending is never done
 * here without an explicit `approve` of the fingerprint the user was shown. Its actions are those of the shared app interface
 * (`app`, see mail-app.ts); the methods below only run them and word the results as lines. No `node:*` and no DOM imports.
 *
 * The part `mail_offline_session`. The app's own pieces are ports: the reply drafter, the read-only tool runner, the organising call (its tool
 * policy) and the send coordinator (its approval wording).
 */

const TRIAGE_FOR: Record<SyntheticCategory, { category: Triage['category']; needsReply: boolean; priority: Triage['priority']; urgency: Triage['urgency'] }> = {
  newsletter: { category: 'newsletter', needsReply: false, priority: 'low', urgency: 'none' },
  receipt: { category: 'receipt', needsReply: false, priority: 'low', urgency: 'none' },
  direct_question: { category: 'person', needsReply: true, priority: 'high', urgency: 'soon' },
  waiting_on_other: { category: 'person', needsReply: false, priority: 'normal', urgency: 'later' },
  deadline: { category: 'person', needsReply: true, priority: 'high', urgency: 'now' },
  spoofed_sender: { category: 'other', needsReply: false, priority: 'low', urgency: 'none' },
}

/** The sample triage stand-in: answers by the generator's labels; any thread it does not know is "other, low". It reads no mail text. */
export function sampleTriageModel(labels: Record<string, SyntheticCategory>): TriageModel {
  return async (_system, user) => {
    // The prompt lists each thread on its own line as `Thread "<json-string id>" ...`; read the quoted id.
    const ids: string[] = []
    for (const line of user.split('\n')) {
      if (!line.startsWith('Thread "')) continue
      let end = 8
      while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1
      ids.push(JSON.parse(line.slice(7, end + 1)) as string)
    }
    const triage = ids.map((threadId) => {
      const label = labels[threadId]
      const t = label ? TRIAGE_FOR[label] : { category: 'other' as const, needsReply: false, priority: 'low' as const, urgency: 'none' as const }
      return { threadId, ...t, reason: label ? `Sample mailbox: ${label.replace(/_/g, ' ')}.` : 'Sample mailbox: not a known thread.' }
    })
    return JSON.stringify({ triage })
  }
}

/** The sample draft stand-in: a short fixed acknowledgement that states no fact, so it has no gap and can be staged. It reads no mail text. */
export const sampleDraftModel: DraftModel = async () =>
  JSON.stringify({ body: 'Thanks for your message. I will get back to you on the details.', statesDatePriceOrCommitment: false })

/** The sample junk stand-in: calls a thread spam only when the generator labelled it a spoofed sender, otherwise unsure. It reads no mail text. */
export function sampleJunkModel(labels: Record<string, SyntheticCategory>): JunkModel {
  return async (_system, user) => {
    const ids: string[] = []
    for (const line of user.split('\n')) {
      if (!line.startsWith('Thread "')) continue
      let end = 8
      while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1
      ids.push(JSON.parse(line.slice(7, end + 1)) as string)
    }
    return JSON.stringify({ junk: ids.map((threadId) => ({ threadId, verdict: labels[threadId] === 'spoofed_sender' ? 'likely_spam' : 'unsure', reason: labels[threadId] === 'spoofed_sender' ? 'Sample mailbox: a spoofed sender.' : 'Sample mailbox: not clearly junk.' })) })
  }
}

/** The app's own pieces of the session. */
export interface OfflineSessionPorts<D extends EmailReplyDraftOf<unknown>> {
  draft(input: { account: Account; folders: readonly Folder[]; thread: readonly Message[]; model: DraftModel; now: () => string }): Promise<{ ok: true; draft: D } | { ok: false; reason: string }>
  runReadTool(name: string, args: Record<string, unknown>, deps: WorkbenchToolDeps): Promise<MailToolResult>
  runOrganise: RunOrganise<WorkbenchOrganiseDeps>
  createSender(provider: EmailProvider): SendCoordinator
}

export interface OfflineEmailSessionOptions {
  mailbox?: SyntheticMailbox
  triageModel?: TriageModel
  draftModel?: DraftModel
  junkModel?: JunkModel
  /** Text in, text out, for `mail_summarise`. The default is a fixed sample answer that reads no mail. */
  summariser?: (system: string, user: string) => Promise<string>
  now?: () => string
}

export type OfflineCatchUp = CatchUpView & { estimate: { inWindow: number; toReview: number; calls: number }; details: string[]; closing: string[] }
export interface OfflineReview {
  threads: number
  skipped: number
  unanswered: number
  reviewed: Array<{ threadId: string; subject: string; category: Triage['category']; needsReply: boolean; reason: string }>
  flags: Array<{ threadId: string; kinds: string[] }>
}
export interface OfflineSpam {
  rows: SpamRow[]
  likely: JunkVerdict[]
  /** The one move to Junk, waiting for a person. */
  move?: { decision: EmailDecision; messages: number }
  nothingToMove?: string
}
export type OfflineReply =
  | { status: 'no_thread' }
  | { status: 'refused'; reason: string }
  | { status: 'gaps'; body: string; questions: string[] }
  | { status: 'staged'; staged: StagedSend; decision: EmailDecision }

function action<K extends keyof typeof EMAIL_ACTION_INPUTS, R>(name: K, run: (input: z.output<(typeof EMAIL_ACTION_INPUTS)[K]>, ctx: AppActionContext) => Promise<R>): ActionSpec<z.output<(typeof EMAIL_ACTION_INPUTS)[K]>, R> {
  return { input: EMAIL_ACTION_INPUTS[name] as unknown as ActionSpec<z.output<(typeof EMAIL_ACTION_INPUTS)[K]>, R>['input'], stop: 'none', takesMessages: false, run }
}

export class OfflineMailSession<D extends EmailReplyDraftOf<unknown>> {
  readonly provider: FakeEmailProvider
  readonly sender: SendCoordinator
  private readonly cache = new InMemoryEmailCache()
  private readonly store = new InMemoryTriageStore()
  private readonly triageModel: TriageModel
  private readonly draftModel: DraftModel
  private readonly junkModel: JunkModel
  private readonly summariser: (system: string, user: string) => Promise<string>
  private readonly junk = new InMemoryJunkStore()
  private readonly session = new OrganiseSession()
  private readonly actionLog = new EmailActionLog()
  private readonly now: () => string
  private readonly staged = new Map<string, { send: StagedSend; decision: EmailDecision }>()
  private synced = false
  /** The offline sample behind the shared app interface. */
  readonly app: ReturnType<OfflineMailSession<D>['createApp']>

  constructor(private readonly ports: OfflineSessionPorts<D>, opts: OfflineEmailSessionOptions = {}) {
    const mailbox = opts.mailbox ?? generateSyntheticMailbox()
    this.provider = new FakeEmailProvider(mailbox)
    this.sender = ports.createSender(this.provider)
    this.triageModel = opts.triageModel ?? sampleTriageModel(mailbox.categoryByThread)
    this.draftModel = opts.draftModel ?? sampleDraftModel
    this.junkModel = opts.junkModel ?? sampleJunkModel(mailbox.categoryByThread)
    this.summariser = opts.summariser ?? (async () => 'Sample mailbox: no model is called, so this is a fixed summary.')
    this.now = opts.now ?? (() => new Date().toISOString())
    this.app = this.createApp()
  }

  private createApp() {
    const deps = this.organiseDeps()
    return createAppSession({
      name: 'email-sample',
      approvals: createApprovals({ store: memoryStore(), kinds: { [JUNK_MOVE_KIND]: junkMoveKind(deps), [ORGANISE_KIND]: organiseKind(deps), [SEND_KIND]: sendKind(this.sender) } }),
      actions: {
        ...organiseActionsWith(deps, this.ports.runOrganise),
        review: action('review', () => this.runReview()),
        catchUp: action('catchUp', (i) => this.runCatchUpWindow(i.window ?? 30)),
        spam: action('spam', (_i, ctx) => this.runSpam(ctx)),
        todo: action('todo', () => this.runTodo()),
        reply: action('reply', (i, ctx) => this.runReply(i.threadId, ctx)),
      },
    })
  }

  private organiseDeps(): WorkbenchOrganiseDeps {
    return {
      account: this.provider.account,
      action: { cache: this.cache, provider: this.provider, log: this.actionLog, now: this.now, turn: new TurnCeiling() },
      session: this.session, snoozes: new SnoozeStore(),
    }
  }

  /** Staged sends still waiting for a decision. */
  pending(): StagedSend[] { return [...this.staged.values()].map((s) => s.send) }

  private async threads(): Promise<Array<{ thread: Thread; messages: Message[] }>> {
    if (!this.synced) {
      await syncAccount(this.provider, this.cache)
      this.synced = true
    }
    const threads = await this.cache.listThreads(undefined, { offset: 0, limit: 500 })
    const out: Array<{ thread: Thread; messages: Message[] }> = []
    for (const t of threads.items) out.push({ thread: t, messages: (await this.cache.queryMessages({ threadId: t.id }, { offset: 0, limit: 100 })).items })
    return out
  }

  private async runReview(): Promise<OfflineReview> {
    const items = await this.threads()
    const res = await triageThreads(items, { account: this.provider.account, folders: await this.provider.listFolders(), model: this.triageModel, store: this.store, now: this.now })
    return {
      threads: items.length, skipped: res.skipped.length, unanswered: res.unanswered.length,
      reviewed: res.written.map((w) => ({ threadId: w.threadId, subject: items.find((i) => i.thread.id === w.threadId)?.thread.subject ?? w.threadId, category: w.category, needsReply: w.needsReply, reason: w.reason })),
      flags: Object.entries(res.flags).map(([threadId, flags]) => ({ threadId, kinds: flags.map((f) => f.kind) })),
    }
  }

  /** Triage every thread. Returns how many records were written. */
  async review(): Promise<{ written: number; lines: string[] }> {
    const r = await resultOf(this.app.start('review'))
    const lines = [`Reviewed ${r.threads} thread(s): ${r.reviewed.length} triaged, ${r.skipped} skipped, ${r.unanswered} unanswered.`]
    // The thread id leads each line: it is the reference `/email reply` takes.
    for (const w of r.reviewed) lines.push(`  [${w.threadId}] ${w.category}${w.needsReply ? ' (reply needed)' : ''} — ${w.subject}: ${w.reason}`)
    for (const f of r.flags) lines.push(`  ! ${f.threadId}: ${f.kinds.join(', ')}`)
    return { written: r.reviewed.length, lines }
  }

  private async runCatchUpWindow(window: ReviewWindow | 1): Promise<OfflineCatchUp> {
    await this.threads()
    const since = windowSince(window, new Date(this.now()))
    const deps = { account: this.provider.account, cache: this.cache, store: this.store, model: this.triageModel, ...(since ? { since } : {}), now: this.now }
    const est = await estimateCatchUp(deps)
    const r = await runCatchUp(deps)
    const label = reviewWindowLabel(window)
    const p = catchUpParts(r, label)
    return {
      windowLabel: label, summary: [...p.summary, ...p.closing], details: p.details, closing: p.closing,
      needsResponse: r.needsResponse.map((n) => ({ threadId: n.threadId, subject: n.subject, reason: n.triage.reason })),
      estimate: { inWindow: est.inWindow, toReview: est.toReview, calls: est.calls },
    }
  }

  /** Review the mail of a window (default 30 days) and say what needs a response. Reads and records; changes no mail. */
  async catchUp(arg?: string): Promise<{ lines: string[]; needsResponse: number }> {
    const window = (arg === undefined ? 30 : REVIEW_WINDOWS.find((w) => String(w) === arg.toLowerCase())) as ReviewWindow | undefined
    if (window === undefined) return { lines: [`Unknown window "${arg}". Use one of: ${REVIEW_WINDOWS.join(', ')}.`], needsResponse: 0 }
    const v = await resultOf(this.app.start('catchUp', { window }))
    const head = v.summary.slice(0, v.summary.length - v.closing.length)
    return { lines: [`${v.windowLabel}: ${v.estimate.inWindow} thread(s), ${v.estimate.toReview} to review in ${v.estimate.calls} model call(s).`, ...head, ...v.details, ...v.closing], needsResponse: v.needsResponse.length }
  }

  private async runSpam(ctx: AppActionContext): Promise<OfflineSpam> {
    const items = await this.threads()
    const folders = await this.provider.listFolders()
    const all = (await this.cache.queryMessages({}, { offset: 0, limit: 100_000 })).items
    const account = this.provider.account
    const signals = learnJunkSignals(all, folders, [account.address], {}, { account })
    const kinds = new Map(folders.map((f) => [f.id, f.kind]))
    // By the messages (a local move updates them at once; the thread record's folder list follows on the next sync).
    const inbox = items.filter((i) => i.messages.some((m) => m.folderIds.some((f) => kinds.get(f) === 'inbox')))
    await classifyJunk(inbox, {
      account, folders, signals, model: this.junkModel, store: this.junk, triage: this.store, now: this.now,
      junkExamples: all.filter((m) => m.folderIds.some((f) => kinds.get(f) === 'junk')), hamExamples: all.filter((m) => signals.correspondents.includes(m.from.address.toLowerCase())),
    })
    const likely = (await Promise.all(inbox.map((i) => this.junk.get(i.thread.id)))).filter((v): v is JunkVerdict => v?.verdict === 'likely_spam')
    const rows = likely.map((v): SpamRow => {
      const item = items.find((i) => i.thread.id === v.threadId)
      return { threadId: v.threadId, subject: item?.thread.subject ?? v.threadId, sender: item?.messages[0]?.from.address ?? '', reason: v.reason, basis: v.basis }
    })
    if (likely.length === 0) return { rows, likely }
    const deps = this.organiseDeps()
    const prop = await proposeJunkMoves(likely, { account, action: deps.action, session: this.session })
    if (!prop.pending) return { rows, likely, nothingToMove: prop.reason ?? 'no change' }
    const decision = await ctx.stage(JUNK_MOVE_KIND, { pendingId: prop.pending.id })
    return { rows, likely, move: { decision, messages: prop.pending.messageIds.length } }
  }

  /** Judge the mail for spam (learned signals, then the model, then the guards) and propose ONE move to Junk. Nothing moves until `move` is true, which is the person asking for it. */
  async spam(move = false): Promise<{ likely: JunkVerdict[]; lines: string[] }> {
    const r = await resultOf(this.app.start('spam'))
    const { likely } = r
    if (likely.length === 0) return { likely, lines: ['No mail looks like spam. (Review first with /email review so nothing real is mistaken for it.)'] }
    const lines = r.rows.map((v) => `  - ${v.subject}: ${v.reason}`)
    if (!r.move) return { likely, lines: [`${likely.length} thread(s) look like spam, but there is nothing to move (${r.nothingToMove}).`, ...lines] }
    if (!move) return { likely, lines: [`${likely.length} thread(s) look like spam. Moving them to Junk would change ${r.move.messages} message(s); nothing has moved. Run /email spam move to do it (it can be undone).`, ...lines] }
    const { id, fingerprint } = r.move.decision
    const done = (await resultOf(this.app.resolve(id, { choice: 'approve', fingerprint }))) as { text: string }
    return { likely, lines: [done.text, ...lines] }
  }

  /** Run one read-only mail tool as the chat would: through the gate, the privacy choke point and the shared tool code. */
  async runTool(name: string, args: Record<string, unknown> = {}): Promise<MailToolResult> {
    await this.threads()
    const account = this.provider.account
    return this.ports.runReadTool(name, args, {
      account, cache: this.cache, context: { chips: [] }, provider: this.provider, summarise: this.summariser,
      listTodo: async () => (await this.todo()).items,
      catchUp: async (w) => {
        const window = (w === undefined ? 30 : REVIEW_WINDOWS.find((x) => String(x) === w)) as ReviewWindow
        const since = windowSince(window, new Date(this.now()))
        const r = await runCatchUp({ account, cache: this.cache, store: this.store, model: this.triageModel, ...(since ? { since } : {}), now: this.now })
        const p = catchUpParts(r, reviewWindowLabel(window))
        return { summary: [...p.summary, ...p.closing], details: p.details, needsResponse: r.needsResponse.map((n) => ({ threadId: n.threadId, subject: n.subject })) }
      },
    })
  }

  private async runTodo(): Promise<{ items: ScoredTodo[]; reviewed: number }> {
    const items = await this.threads()
    const triage: Triage[] = []
    for (const i of items) { const t = await this.store.get(i.thread.id); if (t) triage.push(t) }
    return { items: buildTodoList({ triage, threads: items, userAddresses: [this.provider.account.address], now: this.now }), reviewed: triage.length }
  }

  async todo(): Promise<{ items: ScoredTodo[]; lines: string[] }> {
    const { items: list, reviewed } = await resultOf(this.app.start('todo'))
    const lines: string[] = reviewed === 0 ? ['Nothing has been reviewed yet; run /email review first.'] : []
    for (const g of groupTodo(list)) {
      if (g.items.length === 0) continue
      lines.push(`${g.label}:`)
      for (const it of g.items) lines.push(`  - ${it.title}`)
    }
    if (reviewed > 0 && list.length === 0) lines.push('Your to-do list is empty.')
    return { items: list, lines }
  }

  private async runReply(threadId: string | undefined, ctx: AppActionContext): Promise<OfflineReply> {
    const items = await this.threads()
    let target = threadId ? items.find((i) => i.thread.id === threadId) : undefined
    // A reference that names no thread is refused, never replaced by another thread.
    if (!target && !threadId) {
      for (const i of items) if ((await this.store.get(i.thread.id))?.needsReply) { target = i; break }
    }
    if (!target) return { status: 'no_thread' }
    const folders = await this.provider.listFolders()
    const messages = [...target.messages].sort((a, b) => a.date.localeCompare(b.date))
    const r = await this.ports.draft({ account: this.provider.account, folders, thread: messages, model: this.draftModel, now: this.now })
    if (!r.ok) return { status: 'refused', reason: r.reason }
    await saveReplyDraftOf(this.provider, r.draft)
    if (r.draft.gaps.length > 0) return { status: 'gaps', body: r.draft.body, questions: r.draft.gaps.map((g) => g.question) }
    const staged = await this.sender.stage({ threadId: r.draft.threadId, to: r.draft.to, cc: [], bcc: [], subject: r.draft.subject, textBody: r.draft.body })
    const decision = await ctx.stage(SEND_KIND, { stagedId: staged.id })
    this.staged.set(staged.id, { send: staged, decision })
    return { status: 'staged', staged, decision }
  }

  /** Draft a reply, save it to Drafts and stage it for approval. Never sends. */
  async reply(threadId?: string): Promise<{ staged?: StagedSend; lines: string[] }> {
    const r = await resultOf(this.app.start('reply', threadId === undefined ? {} : { threadId }))
    switch (r.status) {
      case 'no_thread': return { lines: [threadId ? `No thread ${threadId}.` : 'No thread needs a reply (run /email review first).'] }
      case 'refused': return { lines: [r.reason] }
      case 'gaps': return { lines: ['Draft saved, not staged: it has gaps to fill in first.', r.body, ...r.questions.map((q) => `- ${q}`)] }
      case 'staged': return { staged: r.staged, lines: ['Draft staged. Nothing is sent until you approve:', r.staged.approvalText] }
    }
  }

  /** Send a staged message the user approved, by the fingerprint they saw. */
  async approve(id: string, fingerprint: string): Promise<string[]> {
    const entry = this.staged.get(id)
    if (!entry) throw new EmailSendError('unknown_staged', `no staged message ${id}`)
    if (fingerprint !== entry.send.fingerprint) throw new EmailSendError('needs_reapproval', `${id} changed after it was shown: approve it again`)
    const r = (await resultOf(this.app.resolve(entry.decision.id, { choice: 'approve', fingerprint: entry.decision.fingerprint }))) as { status: string }
    this.staged.delete(id)
    return [`Message ${r.status}.`]
  }
}

/** A session over the sample mailbox (the same as `new OfflineMailSession(ports, opts)`; a function, so a design can name it as an operation). */
export function createOfflineMailSession<D extends EmailReplyDraftOf<unknown>>(ports: OfflineSessionPorts<D>, opts: OfflineEmailSessionOptions = {}): OfflineMailSession<D> {
  return new OfflineMailSession<D>(ports, opts)
}
