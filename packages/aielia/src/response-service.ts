import { syncGoalThreadSafely, completeGoalThread, assembleTrivialResult, assemblePausedResult, assembleSuccessResult, assembleEscalatedResult, type ExchangePorts, type PlanProgressPorts, type GoalSyncPorts, type ResultAssemblyPorts, type AssembleBase } from '@buildaharness/runtime'
import { renderPlanStopNote } from './plan-question.js'
import { renderUnresolvedConstraintNote } from './constraint-check.js'
import { NOT_ACCOMPLISHED_REPLY_PREFIX } from '@buildaharness/harness'
import {
  riskSummary,
  ControlState,
  type EscalationHalt,
  type HarnessCheckpoint,
  type VerificationResult,
  type LayerActivityEvent,
  type HarnessRunResult,
  type ExternalContradictionInput,
} from '@buildaharness/harness'
import type { MemoryAdapter, TokenUsage } from '@buildaharness/runtime'
import { buildAnswerClaim } from './answer-claim.js'
import type { GroundingResult } from './grounding-check.js'
import type { TurnIntentClassification } from './turn-intent-classifier.js'
import type { PlanRecord } from './plan-store.js'
import { PlanService } from './plan-service.js'
import { loadGoalGraphRecord, saveGoalGraphRecord, createEmptyGoalGraphRecord, addThreadSuggestions, type GoalGraphRecord, type GoalThread, type ThreadSuggestion } from './goal-graph-store.js'
import { syncThreadFromTaskGraph } from './goal-thread-scheduler.js'
import type { AssistantSession } from './assistant-session.js'
import type { MemoryService } from './memory-service.js'
import type { AssistantSource } from './assistant-source.js'
import type { BatchBudgetTrace } from './agent-loop.js'
import type { AssistantTrace, AssistantTurnResult } from './assistant-types.js'
import type { TraceEvent } from './trace-events.js'

type Base = AssembleBase<TurnIntentClassification, AssistantSource, BatchBudgetTrace>
type PathParams = Base & {
  activePlan: PlanRecord | null
  lastVerification: VerificationResult | null
  layerActivity: LayerActivityEvent[]
  goalThreadId?: string
  /** Task id → why the completion check judged it not done, from this run; persisted on the plan. */
  taskNotes?: Record<string, string>
}
type ControlStateSnapshot = HarnessCheckpoint['runState']['controlState']
type TraceHealth = AssistantTrace['verificationHealth']
type AssemblyPorts = ResultAssemblyPorts<TurnIntentClassification, LayerActivityEvent, ExternalContradictionInput, PlanRecord, Parameters<PlanService['saveAndSummarize']>[2], NonNullable<AssistantTurnResult['planStatus']>, GoalTaskIn, GoalGraphRecord, GoalThread, ThreadSuggestion, AssistantSource, VerificationResult, ReturnType<typeof buildAnswerClaim>, TraceHealth, ControlStateSnapshot, ReturnType<typeof riskSummary>, Parameters<typeof buildAnswerClaim>[0]['evidence'], BatchBudgetTrace, GroundingResult>
type GoalTaskIn = { id: string; status: string; description?: string; depends_on?: string[]; risk_level?: string }

/** Drops the internal `excerpt` (raw tool text, grounding-check input only) so it never reaches a result, transcript or UI. */
function publicSources(sources: AssistantSource[] | undefined): AssistantSource[] | undefined {
  return sources?.map(({ excerpt: _excerpt, ...source }) => source)
}

/**
 * AssistantTurnResult assembly for every return path — the triviality fast path, the
 * plan-pacing pause, the harness success path, and the EscalationHalt-caught path — split out of
 * runTurn in Phase 4d of the architecture remediation plan. Each method persists whatever this
 * path needs to persist (transcript, facts, plan) and returns the final result, so the sequencer
 * (assistant.ts) never has to duplicate per-path assembly logic.
 */
