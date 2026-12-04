import { EscalationHalt, validateAskResponse, type AskQuestion, type AskResponse, type CallerUpdate, type UpdateChannel } from '@buildaharness/harness'

/*
 * Staged clarification, resolved by id: when a turn must ask the person structured questions, the questions and everything needed to
 * carry on are stored under one id; the answer comes back by that id, is validated against exactly the questions that were staged (never
 * coerced), is folded into the paused run through a one-shot update channel, and the run resumes. A follow-up question raised while
 * resuming is staged the same way. What is stored (the app's classification, plan, facts) and what a result looks like are the app's, given
 * as type parameters and ports.
 */

/** Everything needed to re-drive the paused run once the person answers; stored beside the questions. */
export interface AskPendingState<C, P, F> {
  sessionId: string
  questions: AskQuestion[]
  classification: C
  activePlan: P | null
  facts: F[]
  draftReply: string
}

/** A one-shot update channel: hands the person's answer to the run exactly once, on its first poll after the run resumes. */
export class OneShotAnswerChannel implements UpdateChannel {
  private consumed = false
  constructor(private readonly pendingUpdate: Record<string, unknown>) {}
  poll(): CallerUpdate | null {
    if (this.consumed) return null
    this.consumed = true
    return { pending_update: this.pendingUpdate, constraints_changed: true }
  }
}

/** Where staged clarifications are kept. */
export interface AskPendingStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

/** What a hand-off to the ordinary turn carries: the validated answer as the turn's message. */
export interface AskHandOff {
  fallThrough: true
  answerText: string
}

/** The result shapes a clarification produces, and the work the app does around it. */
export interface AskClarificationPorts<C extends { riskLevel: string }, P, F, R> {
  store: AskPendingStore
  /** Appends the user message of the turn that raised the questions to the transcript. */
  appendUserMessage(sessionId: string, transcriptKey: string, content: string): Promise<unknown>
  /** Reports the escalation (a trace event). */
  onEscalation(reason: string): void
  /** Turns an answer into the text recorded as the turn's message. */
  formatAnswer(questions: AskQuestion[], response: AskResponse): string
  /** Throws the reason when the response does not fit exactly the questions; the part's own check by default. */
  validate?(questions: AskQuestion[], response: AskResponse): void
  /** Drops the paused run (used when the answer is handed to the ordinary turn). */
  discardPausedRun(sessionId: string): Promise<unknown>
  /**
   * Resumes the paused run with the answer folded in through `channel`, and builds the turn's result. A structured-question escalation
   * is thrown as `EscalationHalt` and handled by the part.
   */
  resumeRun(params: { staged: AskPendingState<C, P, F>; sessionId: string; transcriptKey: string; answerText: string; channel: UpdateChannel; askModeEnabled: boolean }): Promise<R>
  /** The turn's result for an escalation that carries no questions (or with the mode off). */
  escalatedResult(params: { sessionId: string; transcriptKey: string; userMessage: string; err: EscalationHalt; classification: C }): R | Promise<R>
  /** The result of a stage: questions staged and waiting. */
  needsClarification(params: { pendingClarificationId: string; questions: AskQuestion[]; riskLevel: string; reason?: string }): R
  /** The result for an id that is not pending (or belongs to another session). */
  notPending(): R
  /** A new id for a staged batch. */
  newId?(): string
  /** The key a staged batch is kept under. Default `ask-pending:<id>`. */
  pendingKey?(id: string): string
}

/** Stages structured questions and resolves them by id. */
export class AskClarification<C extends { riskLevel: string }, P, F, R> {
  constructor(private readonly ports: AskClarificationPorts<C, P, F, R>) {}

  private key(id: string): string {
    return this.ports.pendingKey ? this.ports.pendingKey(id) : `ask-pending:${id}`
  }

  /** Stages a batch of questions and returns the waiting result. */
  async stageAndRespond(params: {
    sessionId: string
    transcriptKey: string
    userMessage: string
    questions: AskQuestion[]
    classification: C
    activePlan: P | null
    facts: F[]
    draftReply: string
  }): Promise<R> {
    const { sessionId, transcriptKey, userMessage, questions, classification, activePlan, facts, draftReply } = params
    const id = this.ports.newId ? this.ports.newId() : crypto.randomUUID()
    const staged: AskPendingState<C, P, F> = { sessionId, questions, classification, activePlan, facts, draftReply }
    await this.ports.store.set(this.key(id), staged)
    await this.ports.appendUserMessage(sessionId, transcriptKey, userMessage)
    this.ports.onEscalation(`needs_clarification: ${questions.map((q) => q.question).join(' | ')}`)
    return this.ports.needsClarification({ pendingClarificationId: id, questions, riskLevel: classification.riskLevel })
  }

  /**
   * Resolves a staged clarification by id. No answer, or one that does not validate against exactly the staged questions, leaves the turn
   * waiting (fail closed). With `handOffToOrdinaryTurn` the validated answer goes to the ordinary turn and the paused run is discarded.
   */
  async resolvePending(
    sessionId: string,
    transcriptKey: string,
    pendingClarificationId: string,
    response: AskResponse | undefined,
    askModeEnabled: boolean,
    handOffToOrdinaryTurn = false,
  ): Promise<R | AskHandOff> {
    const staged = (await this.ports.store.get(this.key(pendingClarificationId))) as AskPendingState<C, P, F> | undefined
    // A staged batch resolves only inside the session that staged it.
    if (!staged || staged.sessionId !== sessionId) return this.ports.notPending()
    const waiting = (reason: string): R => this.ports.needsClarification({ pendingClarificationId, questions: staged.questions, riskLevel: staged.classification.riskLevel, reason })
    if (!response) return waiting('No answer was provided.')
    try {
      (this.ports.validate ?? validateAskResponse)(staged.questions, response)
    } catch (err) {
      return waiting(err instanceof Error ? err.message : String(err))
    }
    await this.ports.store.delete(this.key(pendingClarificationId))
    const answerText = this.ports.formatAnswer(staged.questions, response)
    if (handOffToOrdinaryTurn) {
      await this.ports.discardPausedRun(sessionId)
      return { fallThrough: true, answerText: `Answer to your question: ${answerText}` }
    }
    const channel = new OneShotAnswerChannel({ clarification_answers: response.answers, ask_questions: staged.questions })
    try {
      return await this.ports.resumeRun({ staged, sessionId, transcriptKey, answerText, channel, askModeEnabled })
    } catch (err) {
      if (err instanceof EscalationHalt) {
        // A follow-up batch (or any other structured-question escalation hit while resuming) is staged exactly as the first was.
        if (err.blocker.questions && err.blocker.questions.length > 0 && askModeEnabled) {
          return this.stageAndRespond({
            sessionId, transcriptKey, userMessage: answerText, questions: err.blocker.questions,
            classification: staged.classification, activePlan: staged.activePlan, facts: staged.facts, draftReply: staged.draftReply,
          })
        }
        return this.ports.escalatedResult({ sessionId, transcriptKey, userMessage: answerText, err, classification: staged.classification })
      }
      throw err
    }
  }
}

/** An `AskClarification` over the given ports. */
export function createAskClarification<C extends { riskLevel: string }, P, F, R>(ports: AskClarificationPorts<C, P, F, R>): AskClarification<C, P, F, R> {
  return new AskClarification(ports)
}
