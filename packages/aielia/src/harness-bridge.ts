import {
  EscalationHalt,
  type HarnessRunOptions,
  type ExperienceStore,
  type Task,
  type CheckpointStore,
  type TurnSignals,
  type LayerActivityEvent,
  type HarnessCheckpoint,
  type FailureModeEntry,
  type Belief,
  type VerificationResult,
  type HarnessRunResult,
  type ToolExecutorContext,
  type InvestigationRequestData,
  type InvestigationFinding,
  type UpdateChannel,
} from '@buildaharness/harness'
import { decideSupervisorDirective } from './supervisor-decider.js'
import { flagDefaultOn, flagDefaultOff, createPlanPacing, resolveTurnPlans, createFactSeeder, reviewFactStatements, createTurnTelemetry, createLayerUse, createTaskNotes, buildTurnSignals, filterNewContradictions, checkpointProgress, type TurnTelemetry, runHarnessTurn, discardPausedHarnessRun, assembleHarnessRunOptions } from '@buildaharness/runtime'
import type { ILLMClient, MemoryAdapter, TokenUsage } from '@buildaharness/runtime'
import { DEFAULT_ONE_LOOP_MODE, type OneLoopMode } from './one-loop-flag.js'
import { tierForFact, isKnowledgeTier, factReliability, type UserFact } from './fact-extraction.js'
import { checkForContradictions, type BeliefCandidate } from './contradiction-checker.js'
import { syncHarnessLexicalEnv } from './lexical/lexical-mode.js'
import { checkSemanticReviewConflict } from './review-checker.js'
import { checkSemanticFailureMatch } from './failure-mode-matcher.js'
import { checkSemanticCriterionCoverage, NON_CHECKABLE_DEFAULT_CRITERION } from './semantic-criterion-coverage.js'
import { checkTaskCompletion, semanticTaskCompletionEnabled } from './task-completion-check.js'
import { checkConstraints, mergeStandingConstraints, semanticConstraintCheckEnabled } from './constraint-check.js'
import { toTaskRiskLevel } from './task-mapping.js'
import { TOOL_EFFECT_CLASS } from './tool-effect-class.js'
import { FACT_CAP } from './memory-service.js'
import { RESUME_ATTEMPT_CAP, resumeAttemptsKey, type AssistantSession } from './assistant-session.js'
import type { PlanRecord } from './plan-store.js'
import type { PlanService } from './plan-service.js'
import type { TurnIntentClassification } from './turn-intent-classifier.js'
import type { AssistantSource } from './assistant-source.js'
import type { AssistantProgress } from './assistant-types.js'
import type { TraceEvent } from './trace-events.js'
import { resolveSupervisorEnabled } from './supervisor-flag.js'
import { controlStateGateEnabled } from './tool-control-plane.js'
import { reviewerRevisionEnabled, reviewerRevisionNote, isCheckableCriterion } from './reviewer-revision.js'
import { harnessTokenBudgetTotal } from './harness-token-budget.js'
import { semanticHypothesesEnabled, proposeCompetingExplanations, judgeHypothesesAgainstEvidence } from './semantic-hypotheses.js'
import type { SemanticHypothesisEvent, SemanticHypothesisProposal } from '@buildaharness/harness'
import { recordLayerTelemetry } from './layer-telemetry.js'
import { resolveEscalationPlan, escalationEnabled, escalationHookWired, optInLayerEnabled, harnessGatePolicy, turnPolicyBudget, type EscalationPlan } from './layer-policy-wiring.js'
import type { LayerPolicyMode } from '@buildaharness/harness'

/**
 * `AUDIT_VERIFICATION` gate — feature-value audit (Phase C5 of the internal plan). Default **ON** (an
 * unset / empty / truthy value keeps today's always-on verification). A falsy value (`0` / `false` /
 * `off` / `no` / `disabled`) makes `HarnessBridge.run` pass `skipVerification: true` to HarnessRuntime.
 * Set by the benchmark's `verificationOff` arm and by the user's `mandatory_verification` layer setting
 * (`layer-settings.ts`). Read at exactly one call site (below). Same shape as `semanticContradictionEnabled()`.
 */
