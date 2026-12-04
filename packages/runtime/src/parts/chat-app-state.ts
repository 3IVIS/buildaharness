// The state decisions of a chat screen, as pure functions and a reducer: what the live turn looks like while it runs, which entries an undo removes,
// how a card is marked resolved, what to do with a typed message, a saved setting or a declined request while a turn runs, the usage total.
// The screen draws the state and runs the turn; none of this needs React, a ref or a timer. Generic over the entry type.
import type { TokenUsage } from '../llm-client'

/** The running total of token usage: the old total plus this turn's (a cost is added only when this turn has one). */
export function accumulateUsage(prev: TokenUsage | undefined, usage: TokenUsage): TokenUsage {
  return {
    inputTokens: (prev?.inputTokens ?? 0) + usage.inputTokens,
    outputTokens: (prev?.outputTokens ?? 0) + usage.outputTokens,
    costUsd: usage.costUsd !== undefined ? (prev?.costUsd ?? 0) + usage.costUsd : prev?.costUsd,
  }
}

// ---- the live turn

export interface LiveTurnState<P, S> {
  busy: boolean
  progress: P | null
  /** The reply as it streams in; null before the first word. */
  streamingText: string | null
  liveToolSteps: S[]
  /** False while resuming a staged action: it applies what the person already approved and must not be half-done. */
  stoppable: boolean
  startedAt: number | null
}

export type LiveTurnAction<P, S> =
  | { type: 'start'; stoppable: boolean; at: number }
  | { type: 'progress'; progress: P }
  | { type: 'token'; token: string }
  | { type: 'step'; step: S }
  | { type: 'end' }

export function initialLiveTurn<P, S>(): LiveTurnState<P, S> {
  return { busy: false, progress: null, streamingText: null, liveToolSteps: [], stoppable: false, startedAt: null }
}

export function liveTurnReducer<P, S>(state: LiveTurnState<P, S>, action: LiveTurnAction<P, S>): LiveTurnState<P, S> {
  switch (action.type) {
    case 'start':
      return { busy: true, progress: null, streamingText: null, liveToolSteps: [], stoppable: action.stoppable, startedAt: action.at }
    case 'progress':
      return { ...state, progress: action.progress }
    case 'token':
      return { ...state, streamingText: (state.streamingText ?? '') + action.token }
    case 'step':
      return { ...state, liveToolSteps: [...state.liveToolSteps, action.step] }
    case 'end':
      return initialLiveTurn<P, S>()
  }
}

// ---- entries

interface KindedEntry {
  kind: string
  id: string
}

/** Marks the entry with this id and kind as resolved (with any extra fields); every other entry is the same object. */
export function resolveEntry<E extends KindedEntry>(entries: readonly E[], id: string, kind: E['kind'], fields: Partial<E>): E[] {
  return entries.map((e) => (e.id === id && e.kind === kind ? { ...e, ...fields } : e))
}

interface UndoableEntry {
  kind: string
  resolution?: string
  pendingActionId?: string
}

/**
 * What an undo removes from the screen. A turn that was waiting for approval: the last approval card (no reply was ever added). A finished turn: the last
 * reply and the person's message before it. A declined message-level gate counts as an exchange: its card stands where the reply would be.
 */
export function removeUndoneEntries<E extends UndoableEntry>(entries: readonly E[], wasPendingApproval: boolean): E[] {
  const kinds = entries.map((e) => e.kind)
  if (wasPendingApproval) {
    const approvalIdx = kinds.lastIndexOf('approval')
    return approvalIdx === -1 ? [...entries] : entries.filter((_, i) => i !== approvalIdx)
  }
  let replyIdx = entries.length - 1
  while (replyIdx >= 0) {
    const e = entries[replyIdx]!
    if (e.kind === 'assistant' || (e.kind === 'approval' && e.resolution === 'denied' && !e.pendingActionId)) break
    replyIdx--
  }
  if (replyIdx === -1) return [...entries]
  let userIdx = replyIdx - 1
  while (userIdx >= 0 && kinds[userIdx] !== 'user') userIdx--
  return entries.filter((_, i) => i !== replyIdx && i !== userIdx)
}

