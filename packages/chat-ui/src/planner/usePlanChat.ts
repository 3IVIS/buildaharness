import { useMemo, useRef, useState } from 'react'
import { acceptPlanProposal, applyWorkplanOperations, draftPlanByMessage, fixPlanIssue, namePlanTasks, unreadMessage, planWorkPlan, proposeMoveToToday, recordPlanMessage, reviewPlan, runPlanChatTurn, type PlanChatPort, type PlanChangeOutcome, type PlanDraftOutcome, type PlanDraftPending, type PlanProposal, type PlanWorkKind, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import { SpendCapReachedError } from '@buildaharness/runtime'
import type { ChatReply, ChatTurn } from '../shared-ui/useChatColumn'
import { proposingModes, readableReplies, useProposingChat, useWaiting } from '../shared-ui/useProposingChat'
import { answerText } from '../shared-ui/answer-text'
import { writeDraft } from '../shared-ui/drafts'
import { localDay } from '../shared-ui/dates'
import type { PlanServices } from './plan-services'

const MODE_KEY = 'planner:chat-mode'
const LINES_KEY = 'planner:chat-lines'
const WAITING_KEY = 'planner:chat-waiting'

const SKIP_READING = ' Send it again, or choose "Just answer" or "Change the plan" in the box below to skip the reading.'
export const NEEDS_KEY = 'Aielia needs your model key to do this.'

const MODES = proposingModes('Change the plan', {
  auto: 'change the plan, propose changes, draft, review or only answer',
  answer: 'the plan is never changed',
  suggest: 'any change becomes proposals to accept or reject',
  change: 'changes are applied, with a preview for the larger ones and undo.',
})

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
  // The chat's lines and waiting proposals are saved behind the person's back: a save that fails is said, until one works again.
  const [notKept, setNotKept] = useState<string | undefined>()
  const memory = useMemo(() => ({
    get: (key: string) => settings.getSetting(key),
    set: (key: string, value: unknown) => settings.setSetting(key, value ?? undefined).then(
      () => setNotKept(undefined),
      (e: unknown) => setNotKept(`The chat could not be saved, so it may be gone after a reload. ${e instanceof Error ? e.message : String(e)}`),
    ),
  }), [settings])
  const waiting = useWaiting<PlanProposal, PlanDraftPending>(memory, WAITING_KEY, plan?.id, { proposal: (p) => p.planId, pending: (q) => q.planId })
  const { setProposal, lastReply } = waiting
  const proposal = waiting.proposalOf(plan?.id)
  const current = useRef<{ plan?: string; selected?: string }>({})
  current.current = { plan: plan?.id, selected }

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
      const text = namePlanTasks(said, before, await plans.load(planId), waiting.proposalOf(planId)?.after)
      outcome = 'done'
      lastReply.current = text
      return { text, model: conn.models.chat() }
    } finally {
      if (turn.signal.aborted) outcome = 'stopped'
      await activity.record({ kind, at: new Date(started).toISOString(), ms: Date.now() - started, outcome, usd: conn.spentUsd() - spent, calls: 0 })
      waiting.keep()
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
  function take(planId: string, outcome: PlanChangeOutcome | PlanDraftOutcome): string {
    waiting.setPending(planId, outcome.kind === 'questions' ? outcome.pending : undefined)
    if (outcome.kind === 'proposed') setProposal(outcome.proposal.planId, outcome.proposal)
    return outcome.text
  }

  const chat = useProposingChat({
    name: 'plan',
    memory,
    linesKey: LINES_KEY,
    readWaiting: waiting.read,
    mode: { load: () => settings.getSetting(MODE_KEY), save: (m) => settings.setSetting(MODE_KEY, m) },
    modes: MODES,
    longNote: 'This one takes a while. You can keep working on the plan.',
    send: (message, turn) => {
      const kind: PlanWorkKind = turn.mode === 'answer' ? 'answer' : 'change'
      // Set when the message came to nothing, so it goes back into the box.
      let again = false
      return job(kind, turn, async (id, port) => {
        const done = await runPlanChatTurn({ message, mode: turn.mode, lastReply: lastReply.current, pendingDraft: waiting.pendingOf(id), port, llmClient: llm, model: conn.models.chat(), signal: turn.signal })
        // Only the two hand-back outcomes carry no words of their own.
        again = (done.kind === 'unchanged' && !!done.failed) || done.kind === 'unread'
        if ('text' in done) return take(id, done)
        if (done.kind === 'unread') return `${unreadMessage(done.error, services.backend)}${done.error instanceof SpendCapReachedError ? '' : SKIP_READING}`
        return done.kind === 'answer' ? answer(message, done.port, turn.signal) : review(port, turn.signal)
      }).then((reply) => (again ? { ...reply, again } : reply))
    },
    model,
    suggestions: conn.models.suggestions,
    onModel,
    emptyText: 'Describe your project and Aielia drafts a plan, or tell it what changed.',
  })

  return {
    chat,
    notKept,
    proposal,
    dismissProposal: () => { if (proposal) setProposal(proposal.planId, undefined) },
    /** A removed plan takes what waited for it along; a later plan may get its id. */
    forget: waiting.forget,
    /** Puts "Move unfinished work to today" up as a proposal to accept. */
    moveToToday: () => chat.act(async () => {
      if (!current.current.plan) return undefined
      const outcome = await proposeMoveToToday(plans, current.current.plan, localDay())
      if (outcome.kind !== 'proposed') return { text: outcome.text }
      setProposal(outcome.proposal.planId, outcome.proposal)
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
        // The new preview is of the plan as it is now. It keeps the suggestion's own revision, so a plan changed since is refused as for the whole.
        const basis = proposal.change.preview
        chosen = { ...proposal, change: { ops, preview: basis.status === 'ready' ? { ...preview, revision: basis.revision } : preview }, after: applied.plan }
      }
      const done = await acceptPlanProposal(plans, chosen, localDay())
      setProposal(chosen.planId, undefined)
      await refresh(chosen.planId)
      return { text: done.text, record: true }
    }),
    /** A project described on the starting screen: recorded and drafted, as the same words in the chat would be. */
    describe: (text: string) => chat.act(async (turn) => {
      // A description that led to nothing goes back into its box.
      const back = (): void => writeDraft('plan:start', text, '')
      try {
        if (services.noModel) back()
        return await job('draft', turn, async (id, port) => {
          await recordPlanMessage(text, port, llm, conn.models.chat())
          const outcome = await draftPlanByMessage({ message: text, port, llmClient: llm, model: conn.models.chat(), signal: turn.signal })
          // A failure can come back as words rather than an error: nothing drafted and nothing asked.
          if (outcome.kind !== 'proposed' && outcome.kind !== 'questions') back()
          return take(id, outcome)
        })
      } catch (e) {
        back()
        throw e
      }
    }, text),
    review: () => chat.act((turn) => job('check', turn, (_id, port) => review(port, turn.signal))),
    breakDown: (taskId: string) => chat.act((turn) => job('draft', turn, async (id, port) => {
      const title = plan?.tasks.find((t) => t.id === taskId)?.title ?? ''
      return take(id, await draftPlanByMessage({ message: `Break down the task "${title}".`, taskId, port, llmClient: llm, model: conn.models.chat(), signal: turn.signal }))
    })),
    fix: (issueId: string) => chat.act((turn) => job('change', turn, async (id, port) => take(id, await fixPlanIssue(port, issueId)))),
  }
}