export function verificationEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_VERIFICATION', env)
}

/**
 * `AUDIT_EXPERIENCE_LEARNING` gate. Default **OFF**: the harness never writes its journal or updates the experience store, so
 * `warmStart` / the recovery ladder keep reading an empty store, exactly as before. A truthy value (`1` / `true` / `on` / `yes` /
 * `enabled`) makes HarnessBridge.run pass `experienceLearning: true` — see packages/harness/src/experience-learning.ts. It changes
 * how a LATER run orders its recovery strategies, so it ships off until a benchmark shows it helps. Read at one site (below).
 */
export function experienceLearningEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOff('AUDIT_EXPERIENCE_LEARNING', env)
}

/**
 * `AUDIT_RETRY_FAILED_TASK` gate. Default **OFF**. On (`1`/`true`/`on`/`yes`/`enabled`) makes HarnessBridge.run pass
 * `retryFailedTask: true`: after the recovery ladder switches strategy for a failed task, the failed task is re-queued so the
 * new strategy actually gets an attempt (HarnessRunOptions.retryFailedTask). Off, a failed single task — or a multi-task turn
 * whose tasks fail together — ends with nothing to run and the turn answers "could not complete". Read fresh each run.
 */
export function retryFailedTaskEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOff('AUDIT_RETRY_FAILED_TASK', env)
}

/**
 * `AUDIT_RETRY_SYSTEM_ERRORS` gate. Default **ON** (`0`/`false`/`off`/`no`/`disabled` restores the old behaviour). Makes
 * HarnessBridge.run pass `retryFailedSystemErrors: true`: after the recovery ladder switches strategy for a task whose failure
 * was a SYSTEM error (the model or a tool call threw), the task is re-queued so the new strategy gets an attempt, instead of
 * the turn giving up with "I couldn't complete this" after one transient error. An exhausted tool-loop budget, a rejected
 * completion check and a failed verification are NOT retried (the wider `AUDIT_RETRY_FAILED_TASK` retries those too and stays
 * off). Bounded by the ladder's MAX_SWITCHES and the stall rule. Read fresh each run.
 */
export function retrySystemErrorsEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_RETRY_SYSTEM_ERRORS', env)
}

/**
 * `AUDIT_REVIEWER_PASS` gate — feature-value audit (Phase C6 of the internal plan). EVAL-ONLY:
 * default **ON** (an unset / empty / truthy value keeps today's always-on 3-lens reviewer pass).
 * Only the benchmark's `reviewerPassOff` arm sets a falsy value (`0` / `false` / `off` / `no` /
 * `disabled`), which makes `HarnessBridge.run` pass `skipReviewerPass: true` to HarnessRuntime.
 * Read at exactly one call site (below); no product path sets it. Same shape as
 * `verificationEnabled()`.
 */
export function reviewerPassEnabled(env?: Record<string, string | undefined>): boolean {
  return flagDefaultOn('AUDIT_REVIEWER_PASS', env)
}

/**
 * P4 of the internal plan (Open Decisions #2, recommended default: yes):
 * once an approved plan's `executingOnPlan` removes the per-MEDIUM/HIGH-risk pacing pause below,
 * auto-advance could otherwise chain arbitrarily many tasks' worth of LLM calls into one turn. This
 * is a distinct, always-on ceiling — a hard stop on task count regardless of risk level, mirroring
 * agent-loop.ts's BATCH_ABSOLUTE_TURN_CEILING/Budget shape — not a replacement for the risk-based
 * check it sits alongside; the risk check is what's removed for an executing plan, this isn't.
 */
const PLAN_AUTO_ADVANCE_TASK_CEILING = 10

/** The trace event the harness's layer reports are forwarded as. */
type LayerTraceEvent = Extract<TraceEvent, { kind: 'layer_activity' }>