export class ResponseService {
  constructor(
    private readonly memoryService: MemoryService,
    private readonly session: AssistantSession,
    private readonly planService: PlanService,
    private readonly onTrace: ((event: TraceEvent) => void) | undefined,
    // Phase 5 of plans/hierarchical_goal_tree_and_steering_plan.html — INV-42 ("PAUSED preserves
    // partial state/evidence — never silently discarded on preemption"): only needed when a
    // caller resolves a `goalThreadId` (buildPausedResult/buildSuccessResult below), so this
    // stays undefined for every caller that predates goalGraphMode (same "absent means skip"
    // convention memory/agentLoop already follow in PlanDraftingService's constructor).
    private readonly memory?: MemoryAdapter,
    // R7 (Tier 1.5, plans/hierarchical_goal_tree_and_steering_plan.html) — proposes next steps for
    // a GoalThread the moment its own task evidence shows it just finished. Absent (the default for
    // every caller that never opted in, and whenever goalGraphSuggestMode is 'disabled') means no
    // proposal and no extra LLM call. Best-effort by construction: see syncGoalThreadEvidence.
    private readonly nextStepProposer?: (thread: GoalThread, onUsage: ((usage: TokenUsage) => void) | undefined, sessionId: string) => Promise<ThreadSuggestion[]>,
    // Compares a finished reply to the raw tool results behind it (grounding-check.ts) so
    // answerClaim can only say `verified` for a reply that matched them. Absent when
    // AUDIT_SEMANTIC_GROUNDING is off — buildAnswerClaim then keeps its mechanical-only meaning.
    private readonly groundingChecker?: (input: { question: string; reply: string; sources: AssistantSource[] | undefined }, onUsage: ((usage: TokenUsage) => void) | undefined) => Promise<GroundingResult>,
  ) {
    this.exchange = {
      appendMessage: (sessionId, transcriptKey, role, content) => this.session.appendTranscriptMessage(sessionId, transcriptKey, { role, content }),
      replyReady: (sessionId, reply) => this.session.replyReady(sessionId, reply),
      // Phase 3 ordering constraint: recordFacts()'s entry-time consistency check must run, and its contradictions be folded into the turn's
      // contradictionNotice, on every path that returns a result (see memory-service.ts's recordFacts doc comment).
      recordFacts: (sessionId, userMessage, classification, onUsage) => this.memoryService.recordFacts(sessionId, userMessage, classification.statesDurableFacts, onUsage),
      contradictionNotice: (sessionId, layerActivity, contradictions) => this.session.dedupedContradictionNotice(sessionId, layerActivity, contradictions),
    }
    this.planProgress = {
      save: (sessionId, plan, tasks, notes) => this.planService.saveAndSummarize(sessionId, plan, tasks, notes),
      planUpdated: (plan, planStatus) => this.onTrace?.({ kind: 'plan_updated', templateName: plan.templateName, completionPct: planStatus.completionPct }),
    }
    this.goalSync = {
      enabled: this.memory !== undefined,
      load: (sessionId) => loadGoalGraphRecord(this.memory as MemoryAdapter, sessionId, this.session.undoWorkspace()),
      empty: createEmptyGoalGraphRecord,
      save: (sessionId, record) => saveGoalGraphRecord(this.memory as MemoryAdapter, sessionId, record, this.session.undoWorkspace()),
      sync: (record, threadId, tasks) => syncThreadFromTaskGraph(record, threadId, tasks as Parameters<typeof syncThreadFromTaskGraph>[2]),
      thread: (record, threadId) => record.threads.find((t) => t.id === threadId),
      statusOf: (thread) => thread.status,
      proposeNextSteps: this.nextStepProposer,
      addSuggestions: addThreadSuggestions,
      threadTasks: (record, threadId) => record.threads.find((t) => t.id === threadId)?.tasks as GoalTaskIn[] | undefined,
      failed: (what, err) => console.error(what === 'sync' ? '[goal-graph] syncing tasks after an approval pause failed:' : '[goal-graph] completing the thread after an approval failed:', err),
    }
  }

  private readonly exchange: ExchangePorts<TurnIntentClassification, LayerActivityEvent, ExternalContradictionInput>
  private readonly planProgress: PlanProgressPorts<PlanRecord, Parameters<PlanService['saveAndSummarize']>[2], NonNullable<AssistantTurnResult['planStatus']>>
  private readonly goalSync: GoalSyncPorts<GoalGraphRecord, GoalThread, GoalTaskIn, ThreadSuggestion>