/** The stored conversation as entries again (text only: cards and run details are not stored); empty when nothing is stored. */
export function restoredEntries<E>(
  stored: readonly { role: string; content: string }[],
  make: (kind: 'user' | 'assistant', content: string) => E,
): E[] {
  return stored.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => make(m.role === 'user' ? 'user' : 'assistant', m.content))
}

// ---- what to do with input

export type SubmitDecision = 'ignore' | 'need_setup' | 'queue' | 'send'

/** What a typed message does, once it is known not to be a command: no key yet asks for setup; an empty one is ignored; while busy it steers only when steering is on. */
export function decideSubmit(args: { message: string; keyMissing: boolean; busy: boolean; steeringEnabled: boolean }): SubmitDecision {
  if (args.keyMissing) return 'need_setup'
  if (!args.message) return 'ignore'
  if (args.busy) return args.steeringEnabled ? 'queue' : 'ignore'
  return 'send'
}

/** The command word and the arguments of a message that starts with a slash word ("/project a b" gives "/project" and ["a", "b"]). */
export function splitCommand(message: string): { command: string; args: string[] } {
  const [command = '', ...args] = message.trim().split(/\s+/)
  return { command, args }
}

/** Whether a saved setting waits for the running turn to end (rebuilding the assistant mid-turn would pull it out from under the turn) or applies now. */
export function settingsSaveTiming(args: { turnRunning: boolean; busy: boolean }): 'queue' | 'apply' {
  return args.turnRunning || args.busy ? 'queue' : 'apply'
}

/** Settings queued during a turn are merged, the later value of a key winning. */
export function mergeQueuedSettings<C extends object>(queued: Partial<C> | null, patch: Partial<C>): Partial<C> {
  return { ...queued, ...patch }
}

/** What a declined request does: a staged action must resume (to be discarded); a message-level gate is only recorded, now, or after the running turn ends. */
export function declineHandling(args: { pendingActionId?: string; turnRunning: boolean }): 'resume' | 'defer_record' | 'record' {
  if (args.pendingActionId) return 'resume'
  return args.turnRunning ? 'defer_record' : 'record'
}

/** Messages sent while a turn runs: added to the queue, in order. */
export function enqueueMessage<T>(queue: readonly T[], item: T): T[] {
  return [...queue, item]
}

// ---- the end of a turn

export interface TurnEndPlan<Q, D, C> {
  /** Messages sent during the turn: they join the transcript now, after the reply, never above it. */
  releaseQueued: Q[]
  /** Message-level declines recorded when the turn ends, so the pair never lands inside the turn's own messages. */
  recordDeclines: D[]
  /** Settings saved during the turn, applied now. */
  applySettings: Partial<C> | null
  /** Leftover steering messages are sent as ordinary follow-up turns. */
  drainSteering: boolean
}

/** What to do the moment a turn ends, from what was held back while it ran. */
export function planTurnEnd<Q, D, C extends object>(held: { queuedMessages: readonly Q[]; declines: readonly D[]; settings: Partial<C> | null; steeringEnabled: boolean }): TurnEndPlan<Q, D, C> {
  return { releaseQueued: [...held.queuedMessages], recordDeclines: [...held.declines], applySettings: held.settings, drainSteering: held.steeringEnabled }
}

/** The fields of the error entry a failed or impossible turn leaves, so Retry can send the same request again. */
export function retryFields(message: string, approved: boolean, pendingActionId?: string): { retryable: true; retryMessage: string; retryApproved: boolean; retryPendingActionId: string | undefined } {
  return { retryable: true, retryMessage: message, retryApproved: approved, retryPendingActionId: pendingActionId }
}

// ---- what a finished turn leaves on the screen