export type HarnessOutcome =
  | { status: 'paused'; checkpoint: HarnessCheckpoint; lastVerification: VerificationResult | null; layerActivity: LayerActivityEvent[]; taskNotes: Record<string, string> }
  | { status: 'completed'; result: HarnessRunResult; lastVerification: VerificationResult | null; layerActivity: LayerActivityEvent[]; taskNotes: Record<string, string> }

export interface HarnessRunParams {
  sessionId: string
  userMessage: string
  facts: UserFact[]
  /**
   * Phase 4 of the internal plan: this turn's
   * merged lexical+LLM fact list — memory-service.ts's `buildTurnFacts()`, the exact helper
   * `recordFacts()` itself uses to decide what to write to the fact stores — fed into
   * `factExtractor` below as this turn's "isNew" belief seed. Replaces this file's former direct
   * `extractFactsFromTurn(objective, runId)` call, which only ever saw the free lexical pass and
   * left a same-turn LLM-caught fact invisible to contradiction detection until (if ever) a later
   * turn's re-seed. Defaults to `[]` when omitted, matching pre-Phase-4 behavior for a caller that
   * doesn't supply it.
   */
  currentTurnFacts?: UserFact[]
  draftReply: string
  classification: TurnIntentClassification
  initialTasks: Task[]
  activePlan: PlanRecord | null
  sources: AssistantSource[] | undefined
  onProgress?: (progress: AssistantProgress) => void
  onUsage: (usage: TokenUsage) => void
  /**
   * R2 of the internal plan: a harness-driven proposer (built by
   * AgentLoop.createHarnessProposer) swapped in as the toolExecutors 'default' entry instead of
   * `() => draftReply`, when the one-loop flag is enabled and a caller actually supplies one.
   * `undefined` (every caller today, before R3 wires runTurn to build one) means `run()` falls
   * back to `() => draftReply` regardless of the flag — R2 only builds the mechanism and proves it
   * against a caller that supplies this directly; wiring runTurn to always supply one when the
   * flag is on is R3's scope.
   */
  oneLoopProposer?: (toolCtx: ToolExecutorContext) => unknown | Promise<unknown>
  /** Semantic change reviewer found a conflict — advisory (see HarnessRunOptions.onReviewConflict). The caller decides how to surface it. */
  onReviewConflict?: (event: { taskId: string; reason: string }) => void
  /** Competing explanations were generated for an underdetermined request, or one was eliminated by evidence (AUDIT_SEMANTIC_HYPOTHESES). The caller decides how to surface it. */
  onSemanticHypothesis?: (event: SemanticHypothesisEvent) => void
  /** The competing explanations were already asked for (a tool-less turn drafts its reply first): the harness registers this answer instead of making a second call. `null` = asked, none. `undefined` = not asked. */
  precomputedHypotheses?: SemanticHypothesisProposal[] | null
  /** The opt-in layers' plan for this turn (adaptive mode only); see resolveOptInPlan. Absent: each layer's own flag decides. */
  optInPlan?: EscalationPlan
  /** The reviewer pass's verdict sent the last answer back for one revision (AUDIT_REVIEWER_REVISION): the note to put in front of the proposer. */
  onReviewerRevision?: (event: { taskId: string; note: string }) => void
  /** A constraint the user stated this turn was violated by the finished answer: the note to hand the proposer for its one second answer. */
  onConstraintRevision?: (event: { taskId: string; note: string }) => void
  /** Tokens this turn's model calls have used so far (input + output) — what AUDIT_HARNESS_TOKEN_BUDGET reports to the harness. */
  tokensUsed?: () => number
  /** A confident failure-mode match picked the recovery strategy — advisory (see HarnessRunOptions.onFailureModeSwitch). The caller decides how to surface it. */
  onFailureModeSwitch?: (event: { taskId: string; failure_class: string; strategy: string }) => void
  /** With AUDIT_EXPERIENCE_LEARNING on, a ranking learned from earlier runs picked the recovery strategy — advisory (see HarnessRunOptions.onLearnedStrategySwitch). */
  onLearnedStrategySwitch?: (event: { taskId: string; failure_class: string; strategy: string }) => void
  /**
   * Trajectory Supervisor GATHER_EVIDENCE host (S5 of
   * the internal plan) — AgentLoop.runSupervisorInvestigation bound
   * to this turn's read-only tools + risk hint. Passed straight through to
   * HarnessRunOptions.runInvestigation. `undefined` (every caller until a supervisorDecider is
   * also wired) → GATHER_EVIDENCE degrades to CONTINUE inside the harness, so this is inert by
   * default exactly like onSupervisorDirective.
   */
  runInvestigation?: (req: InvestigationRequestData) => Promise<InvestigationFinding[]>
  /**
   * Q2 of the internal plan — the already-resolved effective askMode
   * (Q1's three-tier INV-29 resolution), threaded straight into HarnessRunOptions.askMode so the
   * harness's own supervisor ASK_USER path (S3) batches questions consistently with
   * AskClarificationService's own gating. Also decides whether a thrown EscalationHalt carrying
   * a populated `blocker.questions` gets to keep its checkpoint alive (see the `finally` block
   * below) instead of being deleted as a terminal escalation. Defaults to false — byte-identical
   * to pre-Q2 behavior when omitted.
   */
  askModeEnabled?: boolean
  /**
   * Q2 — AskClarificationService.resolvePendingClarification's one-shot channel carrying the
   * user's AskResponse back into the paused run's `callerState` via the harness's own
   * checkCallerUpdates/applyConstraintChangePropagation path (nodes/check-caller-updates.ts).
   * Passed straight through to HarnessRunOptions.updateChannel; undefined (every caller before
   * Q2) defaults to a no-op channel inside the harness, unchanged.
   */
  updateChannel?: UpdateChannel
}

