import { admitTurn, classifyTurnEntry, type TurnAdmission, type TurnEntryFields } from './turn-guard'

/** What the start of a turn does, as ports: the app keeps its own trace events, log lines and the stores behind them. */
export interface StartTurnPorts<R> {
  /** The fields of the call that say what kind of entry it is (a new message, a resume, a gate retry, a correction). */
  options: TurnEntryFields
  /** First thing of a turn: per-turn scratch is reset, an in-flight background review is cancelled. */
  start(): void
  traceStart(): void
  /** A call that starts a message (not a resume or a correction): the correction budget is full again and the action list is marked. */
  startMessage(): void
  /** A message not logged or counted before. */
  logUserMessage(): void
  /** The same message run again after a message-level approval. */
  logGateRetry(): void
  /** The spend ceiling check. */
  checkSpend(): Promise<TurnAdmission>
  traceRefused(): void
  /** The result of a turn the ceiling refused (no model call was made). */
  refused(reason: string | undefined): R
}

export type StartTurn<R> = { admitted: true } | { admitted: false; result: R }

/**
 * The start of a turn, in the order the turn has always had: reset, trace, classify the entry, log, then the ceiling check. A call that
 * continues a turn that already passed the check (a resume after an approval, a correction of a delivered reply) is not checked again.
 */
export async function startTurn<R>(ports: StartTurnPorts<R>): Promise<StartTurn<R>> {
  ports.start()
  ports.traceStart()
  const entry = classifyTurnEntry(ports.options)
  if (entry.startsMessage) ports.startMessage()
  if (entry.isNewMessage) ports.logUserMessage()
  if (entry.isGateRetry) ports.logGateRetry()
  const admission = await admitTurn({ exempt: !!ports.options.pendingActionId || !!ports.options.auditRetry, check: ports.checkSpend })
  if (!admission.allowed) {
    ports.traceRefused()
    return { admitted: false, result: ports.refused(admission.reason) }
  }
  return { admitted: true }
}

/** A stop ends a fresh turn only; a resume by id carries on the paused work and is not stopped by the signal of the call. */
export function turnSignal<O extends { pendingActionId?: string; signal?: AbortSignal }>(options: O): AbortSignal | undefined {
  return options.pendingActionId ? undefined : options.signal
}

/** The options of the one automatic correction of a delivered reply: the same call, marked as a correction, with every resume id cleared. */
export function correctionOptions<O extends object>(options: O, sessionId: string): O {
  return { ...options, sessionId, auditRetry: true, approved: undefined, pendingActionId: undefined, pendingClarificationId: undefined, planApprovalId: undefined }
}

/** A correction that paused for the person is a normal correction in progress; any other unfinished result is not accepted. */
export function isAcceptedCorrection(status: string): boolean {
  return status === 'ok' || status === 'needs_approval' || status === 'needs_clarification' || status === 'needs_plan_approval'
}
