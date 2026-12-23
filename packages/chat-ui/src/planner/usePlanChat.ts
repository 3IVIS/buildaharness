import { useEffect, useRef, useState } from 'react'
import { acceptPlanProposal, applyWorkplanOperations, draftPlanByMessage, fixPlanIssue, planWorkPlan, proposeMoveToToday, reviewPlan, runPlanChatTurn, type PlanChatPort, type PlanChangeOutcome, type PlanDraftOutcome, type PlanDraftPending, type PlanProposal, type PlanWorkKind, type Workplan, type WorkplanOperation } from '@buildaharness/aielia'
import { chatModeOf, type ChatModeId } from '@buildaharness/runtime'
import { useChatColumn, type ChatReply, type ChatTurn } from '../shared-ui/useChatColumn'
import { answerText } from '../shared-ui/answer-text'
import { localDay } from './Outline'
import type { PlanServices } from './plan-services'

const MODE_KEY = 'planner:chat-mode'

const MODE_LABELS: Record<ChatModeId, string> = { auto: 'Auto (from your message)', answer: 'Just answer', suggest: 'Suggest changes', change: 'Change the plan' }
const OFF = 'Automatic detection is off until you choose Auto again: '
const MODE_HINTS: Record<ChatModeId, string> = {
  auto: 'Auto: Aielia reads each message and decides whether to change the plan, propose changes, draft, review or only answer. Choosing any other mode turns this detection off.',
  answer: `${OFF}every message is only answered and the plan is never changed.`,
  suggest: `${OFF}any change becomes proposals to accept or reject.`,
  change: `${OFF}changes are applied, with a preview for the larger ones and undo.`,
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
}

/** The Plan screen's chat: messages, the toolbar's jobs, and the proposal waiting to be accepted. */
export function usePlanChat({ services, plan, selected, model, onModel, createPlan, refresh }: PlanChatOptions) {
  const { plans, settings, connection: conn, activity } = services
  const [mode, setMode] = useState<ChatModeId>('auto')
  const [proposal, setProposal] = useState<PlanProposal | undefined>()
  const pending = useRef<PlanDraftPending | undefined>(undefined)
  const lastReply = useRef<string | undefined>(undefined)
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
    const started = Date.now()
    const spent = conn.spentUsd()
    let outcome: 'done' | 'stopped' | 'failed' = 'failed'
    turn.progress('Working on the plan', planWorkPlan(kind))
    const planId = current.current.plan ?? (await createPlan())
    try {
      const text = await run(planId, await portFor(planId))
      outcome = 'done'
      lastReply.current = text
      return { text, model: conn.models.chat() }
    } finally {
      if (turn.signal.aborted) outcome = 'stopped'
      await activity.record({ kind, at: new Date(started).toISOString(), ms: Date.now() - started, outcome, usd: conn.spentUsd() - spent, calls: 0 })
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
    const done = await reviewPlan({ port, llmClient: conn.llm, model: conn.models.chat(), signal })
    return done.kind === 'reviewed' && done.open.length > 0 ? `${done.text} They are under Issues.` : done.text
  }

  /** Keeps what a change or a draft left waiting and returns its words. */
  function take(outcome: PlanChangeOutcome | PlanDraftOutcome): string {
    pending.current = outcome.kind === 'questions' ? outcome.pending : undefined
    if (outcome.kind === 'proposed') setProposal(outcome.proposal)
    return outcome.text
  }

  const chat = useChatColumn({
    send: (message, turn) => {
      const kind: PlanWorkKind = turn.mode === 'answer' ? 'answer' : 'change'
      return job(kind, turn, async (_id, port) => {
        const done = await runPlanChatTurn({ message, mode: turn.mode, lastReply: lastReply.current, pendingDraft: pending.current, port, llmClient: conn.llm, model: conn.models.chat(), signal: turn.signal })
        // Only the two hand-back outcomes carry no words of their own.
        if ('text' in done) return take(done)
        return done.kind === 'answer' ? answer(message, port, turn.signal) : review(port, turn.signal)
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
    emptyText: 'Describe your project and Aielia drafts a plan, or tell it what changed.',
    inputPlaceholder: 'Message Aielia',
  })

  return {
    chat,
    proposal: proposal && proposal.planId === plan?.id ? proposal : undefined,
    dismissProposal: () => setProposal(undefined),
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
    review: () => chat.act((turn) => job('check', turn, (_id, port) => review(port, turn.signal))),
    breakDown: (taskId: string) => chat.act((turn) => job('draft', turn, async (_id, port) => {
      const title = plan?.tasks.find((t) => t.id === taskId)?.title ?? ''
      return take(await draftPlanByMessage({ message: `Break down the task "${title}".`, taskId, port, llmClient: conn.llm, model: conn.models.chat(), signal: turn.signal }))
    })),
    fix: (issueId: string) => chat.act((turn) => job('change', turn, async (_id, port) => take(await fixPlanIssue(port, issueId)))),
  }
}