  /**
   * INV-42's concrete mechanism: mirrors the `activePlan`-based `saveAndSummarize` sync just
   * above/below each call site, but onto `threadId`'s own `GoalThread.tasks` via
   * `syncThreadFromTaskGraph` — looked up **by id**, not by `getActiveThread`, so this still
   * lands the run's evidence on a thread the Scheduler has since moved to `PAUSED` (an in-flight
   * tool call that was already running when a steering message preempted its thread runs to
   * completion per Q3's "let it finish" default, and its result must still reach the now-PAUSED
   * thread, not be silently dropped). A no-op when `memory` wasn't wired in, or the caller never
   * resolved a `threadId` — exactly today's behavior either way (INV-43).
   */
  /** Public entry for the tool-level approval path (a staged write/command pauses the turn before any result builder runs): records the tasks on the goal thread so Goals shows them. */
  async syncGoalThread(sessionId: string, threadId: string | undefined, tasks: GoalTaskIn[], onUsage?: (usage: TokenUsage) => void): Promise<void> {
    await syncGoalThreadSafely(this.goalSync, sessionId, threadId, tasks, onUsage)
  }

  /** Marks every counted task of `threadId` COMPLETE (the staged actions it was waiting on were approved and applied); a thread whose tasks all finish moves to DONE. */
  async completeGoalThread(sessionId: string, threadId: string | undefined, onUsage?: (usage: TokenUsage) => void): Promise<void> {
    await completeGoalThread(this.goalSync, sessionId, threadId, onUsage)
  }

  private get assembly(): AssemblyPorts {
    return {
      exchange: this.exchange,
      planProgress: this.planProgress,
      goalSync: this.goalSync,
      nextPendingTask: (plan: PlanRecord) => this.planService.nextPendingTask(plan),
      publicSources,
      riskState: (raw: ControlStateSnapshot) => riskSummary(new ControlState(raw)),
      planStopNote: renderPlanStopNote,
      alreadyNotAccomplished: (reply: string) => reply.startsWith(NOT_ACCOMPLISHED_REPLY_PREFIX),
      buildAnswerClaim,
      grounding: this.groundingChecker,
    }
  }

  buildTrivialResult(params: Base): Promise<AssistantTurnResult> {
    return assembleTrivialResult(this.assembly, params)
  }

  buildPausedResult(params: PathParams & { checkpoint: HarnessCheckpoint }): Promise<AssistantTurnResult> {
    const { checkpoint: c } = params
    return assemblePausedResult(this.assembly, params, {
      finalResult: c.progress.finalResult,
      planTasks: c.runState.taskGraph.tasks,
      goalTasks: c.runState.taskGraph.tasks,
      nodeExecutionOrder: c.progress.nodeExecutionOrder,
      verificationHealth: c.runState.diagnostics.verification_health,
      stepsUsed: c.progress.stepsUsed,
      evidence: c.runState.evidenceStore.observations,
      controlState: c.runState.controlState,
      escalationReason: c.runState.controlState.escalation_reason,
    })
  }

  buildSuccessResult(params: PathParams & { result: HarnessRunResult }): Promise<AssistantTurnResult> {
    const { result: r } = params
    return assembleSuccessResult(this.assembly, params, {
      finalResult: r.finalResult,
      planTasks: r.initResult.taskGraph.tasks,
      goalTasks: r.initResult.taskGraph.tasks,
      nodeExecutionOrder: r.nodeExecutionOrder,
      verificationHealth: r.initResult.diagnostics.verification_health,
      stepsUsed: r.stepsUsed,
      evidence: r.initResult.evidenceStore.observations,
      controlState: r.initResult.controlState,
      escalationReason: r.initResult.controlState.escalation_reason,
      replySuffix: renderUnresolvedConstraintNote(r.unresolvedConstraintViolations),
    })
  }

  buildEscalatedResult(params: { sessionId: string; transcriptKey: string; userMessage: string; err: EscalationHalt; classification: TurnIntentClassification }): Promise<AssistantTurnResult> {
    return assembleEscalatedResult(
      { appendUserMessage: (sessionId, transcriptKey, userMessage) => this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage }), traceEscalation: (reason) => this.onTrace?.({ kind: 'escalation', reason }) },
      { ...params, blocker: params.err.blocker },
    )
  }
}