/** The parts of a presented turn this needs (the app's presentation type has these and more). */
export interface ShownTurnLike {
  kind: string
  text?: string
  riskLevel?: unknown
  hints?: { contradictionNotice?: string; reviewNotice?: string; auditNotice?: string; pausedNote?: string }
  reason?: string
  pendingActionId?: string
  pendingActionKind?: unknown
  planApprovalId?: string
  planApproval?: unknown
  pendingClarificationId?: string
  questions?: unknown
}

/** The parts of a turn result a reply entry carries along. */
export interface ReplyResultFields {
  trace?: unknown
  harnessSkipped?: boolean
  sources?: unknown
  planStatus?: unknown
  nextSteps?: unknown
  answerClaim?: unknown
  proposerKind?: unknown
}

export type TurnEntryDraft = { kind: string; [field: string]: unknown }

/**
 * The entry a finished turn leaves in the conversation, without its id: a reply with its notices, a stop marker, an approval, plan approval or clarification card,
 * or an escalation (also for a plan approval whose tasks were not handed over, since the card needs them to draw).
 */
export function turnEntryFor(shown: ShownTurnLike, message: string, ctx: { result: ReplyResultFields; toolSteps: readonly unknown[]; memoryInjection: unknown; defaultEscalationReason: string }): TurnEntryDraft {
  switch (shown.kind) {
    case 'reply':
      return {
        kind: 'assistant',
        content: shown.text ?? '',
        riskLevel: shown.riskLevel,
        trace: ctx.result.trace,
        harnessSkipped: ctx.result.harnessSkipped,
        sources: ctx.result.sources,
        toolSteps: ctx.toolSteps.length > 0 ? [...ctx.toolSteps] : undefined,
        planStatus: ctx.result.planStatus,
        nextSteps: ctx.result.nextSteps,
        answerClaim: ctx.result.answerClaim,
        memoryInjection: ctx.memoryInjection,
        proposerKind: ctx.result.proposerKind,
        contradictionNotice: shown.hints?.contradictionNotice,
        reviewNotice: shown.hints?.reviewNotice,
        auditNotice: shown.hints?.auditNotice,
        pausedNote: shown.hints?.pausedNote,
      }
    case 'cancelled':
      return { kind: 'stopped' }
    case 'approval':
      return { kind: 'approval', pendingMessage: message, reason: shown.reason, riskLevel: shown.riskLevel, pendingActionId: shown.pendingActionId, pendingActionKind: shown.pendingActionKind }
    case 'plan_approval':
      if (shown.planApproval) return { kind: 'plan_approval', pendingMessage: message, planApprovalId: shown.planApprovalId, planApproval: shown.planApproval, riskLevel: shown.riskLevel }
      return { kind: 'escalation', reason: shown.reason ?? ctx.defaultEscalationReason, pendingMessage: message }
    case 'clarification':
      return { kind: 'clarification', pendingMessage: message, pendingClarificationId: shown.pendingClarificationId, questions: shown.questions, riskLevel: shown.riskLevel }
    default:
      // An escalation (its own reason, or the default when the presentation carries none).
      return { kind: 'escalation', reason: shown.kind === 'escalation' ? (shown.reason as string) : (shown.reason ?? ctx.defaultEscalationReason), pendingMessage: message }
  }
}

/** Whether a reply turn updates the plan strip and the usage totals (only a reply does). */
export const isReplyEntry = (shown: { kind: string }): boolean => shown.kind === 'reply'

// ---- health checks

/**
 * The health checks a screen shows: the surface's own (a plain browser: the proxy and the web search; the desktop: the model CLI, the workspace and the data
 * folder), then the memory checks. The memory checks are read first, as the CLI's /doctor does; each group is the caller's.
 */
export async function gatherHealthChecks<C>(args: { isDesktop: boolean; memory: () => Promise<C[]>; browser: () => Promise<C[]>; desktop: () => Promise<C[]> }): Promise<C[]> {
  const memory = await args.memory()
  return [...(await (args.isDesktop ? args.desktop() : args.browser())), ...memory]
}