/**
 * HarnessRuntime construction + invocation: the runOptions assembly, checkpoint load +
 * RESUME_ATTEMPT_CAP logic, runtime.run()/.resume() dispatch, and the paused-vs-completed
 * outcome split — split out of runTurn in Phase 4d of the architecture remediation plan.
 * `EscalationHalt` is deliberately NOT caught here — it propagates out of `run()` so the
 * sequencer's single try/catch still handles it (assistant.ts's runTurn/ResponseService).
 */
export class HarnessBridge {
  constructor(
    private readonly memory: MemoryAdapter,
    private readonly experienceStore: ExperienceStore,
    private readonly checkpointStore: CheckpointStore,
    private readonly llmClient: ILLMClient,
    private readonly model: () => string | undefined,
    private readonly maxSteps: number,
    private readonly planService: PlanService,
    private readonly assistantSession: AssistantSession,
    private readonly onTrace: ((event: TraceEvent) => void) | undefined,
    // R2 of the internal plan: injected (not read from process.env here)
    // so tests never touch real process.env — see one-loop-flag.ts's doc comment, mirroring
    // control-plane-flag.ts's now-removed injectable-mode convention. Only cli.ts (or an
    // equivalent surface entry point) is expected to call resolveOneLoopMode(process.env) and
    // pass the result down; PersonalAssistant itself never touches process.env directly.
    private readonly oneLoopMode: OneLoopMode = DEFAULT_ONE_LOOP_MODE,
    // AL8a: static (default) executes today's behaviour byte-for-byte; shadow does too but records
    // what adaptive would decide; adaptive executes the resolved policy. See layer-policy-wiring.ts.
    private readonly layerPolicyMode: LayerPolicyMode = 'static',
  ) {}

  /** AL9b: per-layer outcome rows (and, under shadow, the shadow-vs-executed row; a feedback row against the previous turn). Never throws, never affects the turn. */
  private readonly telemetry: TurnTelemetry = createTurnTelemetry({ sink: (row, key) => recordLayerTelemetry(this.experienceStore, row, key) })

  /**
   * Drops the paused harness run a `needs_clarification` left behind (its checkpoint and its resume-attempt counter),
   * so the next ordinary run for this session starts fresh instead of resuming it. Used when a clarification answer
   * is handed to the ordinary turn pipeline rather than fed back into the paused run.
   */
  async discardPausedRun(sessionId: string): Promise<void> {
    await discardPausedHarnessRun({ checkpointStore: this.checkpointStore, memory: this.memory }, sessionId, { resumeAttemptsKey })
  }

