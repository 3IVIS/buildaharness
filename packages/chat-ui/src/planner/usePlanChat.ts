import { useEffect, useRef, useState } from 'react'
import { acceptPlanProposal, applyWorkplanOperations, draftPlanByMessage, fixPlanIssue, namePlanTasks, unreadMessage, planWorkPlan, proposeMoveToToday, recordPlanMessage, reviewPlan, runPlanChatTurn, type PlanChatPort, type PlanChangeOutcome, type PlanDraftOutcome, type PlanDraftPending, type PlanProposal, type PlanWorkKind, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import { chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import { useChatColumn, type ChatReply, type ChatTurn } from '../shared-ui/useChatColumn'
import type { ChatLine } from '../shared-ui/ChatPane'
import { answerText } from '../shared-ui/answer-text'
import { writeDraft } from '../shared-ui/drafts'
import { localDay } from './Outline'
import type { PlanServices } from './plan-services'

const MODE_KEY = 'planner:chat-mode'
const LINES_KEY = 'planner:chat-lines'
const WAITING_KEY = 'planner:chat-waiting'

/** What a reload must not lose besides the lines: the proposal to accept, the questions a draft asked and the last reply. */
interface Waiting { proposal?: PlanProposal; pending?: PlanDraftPending; lastReply?: string }

const SKIP_READING = ' Send it again, or choose "Just answer" or "Change the plan" in the box below to skip the reading.'
export const NEEDS_KEY = 'Aielia needs your model key to do this.'

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto', answer: 'Just answer', suggest: 'Suggest changes', change: 'Change the plan' }
const OFF = 'Automatic detection is off until you choose Auto again: '
const MODE_HINTS: Record<ChatModeId, string> = {
  auto: 'Auto: Aielia reads each message and decides whether to change the plan, propose changes, draft, review or only answer. Choosing any other mode turns this detection off.',
  answer: `${OFF}every message is only answered and the plan is never changed.`,
  suggest: `${OFF}any change becomes proposals to accept or reject.`,
  change: `${OFF}changes are applied, with a preview for the larger ones and undo.`,
}

/**
 * A reply the client cannot parse comes out as a SyntaxError, whose words (a position in some JSON) mean nothing to a person and would be
 * shown as they are. Said plainly instead, wherever the job's words put the reason.
 */
function readableReplies(client: PlanServices['connection']['llm']): PlanServices['connection']['llm'] {
  const plain = (e: unknown): never => {
    throw e instanceof SyntaxError ? new Error('The model sent a reply that could not be read. Try again, or choose another model') : e
  }
  return {
    callChatStructured: (...args) => client.callChatStructured(...args).catch(plain),
    callChatSync: (...args) => client.callChatSync(...args).catch(plain),
    callChat: (...args) => client.callChat(...args),
  }
}

export interface PlanChatOptions {
  services: PlanServices
  plan?: Workplan
  selected?: string
  model: string
  onModel: (model: string) => void
  /** A plan for a first message when none is open; resolves to its id. */
  createPlan: () => Promise<string>
  /** The stored plan may have changed. */
  refresh: (planId: string) => Promise<void>
  /** The screen has a Settings box for the key, so a reply that needs one can offer the way there. */
  canAddKey?: boolean
}

/** The Plan screen's chat: messages, the toolbar's jobs, and the proposal waiting to be accepted. */
export function usePlanChat({ services, plan, selected, model, onModel, createPlan, refresh, canAddKey }: PlanChatOptions) {
  const { plans, settings, connection: conn, activity } = services
  const llm = readableReplies(conn.llm)
  const [mode, setMode] = useState<ChatModeId>('auto')
  const [proposal, setProposalState] = useState<PlanProposal | undefined>()
  const offered = useRef<PlanProposal | undefined>(undefined)
  const pending = useRef<PlanDraftPending | undefined>(undefined)
  const lastReply = useRef<string | undefined>(undefined)
  const keepWaiting = (): void => void settings.setSetting(WAITING_KEY, { proposal: offered.current, pending: pending.current, lastReply: lastReply.current } satisfies Waiting)
  const setProposal = (next: PlanProposal | undefined): void => {
    offered.current = next
    setProposalState(next)
    keepWaiting()
  }
  // Read on opening, and again when a job ends that another visit of this screen started.
  const [jobRunning, setJobRunning] = useState(false)
  useEffect(() => {
    if (jobRunning) return
    void settings.getSetting(WAITING_KEY).then((kept) => {
      const waiting = (kept ?? {}) as Waiting
      // What this visit already produced is newer than what was kept.
      pending.current ??= waiting.pending
      lastReply.current ??= waiting.lastReply
      if (waiting.proposal && !offered.current) {
        offered.current = waiting.proposal
        setProposalState(waiting.proposal)
      }
    })
  }, [settings, jobRunning])
  const current = useRef<{ plan?: string; selected?: string }>({})
  current.current = { plan: plan?.id, selected }

  useEffect(() => {
    void settings.getSetting(MODE_KEY).then((m) => { if (typeof m === 'string') setMode(chatModeOf(m) ?? 'auto') })
  }, [settings])

  // The port keeps the plan the job started on, so opening another one meanwhile does not move the job.
  async function portFor(planId: string): Promise<PlanChatPort> {
    const { captureChat } = await conn.permissions.get()
    const task = current.current.plan === planId ? current.current.selected : undefined
    return { service: plans, planId: () => planId, selectedId: () => task, today: () => localDay(), captureEnabled: () => captureChat, readPage: services.readPage }
  }

  async function job(kind: PlanWorkKind, turn: ChatTurn, run: (planId: string, port: PlanChatPort) => Promise<string>): Promise<ChatReply> {
    // With no model at all nothing is started: the reply says what is missing and how to add it.
    if (services.noModel) return canAddKey ? { text: NEEDS_KEY, action: { id: 'add-key', label: 'Add key' } } : { text: services.noModel }
    const started = Date.now()
    const spent = conn.spentUsd()
    let outcome: 'done' | 'stopped' | 'failed' = 'failed'
    turn.progress('Working on the plan', planWorkPlan(kind))
    const planId = current.current.plan ?? (await createPlan())
    try {
      const before = await plans.load(planId)
      const said = await run(planId, await portFor(planId))
      const text = namePlanTasks(said, before, await plans.load(planId), offered.current?.planId === planId ? offered.current.after : undefined)
      outcome = 'done'
      lastReply.current = text
      return { text, model: conn.models.chat() }
    } finally {
      if (turn.signal.aborted) outcome = 'stopped'
      await activity.record({ kind, at: new Date(started).toISOString(), ms: Date.now() - started, outcome, usd: conn.spentUsd() - spent, calls: 0 })
      keepWaiting()
      await refresh(planId)
    }
  }

  async function answer(message: string, port: PlanChatPort, signal: AbortSignal): Promise<string> {
    const assistant = await services.assistant(port, conn.models.chat())
    // This assistant can only search and read pages, so there is no action to approve, and this chat has no approve button:
    // without this, a message judged risky (or not judged at all) would stop with a reason and never be answered.
    const result = await assistant.turn(message, { signal, sessionId: `plan:${port.planId()}`, approved: true })
    return answerText(result)
  }

  async function review(port: PlanChatPort, signal: AbortSignal): Promise<string> {
    const done = await reviewPlan({ port, llmClient: llm, model: conn.models.chat(), signal })
    return done.kind === 'reviewed' && done.open.length > 0 ? `${done.text} They are under Issues.` : done.text
  }

  /** Keeps what a change or a draft left waiting and returns its words. */
  function take(outcome: PlanChangeOutcome | PlanDraftOutcome): string {
    pending.current = outcome.kind === 'questions' ? outcome.pending : undefined
    if (outcome.kind === 'proposed') setProposal(outcome.proposal)
    return outcome.text
  }

  const chat = useChatColumn({
    name: 'plan',
    send: (message, turn) => {
      const kind: PlanWorkKind = turn.mode === 'answer' ? 'answer' : 'change'
      return job(kind, turn, async (_id, port) => {
        const done = await runPlanChatTurn({ message, mode: turn.mode, lastReply: lastReply.current, pendingDraft: pending.current, port, llmClient: llm, model: conn.models.chat(), signal: turn.signal })
        // Only the two hand-back outcomes carry no words of their own.
        if ('text' in done) return take(done)
        if (done.kind === 'unread') return `${unreadMessage(done.error, services.backend)}${SKIP_READING}`
        return done.kind === 'answer' ? answer(message, done.port, turn.signal) : review(port, turn.signal)
      })
    },
    mode,
    onMode: (m) => {
      setMode(m)
      void settings.setSetting(MODE_KEY, m)
    },
    modeLabels: MODE_LABELS,
    modeHints: MODE_HINTS,
    model,
    suggestions: conn.models.suggestions,
    onModel,
    kept: {
      load: async () => (await settings.getSetting(LINES_KEY)) as ChatLine[] | undefined,
      save: (lines) => void settings.setSetting(LINES_KEY, lines),
    },
    emptyText: 'Describe your project and Aielia drafts a plan, or tell it what changed.',
    inputPlaceholder: 'Message Aielia',
  })

  useEffect(() => setJobRunning(chat.busy), [chat.busy])
  // Stop takes effect at the job's next step; until then the chat says it was heard.
  const [stopping, setStopping] = useState(false)
  useEffect(() => { if (!chat.busy) setStopping(false) }, [chat.busy])

  return {
    chat: {
      ...chat,
      onStop: () => {
        setStopping(true)
        chat.onStop?.()
      },
      progress: chat.progress && { ...chat.progress, stopping, longNote: 'This one takes a while. You can keep working on the plan.' },
    },
    proposal: proposal && proposal.planId === plan?.id ? proposal : undefined,
    dismissProposal: () => setProposal(undefined),
    /** A removed plan takes what waited for it along; a later plan may get its id. */
    forget: (planId: string) => {
      if (pending.current?.planId === planId) pending.current = undefined
      if (offered.current?.planId === planId) setProposal(undefined)
    },
    /** Puts "Move unfinished work to today" up as a proposal to accept. */
    moveToToday: () => chat.act(async () => {
      if (!current.current.plan) return undefined
      const outcome = await proposeMoveToToday(plans, current.current.plan, localDay())
      if (outcome.kind !== 'proposed') return { text: outcome.text }
      setProposal(outcome.proposal)
      return undefined
    }),
    /** Applies the chosen operations of the waiting proposal; all of them by default. */
    accept: (ops?: WorkplanOperation[]) => chat.act(async () => {
      if (!proposal) return
      let chosen = proposal
      if (ops && ops.length < proposal.change.ops.length) {
        const applied = applyWorkplanOperations(proposal.before, ops, { by: 'model' })
        const preview = await plans.changeBatch(proposal.planId).preview(ops)
        if (!applied.ok || preview.status !== 'ready') return { text: 'Nothing was changed: those changes do not fit the plan on their own.' }
        chosen = { ...proposal, change: { ops, preview }, after: applied.plan }
      }
      const done = await acceptPlanProposal(plans, chosen, localDay())
      setProposal(undefined)
      await refresh(chosen.planId)
      return { text: done.text, record: true }
    }),
    /** A project described on the starting screen: recorded and drafted, as the same words in the chat would be. */
    describe: (text: string) => chat.act(async (turn) => {
      // A description that led to nothing goes back into its box.
      const back = (): void => writeDraft('plan:start', text, '')
      try {
        if (services.noModel) back()
        return await job('draft', turn, async (_id, port) => {
          await recordPlanMessage(text, port, llm, conn.models.chat())
          const outcome = await draftPlanByMessage({ message: text, port, llmClient: llm, model: conn.models.chat(), signal: turn.signal })
          // A failure can come back as words rather than an error: nothing drafted and nothing asked.
          if (outcome.kind !== 'proposed' && outcome.kind !== 'questions') back()
          return take(outcome)
        })
      } catch (e) {
        back()
        throw e
      }
    }, text),
    review: () => chat.act((turn) => job('check', turn, (_id, port) => review(port, turn.signal))),
    breakDown: (taskId: string) => chat.act((turn) => job('draft', turn, async (_id, port) => {
      const title = plan?.tasks.find((t) => t.id === taskId)?.title ?? ''
      return take(await draftPlanByMessage({ message: `Break down the task "${title}".`, taskId, port, llmClient: llm, model: conn.models.chat(), signal: turn.signal }))
    })),
    fix: (issueId: string) => chat.act((turn) => job('change', turn, async (_id, port) => take(await fixPlanIssue(port, issueId)))),
  }
}
