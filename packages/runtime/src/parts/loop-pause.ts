import { resolveLoopStop, type LoopStop, type PlainStageTraceEvent } from './turn-stages'

/** The callbacks of a live turn that a resumed tool loop keeps using. */
export interface LiveCallbacks<Tok, Step> {
  onToken?: (token: Tok) => void
  onToolStep?: (step: Step) => void
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface LoopPausePorts<R, Plan extends { trustApprovedSteps?: boolean; tasks: { id: string }[] }, Tok, Step, Resume, Cl> {
  /** Resumes a staged action by id with the options for a further pause. */
  resolveAction(sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string, resume: Resume): Promise<R>
  /** The options a resumed loop needs: the live callbacks and how a further pause becomes a result. */
  resumeOptions(live: LiveCallbacks<Tok, Step>, handleLoopPause: (stop: LoopStop) => Promise<R>): Resume
  appendUserMessage(sessionId: string, transcriptKey: string, userMessage: string): Promise<unknown>
  trace(event: PlainStageTraceEvent): void
  approvalRequested(sessionId: string, content: string): void
  skipPermissions: boolean
  /** The result of a stop that waits for an approval. */
  needsApproval(stop: Extract<LoopStop, { kind: 'needs_approval' }>): R
  /** The result of a loop that gave up; `classification` is the turn's, or the high-risk stand-in of a resume. */
  escalated(stop: Extract<LoopStop, { kind: 'escalated' }>, classification: Cl): R
  /** The classification a resumed pause is read under (a tool-call-level gate is consequential whatever the message said). */
  resumedClassification: Cl
}

export interface LoopPause<R, Plan, Tok, Step, Resume, Cl> {
  /** What continuing a paused tool loop after an approval needs. */
  loopResumeOptions(sessionId: string, transcriptKey: string, userMessage: string, live: LiveCallbacks<Tok, Step>, activePlan?: Plan | null, currentTaskId?: string): Resume
  /** The turn result of a tool loop that stopped (a staged action waits for approval, or the loop gave up), shared by the flat, batch and harness-driven loops. */
  buildPauseResult(sessionId: string, transcriptKey: string, userMessage: string, stop: LoopStop, classification: Cl, activePlan?: Plan | null, currentTaskId?: string, live?: LiveCallbacks<Tok, Step> & { resumed?: boolean }): Promise<R>
}

/**
 * The two functions that call each other when a tool loop stops: the result of the stop (waiting, applied at once under the skip switch or for
 * the running step of a trust-approved plan, or escalated), and the options that resume a loop after an approval, whose own further pause
 * comes back to the first. A pause reached while resuming belongs to a turn whose user message was already recorded.
 */
export function createLoopPause<R, Plan extends { trustApprovedSteps?: boolean; tasks: { id: string }[] }, Tok, Step, Resume, Cl>(
  ports: LoopPausePorts<R, Plan, Tok, Step, Resume, Cl>,
): LoopPause<R, Plan, Tok, Step, Resume, Cl> {
  const loopResumeOptions: LoopPause<R, Plan, Tok, Step, Resume, Cl>['loopResumeOptions'] = (sessionId, transcriptKey, userMessage, live, activePlan, currentTaskId) =>
    ports.resumeOptions(live, (stop) => buildPauseResult(sessionId, transcriptKey, userMessage, stop, ports.resumedClassification, activePlan, currentTaskId, { ...live, resumed: true }))
  const buildPauseResult: LoopPause<R, Plan, Tok, Step, Resume, Cl>['buildPauseResult'] = (sessionId, transcriptKey, userMessage, stop, classification, activePlan, currentTaskId, live = {}) =>
    resolveLoopStop<R>(stop, {
      resumed: live.resumed === true,
      appendUserMessage: () => ports.appendUserMessage(sessionId, transcriptKey, userMessage),
      trace: (event) => ports.trace(event),
      approvalRequested: (content) => ports.approvalRequested(sessionId, content),
      skipPermissions: ports.skipPermissions,
      trust: { plan: activePlan, currentTaskId },
      approve: (pendingActionId) => ports.resolveAction(sessionId, transcriptKey, pendingActionId, true, userMessage, loopResumeOptions(sessionId, transcriptKey, userMessage, live, activePlan, currentTaskId)),
      needsApproval: (s) => ports.needsApproval(s),
      escalated: (s) => ports.escalated(s, classification),
    })
  return { loopResumeOptions, buildPauseResult }
}
