import { type AskQuestion, type AskResponse, type EscalationHalt } from '@buildaharness/harness'
import { AskClarification, OneShotAnswerChannel, type AskPendingState, type MemoryAdapter } from '@buildaharness/runtime'
import type { AssistantSession } from './assistant-session.js'
import type { HarnessBridge } from './harness-bridge.js'
import type { ResponseService } from './response-service.js'
import type { PlanRecord } from './plan-store.js'
import type { TurnIntentClassification } from './turn-intent-classifier.js'
import type { UserFact } from './fact-extraction.js'
import type { AssistantTurnResult } from './assistant-types.js'
import type { TraceEvent } from './trace-events.js'
import { formatAskResponse } from './ask-response-format.js'
import { buildTurnFacts } from './memory-service.js'

/**
 * Everything AskClarificationService.resolvePendingClarification needs to re-drive the harness
 * run once the user answers — persisted alongside the staged questions themselves, staged the same
 * `memory.set('ask-pending:${id}', ...)` way as ActionApprovalService's own "resolved by ID, never
 * re-derived from a second LLM call" discipline (T4 of the file-tools plan).
 */
export type AskClarificationPendingState = AskPendingState<TurnIntentClassification, PlanRecord | null, UserFact>

/**
 * The app's side of the shared `ask_clarification` part (Q2 of the internal plan): the staging, the fail-closed validation, the one-shot
 * answer channel and the restage of a follow-up question are the part's; this class supplies the stores, the harness resume and the result
 * shapes. A resumed harness run keeps the checkpoint HarnessBridge would otherwise have deleted on a thrown EscalationHalt
 * (see HarnessBridge.run()'s askModeEnabled/preserveForClarification handling).
 */
export class AskClarificationService {
  private readonly core: AskClarification<TurnIntentClassification, PlanRecord, UserFact, AssistantTurnResult>

  constructor(
    memory: MemoryAdapter,
    session: AssistantSession,
    harnessBridge: HarnessBridge,
    responseService: ResponseService,
    onTrace: ((event: TraceEvent) => void) | undefined,
  ) {
    this.core = new AskClarification<TurnIntentClassification, PlanRecord, UserFact, AssistantTurnResult>({
      store: memory,
      appendUserMessage: (sessionId, transcriptKey, content) => session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content }),
      onEscalation: (reason) => onTrace?.({ kind: 'escalation', reason }),
      formatAnswer: formatAskResponse,
      discardPausedRun: (sessionId) => harnessBridge.discardPausedRun(sessionId),
      resumeRun: async ({ staged, sessionId, transcriptKey, answerText, channel, askModeEnabled }) => {
        const outcome = await harnessBridge.run({
          sessionId,
          userMessage: answerText,
          facts: staged.facts,
          // Phase 4 of the internal plan — same reasoning as assistant.ts's own call site: buildSuccessResult below runs recordFacts()
          // with this same (sessionId, answerText, statesDurableFacts) triple, so this stays consistent with what gets written this turn.
          currentTurnFacts: buildTurnFacts(sessionId, answerText, staged.classification.statesDurableFacts),
          draftReply: staged.draftReply,
          classification: staged.classification,
          initialTasks: [],
          activePlan: staged.activePlan,
          sources: undefined,
          onUsage: () => {},
          updateChannel: channel,
          askModeEnabled,
        })
        const common = {
          sessionId,
          transcriptKey,
          userMessage: answerText,
          draftReply: staged.draftReply,
          classification: staged.classification,
          activePlan: staged.activePlan,
          lastVerification: outcome.lastVerification,
          layerActivity: outcome.layerActivity,
          sources: undefined,
          batchBudgetTrace: undefined,
          usageTotal: undefined,
        }
        if (outcome.status === 'paused') return responseService.buildPausedResult({ ...common, checkpoint: outcome.checkpoint })
        return responseService.buildSuccessResult({ ...common, result: outcome.result })
      },
      escalatedResult: ({ sessionId, transcriptKey, userMessage, err, classification }) =>
        responseService.buildEscalatedResult({ sessionId, transcriptKey, userMessage, err: err as EscalationHalt, classification }),
      needsClarification: ({ pendingClarificationId, questions, riskLevel, reason }) => ({
        status: 'needs_clarification',
        reply: null,
        ...(reason === undefined ? {} : { reason }),
        riskLevel: riskLevel as TurnIntentClassification['riskLevel'],
        pendingClarificationId,
        questions,
      }),
      notPending: () => ({ status: 'ok', reply: 'That question is no longer pending — nothing to resolve.' }),
    })
  }

  /**
   * Stages a batch of questions and returns the `needs_clarification` AssistantTurnResult — the
   * ResponseService.buildEscalatedResult counterpart for a structured-question escalation
   * (called instead of it, from assistant.ts's EscalationHalt catch, when
   * `err.blocker.questions` is populated and the effective askMode is enabled).
   */
  async stageAndRespond(params: {
    sessionId: string
    transcriptKey: string
    userMessage: string
    questions: AskQuestion[]
    classification: TurnIntentClassification
    activePlan: PlanRecord | null
    facts: UserFact[]
    draftReply: string
  }): Promise<AssistantTurnResult> {
    return this.core.stageAndRespond(params)
  }

  /**
   * Resolves a staged clarification by ID — validates the response against exactly the questions that were staged (INV-28: a
   * malformed/incomplete payload is rejected, never silently coerced), folds the answer into the paused harness run via a one-shot
   * UpdateChannel, and resumes it. With `handOffToOrdinaryTurn` (tool turns under the one-loop mode, the default) the validated answer is
   * handed to the ordinary turn pipeline instead (`{ fallThrough: true }`, the same shape a plan approval uses) and the paused run is discarded.
   */
  async resolvePendingClarification(
    sessionId: string,
    transcriptKey: string,
    pendingClarificationId: string,
    response: AskResponse | undefined,
    askModeEnabled: boolean,
    handOffToOrdinaryTurn = false,
  ): Promise<AssistantTurnResult | { fallThrough: true; answerText: string }> {
    return this.core.resolvePending(sessionId, transcriptKey, pendingClarificationId, response, askModeEnabled, handOffToOrdinaryTurn)
  }
}

export { OneShotAnswerChannel }
