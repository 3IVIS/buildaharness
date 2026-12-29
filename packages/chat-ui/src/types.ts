import type { RiskLevel, AssistantTrace, AssistantSource, AssistantToolStep, AssistantTurnResult, AnswerClaim, AskQuestion, AskResponse, MemoryInjection } from '@buildaharness/aielia'

export type ChatEntry =
  /** `unanswered`: its reply was cut off (a reload or close), or it was still queued then; the screen offers to send it again. */
  | { id: string; kind: 'user'; content: string; unanswered?: boolean }
  | {
      id: string
      kind: 'assistant'
      /** Read back from the kept conversation: there is no record of its run to explain. */
      restored?: boolean
      content: string
      riskLevel?: RiskLevel
      trace?: AssistantTrace
      /** Set when this turn skipped the harness entirely (a self-contained trivial question) — see AssistantTurnResult.harnessSkipped. Tells /why to explain the skip instead of showing a confidence readout. */
      harnessSkipped?: boolean
      sources?: AssistantSource[]
      toolSteps?: AssistantToolStep[]
      /** Durable plan progress as of this turn — see AssistantTurnResult.planStatus. Powers /plan. */
      planStatus?: AssistantTurnResult['planStatus']
      /** Epistemic-honesty signal — see AssistantTurnResult.answerClaim's doc comment. Absent on the triviality fast path, same convention as trace/sources. */
      answerClaim?: AnswerClaim
      /** What this turn's prompt contained from memory (and how many facts were left out) — snapshotted from assistant.getLastMemoryInjection() when the turn completed, shown by /why (M6). */
      memoryInjection?: MemoryInjection
      /** Which proposer drove this turn — see AssistantTurnResult.proposerKind. A dev/E2E-only test affordance (the internal plan phase B1), rendered as a hidden data-testid element. */
      proposerKind?: AssistantTurnResult['proposerKind']
      /** Turn-end next-step options — see AssistantTurnResult.nextSteps. Shown as chips under the latest reply only; picking one fills the composer as an editable draft, it never sends. */
      nextSteps?: AssistantTurnResult['nextSteps']
      /** Set when the Contradiction layer flagged a conflict with something told earlier — see AssistantTurnResult.contradictionNotice. The CLI prints it under the reply; shown the same way here. */
      contradictionNotice?: string
      /** Advisory heads-up from the semantic change reviewer — see AssistantTurnResult.reviewNotice. Shown under the reply, same as the CLI prints it. */
      reviewNotice?: string
      /** The reply audit's notice (AssistantTurnResult.auditNotice); the CLI prints it after the review notice. */
      auditNotice?: string
      /** Set when the turn was paused part-way (AssistantTurnResult.pausedNote). */
      pausedNote?: string
    }
  | {
      id: string
      kind: 'approval'
      pendingMessage: string
      reason: string
      riskLevel?: RiskLevel
      /** AssistantTurnResult.plannedActions of a message-level approval. */
      plannedActions?: AssistantTurnResult['plannedActions']
      /** `closed`: the answer was not carried out here (already answered or being answered elsewhere); the reply below says which. */
      resolution?: 'approved' | 'denied' | 'closed'
      /** Set when this pause came from a staged write_file/run_shell_command/batch-research
       * action (AssistantTurnResult.pendingActionId) rather than the message-level risk gate.
       * Both Approve and Deny must resume via `turn(pendingMessage, { approved, pendingActionId })`
       * to actually apply or discard the staged action — the message-level gate has no staged
       * action to resolve, and per assistant.ts's own doc comment a decline there never re-enters
       * turn() at all. */
      pendingActionId?: string
      pendingActionKind?: AssistantTurnResult['pendingActionKind']
    }
  | { id: string; kind: 'stopped' }
  /** The answer to /why, /layers, /sources, /steps or /plan — shown only when the user asks, like the CLI. */
  | { id: string; kind: 'explain'; command: string; lines: string[] }
  | {
      id: string
      kind: 'escalation'
      reason: string
      /** "Try again" was pressed: the card stays as the record of what happened. */
      tried?: boolean
      /** The message that led to this escalation — there's no pendingActionId to resume (see
       * agent-loop.ts's REQUIRE_APPROVAL-with-nothing-concrete-to-stage comment), so the only
       * way forward is resubmitting the same message as a brand new turn. */
      pendingMessage: string
    }
  | {
      id: string
      kind: 'clarification'
      /** The original user message — resubmitted via `turn(pendingMessage, { pendingClarificationId, clarificationAnswer })` once the batch is answered (mirrors 'approval'.pendingMessage). */
      pendingMessage: string
      /** AssistantTurnResult.pendingClarificationId — identifies which staged batch `clarificationAnswer` resolves. */
      pendingClarificationId: string
      /** AssistantTurnResult.questions — the batch AskQuestionCard renders. */
      questions: AskQuestion[]
      riskLevel?: RiskLevel
      resolution?: 'answered'
      /** Set alongside `resolution: 'answered'` — the exact AskResponse that was submitted, so the resolved view renders what was actually sent rather than re-deriving it from since-cleared component state. */
      answer?: AskResponse
    }
  | {
      id: string
      kind: 'plan_approval'
      /** The original user message that triggered staging — unused for resolution (unlike 'approval'/'clarification', a plan decision never re-sends this text; kept only for symmetry/debugging). */
      pendingMessage: string
      /** AssistantTurnResult.planApprovalId — identifies which staged plan `planDecision`/`planEdits` resolves. */
      planApprovalId: string
      /** AssistantTurnResult.planApproval — the staged snapshot PlanApprovalCard renders. */
      planApproval: NonNullable<AssistantTurnResult['planApproval']>
      riskLevel?: RiskLevel
      /** 'approved_trusted' — P10 of the internal plan's "trust this approved plan" opt-in (PlanApprovalCard's third, non-default control). */
      resolution?: 'approved' | 'approved_trusted' | 'approved_with_edits' | 'declined'
    }
  | {
      id: string
      kind: 'error'
      content: string
      /** Set when the failure is one a different key, token or address would fix. */
      connect?: boolean
      retryable: boolean
      retryMessage: string
      retryApproved: boolean
      /** Carries the same pendingActionId through a retry, so retrying a failed resume of a
       * staged action doesn't silently drop back to a plain (message, approved) turn. */
      retryPendingActionId?: string
    }