  async run(params: HarnessRunParams): Promise<HarnessOutcome> {
    const { sessionId, userMessage, facts, currentTurnFacts = [], draftReply, classification, initialTasks, activePlan, sources, onProgress, onUsage, oneLoopProposer, runInvestigation, askModeEnabled = false, updateChannel, onReviewConflict, onFailureModeSwitch, onLearnedStrategySwitch, onSemanticHypothesis, precomputedHypotheses, optInPlan, onReviewerRevision, onConstraintRevision, tokensUsed } = params
    // Measured LLM use of the instrumented escalation hooks this turn (telemetry only): each hook's usage callback also lands here.
    const { layerUse, usageFor } = createLayerUse(onUsage)
    // One harness run per (session, turn) — a run_id a resumed run can be found under if this
    // turn's process died mid-run before reaching the `finally` cleanup below.
    const runId = `turn:${sessionId}`
    // Constraints stated earlier this session plus this turn's. Only where the semantic judge replaces the lexical match
    // (`=0` must not start failing turns on a word match) and there is a proposer to re-ask.
    const standingConstraints = semanticConstraintCheckEnabled() && oneLoopProposer
      ? mergeStandingConstraints(await this.assistantSession.getStandingConstraints(sessionId), classification.statedConstraints ?? [])
      : []

    // One shared per-turn signal instead of each harness layer inventing its own gating
    // heuristic. AL5a: `consequentialTools` is derived from each tool's effect class (write /
    // execute — see TOOL_EFFECT_CLASS), not from `sources`, which only ever held the read-only
    // tools actually exercised (write_file/run_shell_command never reach a harness run — a pending
    // approval always returns needs_approval/is auto-applied first) and so made "consequential" a
    // misnomer. What was exercised still drives the evidence-escalation gate, via `exercisedTools`.
    const complexitySignal: TurnSignals = buildTurnSignals({
      classification,
      toTaskRisk: toTaskRiskLevel,
      tasks: initialTasks,
      hasDurablePlan: activePlan !== null,
      toolEffects: TOOL_EFFECT_CLASS,
      exercised: sources?.map((s) => s.tool) ?? [],
      untrustedContentInContext: (sources?.length ?? 0) > 0,
    })

    // AL8a: one policy per turn; the semantic escalation hooks below are gated through it.
    const escalationSignals = { ...complexitySignal, isTrivial: classification.isTrivial }
    const plans = resolveTurnPlans({
      mode: this.layerPolicyMode,
      runState: complexitySignal.runState,
      resolve: (mode, state, extra) => resolveEscalationPlan(mode, escalationSignals, state, undefined, { ...turnPolicyBudget(escalationSignals), ...extra }),
    })
    // The failure-mode matcher is asked only about a task that has FAILED, so its plan is the one as it stands after a failure
    // (first in the call budget); shadow records that decision too. See resolveTurnPlans.
    const escalationPlan = plans.plan
    const { failurePlan, shadowFailureDecision } = plans
    // AL9b: this turn's pushback tells us whether the PREVIOUS turn needed correcting.
    this.telemetry.recordFeedback(classification.pushbackOnPriorTurn === true)

    // Pace a durable plan one MEDIUM/HIGH-risk step at a time across turns instead of running
    // its whole unblocked frontier in a single turn — shouldPause below reads
    // riskById/lastStatusById to decide when to stop. A LOW-risk step never sets a pause point,
    // so an all-LOW-risk plan still batches straight through. null for an ad hoc
    // single-task/decomposed turn — those resolve within one turn by design.
    // P4 — createPlanPacing also holds the auto-advance task-count ceiling (see PLAN_AUTO_ADVANCE_TASK_CEILING's doc comment).
    const pacing = activePlan
      ? createPlanPacing({ tasks: initialTasks, executing: () => activePlan.executingOnPlan === true, ceiling: PLAN_AUTO_ADVANCE_TASK_CEILING })
      : undefined

    // Task id → why the completion check judged it not done, so the plan can remember it across turns.
    const { notes: taskNotes, onNotAccomplished } = createTaskNotes()

    // The harness's WorldModel is scratch state, rebuilt empty every turn — without this, a
    // fact stated in an earlier turn is gone by the time a later turn's message might
    // contradict it, so Contradiction (and World Model's own belief trail) never has more
    // than one turn's own facts to work with, no matter how long the conversation runs. Seeded
    // once per turn (not once per task, unlike the current-turn extraction below) — every task
    // in a multi-task turn re-deriving the same prior beliefs would just duplicate them.
    // isNew:true marks a fact this turn's message actually stated — see harness-runtime.ts's
    // world_model layer_activity report, which only surfaces one of these as "Remembered: ...".
    // Computed once, outside factExtractor: ctx.objective never changes across tasks within one
    // run (harness-runtime.ts's buildInitialContext fixes it to the run's initial objective,
    // always this turn's userMessage for personal-assistant), so re-deriving it per call would
    // just repeat the same work. Phase 4: this is currentTurnFacts (memory-service.ts's
    // buildTurnFacts() merge of the lexical pass and classifyTurnIntent's statesDurableFacts),
    // not just the lexical pass — an LLM-caught fact is now visible to this turn's contradiction
    // detection immediately, not just written to the session store and left for a later turn's
    // re-seed. Deliberately unfiltered by tier here, same as before this phase: these are new
    // candidate statements to check against Knowledge, not Knowledge themselves.
    // AL8a: model_inferred_facts policy — a T1/off decision drops the LLM-derived seeds (lexical
    // user_asserted facts stay); env override and static default keep today's list.
    const factExtractor = createFactSeeder<UserFact>({
      facts,
      current: currentTurnFacts,
      text: (f) => f.text,
      // Phase E / criticism001 #8: contradiction detection reads the Knowledge tier only — an unconfirmed model_inferred guess
      // from an earlier turn must not re-enter the belief pool unless it earned Knowledge-tier promotion (tierForFact).
      isPriorEligible: (f) => isKnowledgeTier(tierForFact(f)),
      // AL8a: model_inferred_facts policy — a T1/off decision drops the LLM-derived seeds (lexical user_asserted facts stay).
      keepCurrent: escalationEnabled('model_inferred_facts', escalationPlan) ? undefined : (f) => f.source !== 'model_inferred',
      cap: FACT_CAP,
    })
    // Facts the semantic change reviewer checks a proposed change against (changeReviewFacts): Knowledge-tier facts from EARLIER
    // turns that the user stated or that earned HIGH trust; this turn's own facts are left out on purpose.
    const changeReviewFactList = reviewFactStatements(facts, (f) => isKnowledgeTier(tierForFact(f)) && factReliability(f) === 'HIGH', (f) => f.text, FACT_CAP)

    // lexicalMode → HARNESS_LEXICAL_OFF, so the harness's own lexical floors follow the same switch.
    syncHarnessLexicalEnv()
    // The options object (order of keys, off switches and gated-off checks present with undefined, the supervisor lines) is the shared
    // harness_run_assembly part; this app supplies its checkers as the table, the gates from its flags and plan, and the event channel.
    const buildRunOptions = (): HarnessRunOptions => assembleHarnessRunOptions<LayerTraceEvent, EscalationPlan>({
      initialTasks,
      maxSteps: Math.max(this.maxSteps, initialTasks.length),
      factExtractor,
      complexitySignal,
      layerPolicy: harnessGatePolicy(escalationPlan),
      reevaluateLayerPolicy: this.layerPolicyMode === 'adaptive' ? ({ failures }: { failures: number }) => harnessGatePolicy(plans.reevaluate(failures)) : undefined,
      hooks: { failurePlan, live: plans.live, enabled: escalationEnabled },
      emit: (e) => this.onTrace?.(e),
      switches: [
        ['skipVerification', !verificationEnabled()],
        ['skipReviewerPass', !reviewerPassEnabled()],
        ['skipControlState', !controlStateGateEnabled()],
        ['experienceLearning', optInLayerEnabled('experience_learning', experienceLearningEnabled(), optInPlan)],
        ['retryFailedTask', retryFailedTaskEnabled()],
        ['retryFailedSystemErrors', retrySystemErrorsEnabled()],
      ],
      runInvestigation,
      supervisor: { on: resolveSupervisorEnabled(), decide: (digest) => decideSupervisorDirective(digest, this.llmClient, this.model(), onUsage) },
      changeReviewFacts: changeReviewFactList,
      onReviewConflict, onFailureModeSwitch, onLearnedStrategySwitch,
      isCheckableCriterion,
      onTaskNotAccomplished: onNotAccomplished,
      shouldPause: pacing,
      askMode: askModeEnabled,
      updateChannel,
      onUpdateChannelError: (message) => this.onTrace?.({ kind: 'error', message }),
      checks: {
        contradiction: async (newBeliefs: BeliefCandidate[], existingBeliefs: BeliefCandidate[]) => {
          const { contradictions } = await checkForContradictions(newBeliefs, existingBeliefs, this.llmClient, this.model(), usageFor('semantic_contradiction'))
          const statementById = new Map([...newBeliefs, ...existingBeliefs].map((b) => [b.id, b.statement]))
          return filterNewContradictions(contradictions, statementById, {
            seen: () => this.assistantSession.getNotifiedContradictions(sessionId),
            record: (seen, signature) => this.assistantSession.recordNotifiedContradiction(sessionId, seen, signature),
            has: (seen, signature) => seen.has(signature),
          })
        },
        changeReview: (input: { changeDescription: string; highConfidenceBeliefs: BeliefCandidate[]; hypothesisPredictions: string[] }) =>
          checkSemanticReviewConflict(input.changeDescription, input.highConfidenceBeliefs, input.hypothesisPredictions, this.llmClient, this.model(), usageFor('change_review')),
        failureMatch: (symptoms: string[], libraryEntries: readonly FailureModeEntry[]) =>
          checkSemanticFailureMatch(symptoms, libraryEntries, this.llmClient, this.model(), usageFor('failure_match')),
        criterionCoverage: (criterion: string, beliefs: Belief[]) =>
          checkSemanticCriterionCoverage(criterion, beliefs, this.llmClient, this.model(), usageFor('criterion_coverage')),
        constraintJudge: (input: { constraints: string[]; reply: string }) => checkConstraints(input, this.llmClient, this.model(), onUsage),
        taskCompletion: (input: { taskDescription: string; output: unknown }) => checkTaskCompletion(input, this.llmClient, this.model(), onUsage),
        hypotheses: (input: { objective: string; observations: string[]; beliefs: string[] }) =>
          precomputedHypotheses !== undefined
            ? Promise.resolve(precomputedHypotheses)
            : proposeCompetingExplanations({ request: userMessage, observations: input.observations, beliefs: input.beliefs }, this.llmClient, this.model(), onUsage),
        hypothesisJudge: (input: { hypotheses: Array<{ id: string; explanation: string; predicted_observations: string[] }>; observations: string[] }) =>
          judgeHypothesesAgainstEvidence(input, this.llmClient, this.model(), onUsage),
        reviewerRevision: reviewerRevisionNote,
      },
      gates: {
        contradiction: escalationHookWired('semantic_contradiction'),
        changeReview: escalationHookWired('change_review'),
        failureMatch: escalationHookWired('failure_match'),
        criterionCoverage: escalationHookWired('criterion_coverage'),
        constraintJudge: semanticConstraintCheckEnabled(),
        taskCompletion: activePlan?.executingOnPlan && semanticTaskCompletionEnabled(),
        hypotheses: optInLayerEnabled('semantic_hypotheses', semanticHypothesesEnabled(), optInPlan) && classification.isUnderdetermined === true,
        reviewerRevision: optInLayerEnabled('reviewer_revision', reviewerRevisionEnabled(), optInPlan) && oneLoopProposer,
        callerConstraints: standingConstraints.length > 0,
        tokenBudget: harnessTokenBudgetTotal() !== undefined && tokensUsed,
      },
      extras: {
        onSemanticHypothesis, onReviewerRevision, callerConstraints: standingConstraints, onConstraintRevision,
        tokenBudget: tokensUsed ? { total: harnessTokenBudgetTotal() ?? 0, used: tokensUsed } : undefined,
      },
    })

    return runHarnessTurn({
      sessionId,
      checkpointStore: this.checkpointStore,
      memory: this.memory,
      objective: userMessage,
      // The plan's own criterion when a durable plan is driving this run — without it the
      // reviewer's implementer lens only ever saw the non-checkable default (which
      // checkSemanticCriterionCoverage skips on sight), so the criterion-coverage hook was
      // unreachable for real traffic. Ad hoc turns keep the default, byte-identical.
      successCriteria: activePlan?.successCriteria.trim() ? [activePlan.successCriteria.trim()] : [NON_CHECKABLE_DEFAULT_CRITERION],
      options: buildRunOptions,
      experienceStore: this.experienceStore,
      runId,
      resumeAttemptCap: RESUME_ATTEMPT_CAP,
      resumeAttemptsKey,
      // Every task in a decomposed graph executes against the same single draftReply —
      // PersonalAssistant still makes only one real content-generating LLM call per turn
      // (plus decomposeObjective's own call, when it ran). Decomposition changes the harness's
      // task-graph *shape* (visible in stepsUsed/nodeExecutionOrder), not the number of
      // distinct replies produced.
      //
      // R2 of the internal plan: flag-OFF (the default) and flag-ON with no caller-supplied
      // proposer are byte-identical to `() => draftReply`, satisfying INV-19. Flag-ON with a real
      // oneLoopProposer swaps it in as the 'default' toolExecutor instead, read once per turn right here.
      proposer: this.oneLoopMode === 'enabled' && oneLoopProposer ? oneLoopProposer : () => draftReply,
      onCheckpointDiscarded: (failedAttempts) => {
        this.onTrace?.({ kind: 'checkpoint_discarded', sessionId, failedAttempts })
      },
      onCheckpoint: (checkpoint) => {
          // Live, mid-run plan position, from the same live task-graph snapshot updatePlanFromRun uses post-turn, so a caller sees "step 3/7" while the run is going.
          onProgress?.(checkpointProgress(checkpoint, {
            maxSteps: this.maxSteps,
            hasPlan: activePlan !== null,
            planPosition: (tasks) => this.planService.computePlanPosition(activePlan as PlanRecord, tasks as Task[]),
          }))
          const node = checkpoint.progress.nodeExecutionOrder.at(-1)
          if (node) this.onTrace?.({ kind: 'harness_node', node, stepsUsed: checkpoint.progress.stepsUsed })
      },
      onFinished: (outcome) => {
        this.telemetry.recordTurn(runId, escalationPlan, outcome.layerActivity, outcome.lastVerification, outcome.status === 'completed', { layerUse, shadowFailureDecision })
      },
      // Q2 — inspected only to decide checkpoint retention, never transformed or swallowed: EscalationHalt still
      // propagates out of run() unexamined, so the sequencer's single try/catch (assistant.ts/ResponseService/
      // AskClarificationService) still does the actual handling. A structured-question escalation about to become
      // `needs_clarification` keeps its checkpoint so a later turn resumes this same run.
      keepCheckpointOnError: (err) => err instanceof EscalationHalt && askModeEnabled && !!err.blocker.questions && err.blocker.questions.length > 0,
    }).then((outcome): HarnessOutcome =>
      outcome.status === 'paused'
        ? { status: 'paused', checkpoint: outcome.checkpoint, lastVerification: outcome.lastVerification, layerActivity: outcome.layerActivity, taskNotes }
        : { status: 'completed', result: outcome.result, lastVerification: outcome.lastVerification, layerActivity: outcome.layerActivity, taskNotes },
    )
  }
}
