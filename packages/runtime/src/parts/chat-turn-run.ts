// What a chat screen does around one model turn, over ports: tell the user when there is no assistant, start the live turn, call the assistant with the
// callbacks that feed the live state, show what the turn presented, refresh the plan views, turn a failure into an error entry Retry can resend, and at the
// end release what was held back while the turn ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue). The screen
// holds the state and the JSX; the order of the calls is decided here. Methods in the port types are bivariant on purpose, so a service with wider
// parameter types fits.
import { planTurnEnd, retryFields } from './chat-app-state'

/** What a turn is asked to do beyond the message: a resume of something staged, an answer, a plan decision. */
export interface RunTurnRequest<Answer = unknown, Decision = string, Edits = unknown> {
  approved: boolean
  pendingActionId?: string
  pendingClarificationId?: string
  clarificationAnswer?: Answer
  planApprovalId?: string
  planDecision?: Decision
  planEdits?: Edits
  /** "Just answer" was chosen: nothing is changed on this turn. */
  answerOnly?: boolean
}

export const STARTING_UP_LINE = 'Aielia is still starting up — try again in a moment.'

/** A line the screen adds; it gives it an id (a held message keeps its own). */
export type ChatEntryDraft = { id?: string } & Record<string, unknown>

export interface RunTurnPorts<Assistant, Result, Step, Progress, Held extends { id: string; content: string }, Decline extends { message: string; reason: string }, Settings extends object> {
  assistant(): Assistant | null
  /** Why there is no assistant, when it is not only that it is still starting (an unusable saved limit). */
  startupProblem(): string | undefined
  /** The message is going to the model (the screen remembers the addresses in it). */
  sending(message: string): void
  setAbort(abort: AbortController | null): void
  sessionId(): string
  steeringChannel(): unknown
  live(action: { type: 'start'; stoppable: boolean; at: number } | { type: 'progress'; progress: Progress } | { type: 'token'; token: string } | { type: 'step'; step: Step } | { type: 'end' }): void
  /** The tasks of a plan the progress reports, for the live plan view. */
  livePlanTasks?(progress: Progress): void
  /** The turn is over: refresh the plan banner state and the plan graph. */
  afterTurn(assistant: Assistant): void
  /** What the turn result shows, decided by the shared presentation: the entry to add, and whether it is a reply. */
  present(result: Result, message: string, steps: Step[], assistant: Assistant): { draft: ChatEntryDraft; isReply: boolean }
  /** A reply was shown: the plan strip and the usage lines. */
  onReply(result: Result): void
  classify(error: unknown): { message: string; retryable: boolean }
  addEntry(draft: ChatEntryDraft): void
  /** What was held back while the turn ran, taken (the declines are emptied). */
  heldBack(): { queuedMessages: readonly Held[]; declines: readonly Decline[]; settings: Partial<Settings> | null; steeringEnabled: boolean }
  clearQueuedMessages(): void
  clearQueuedSettings(): void
  recordDecline(message: string, reason: string): void
  saveSettings(patch: Partial<Settings>): void
  drainSteering(): void
  now?(): number
  logError?(label: string, error: unknown): void
}

/** The assistant's `turn`, for the part: the options are what a screen passes. */
export interface TurnCapable<Result> {
  turn(message: string, options: any): Promise<Result>
}

export async function runChatTurn<Assistant extends TurnCapable<Result>, Result, Step, Progress, Held extends { id: string; content: string }, Decline extends { message: string; reason: string }, Settings extends object>(
  p: RunTurnPorts<Assistant, Result, Step, Progress, Held, Decline, Settings>,
  message: string,
  request: RunTurnRequest,
): Promise<void> {
  const { approved, pendingActionId } = request
  const assistant = p.assistant()
  if (!assistant) {
    p.addEntry({ kind: 'error', content: p.startupProblem() ?? STARTING_UP_LINE, ...retryFields(message, approved, pendingActionId) })
    return
  }
  p.sending(message)
  const abort = new AbortController()
  p.setAbort(abort)
  p.live({ type: 'start', stoppable: !pendingActionId, at: (p.now ?? Date.now)() })
  const steps: Step[] = []
  try {
    const result = await assistant.turn(message, {
      signal: abort.signal,
      sessionId: p.sessionId(),
      approved,
      pendingActionId,
      pendingClarificationId: request.pendingClarificationId,
      clarificationAnswer: request.clarificationAnswer,
      planApprovalId: request.planApprovalId,
      planDecision: request.planDecision,
      planEdits: request.planEdits,
      ...(request.answerOnly ? { answerOnly: true } : {}),
      onProgress: (progress: Progress) => {
        p.live({ type: 'progress', progress })
        p.livePlanTasks?.(progress)
      },
      onToken: (token: string) => p.live({ type: 'token', token }),
      onToolStep: (step: Step) => {
        steps.push(step)
        p.live({ type: 'step', step })
      },
      steeringChannel: p.steeringChannel(),
    })
    p.afterTurn(assistant)
    const { draft, isReply } = p.present(result, message, steps, assistant)
    p.addEntry(draft)
    if (isReply) p.onReply(result)
  } catch (err) {
    // The raw error is otherwise shown nowhere (the friendly copy is often too coarse to debug from).
    ;(p.logError ?? ((label, e) => console.error(label, e)))('[assistant turn failed]', err)
    const { message: content, retryable } = p.classify(err)
    p.addEntry({ kind: 'error', content, ...retryFields(message, approved, pendingActionId), retryable })
  } finally {
    p.setAbort(null)
    p.live({ type: 'end' })
    const end = planTurnEnd({ ...p.heldBack() })
    if (end.releaseQueued.length > 0) {
      p.clearQueuedMessages()
      for (const m of end.releaseQueued) p.addEntry({ id: m.id, kind: 'user', content: m.content })
    }
    for (const declined of end.recordDeclines) p.recordDecline(declined.message, declined.reason)
    p.clearQueuedSettings()
    if (end.applySettings) p.saveSettings(end.applySettings)
    if (end.drainSteering) p.drainSteering()
  }
}
