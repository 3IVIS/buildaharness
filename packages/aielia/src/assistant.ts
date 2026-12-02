import { auditReply, replyAuditNotice, replyAuditEnabled, auditRetryNudge } from './reply-audit.js'
import { withSideCallPolicy } from './side-call-policy.js'
import { containsActionRecord, stripActionRecord, FORGED_ACTION_RECORD_NOTE } from './action-record.js'
import { deriveConsequentialTools } from '@buildaharness/harness'
import { TOOL_EFFECT_CLASS } from './tool-effect-class.js'
import { resolveEscalationPlan, injectionDetectionEnabled, resolveOptInPlan, optInLayerEnabled } from './layer-policy-wiring.js'
import {
  EscalationHalt,
  InMemoryExperienceStore,
  resolveAskMode as resolveEffectiveAskMode,
  type ExperienceStore,
  type CheckpointStore,
  type ToolExecutorContext,
  type AskResponse,
} from '@buildaharness/harness'
import {
  InMemoryAdapter,
  IndexedDBAdapter,
  DexieExperienceStore,
  InMemoryReminderStore,
  type MemoryAdapter,
  type ILLMClient,
  type ChatMessage,
  type ReminderStore,
  type TokenUsage,
  createUsageAccumulator,
  addUsage,
  runTurnStages,
  proceedTurn,
  finishTurn,
  type TurnDesign,
  type TurnStageHandlers,
  type UsageAccumulator,
} from '@buildaharness/runtime'
import { AbortGate, gateLlmClient, raceAbort, TurnAbortedError } from './turn-abort.js'
import { detectHomogeneousBatchList } from './batch-list-detector.js'
import { classifyAndTraceExecutionMode } from './execution-mode.js'
import { evaluateTurnPolicy } from './turn-policy.js'
import { workspaceRelative, type FileToolsContext } from './file-tools.js'
import type { ApprovalScope } from './approval-memory.js'
import type { UndoLogEntry } from './action-snapshot.js'
import type { WebToolsContext } from './web-tools.js'
import type { ShellToolsContext } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'
import type { SpendCapConfig, SpendState } from './spend-cap.js'
import { SYSTEM_PROMPT } from './system-prompt.js'
import { processWriterMessage, type WriterChatPort } from './writer/writer-chat-turn.js'
import type { TraceEvent } from './trace-events.js'
import type { AssistantToolStep } from './tool-step.js'

import type { LayerPolicyMode } from '@buildaharness/harness'
import { MemoryService, DEFAULT_MEMORY_BUDGET_CHARS, buildTurnFacts, type MemorySummary, type MemoryExport, type AuditEntry, type MemoryStatus, type MemoryInjection, type ConsolidationOutcome } from './memory-service.js'
import type { EventFilter, MemoryEvent } from './memory-events.js'
import { resolveMemoryWriteMode, type MemoryWriteMode } from './memory-governance.js'
import { memoryConsolidationEnabled, type ConsolidationProposal } from './memory-consolidation.js'
import type { UserFact } from './fact-extraction.js'
import { REVIEW_NOTE_PREFIX, reviewNoticeText } from './review-checker.js'
import { renderHypothesisNote, hypothesisContextMessage, proposeCompetingExplanations, semanticHypothesesEnabled, HYPOTHESIS_NOTE_PREFIX } from './semantic-hypotheses.js'
import type { SemanticHypothesisProposal, Task } from '@buildaharness/harness'
import { RECOVERY_NOTE_PREFIX, recoveryNoteText, learnedRecoveryNoteText } from './recovery-note.js'
import { REVISION_NOTE_PREFIX } from './reviewer-revision.js'
import { AssistantSession, type TranscriptSearchHit } from './assistant-session.js'
import { episodicDigestEnabled, type SessionDigest } from './episodic-digest.js'
import { recallPointerBlock, storeDigestReader } from './recall-tool.js'
import { semanticCompactionEnabled, summarizeOlderMessages } from './semantic-compaction.js'
import { MemoryReviewer, memoryReviewerEnabled } from './memory-reviewer.js'
import { AgentLoop, OneLoopPause, type BatchBudgetTrace, type ToolLoopResult } from './agent-loop.js'
import type { TurnIntentClassification, FactCategory } from './turn-intent-classifier.js'
import { ActionApprovalService, type ResumeOptions } from './action-approval-service.js'
import { PlanService } from './plan-service.js'
import { PlanDraftingService } from './plan-drafting-service.js'
import { planQuestionRoutingMode, renderPlanStateBlock, renderStuckPlanNudge, shouldRoutePlanQuestion, shouldSetAsideStuckPlan, stuckPlanResumeEnabled } from './plan-question.js'
import { buildStepInstruction, planStepPromptEnabled } from './plan-step-prompt.js'
import { withInstructionFragments, type InstructionFragments } from './instruction-fragments.js'
import { decomposedAnswerOnceEnabled } from './decomposed-answer.js'
import { withProcedureHint, type ProcedureEntry } from './procedure-library.js'
import { PlanApprovalService, type PlanDecision, type PlanApprovalEdits } from './plan-approval-service.js'
import { PlanSketchService } from './plan-sketch-service.js'
import type { PlanRecord } from './plan-store.js'
import type { GoalGraphRecord } from './goal-graph-store.js'
import { TurnInterpreter } from './turn-interpreter.js'
import { HarnessBridge } from './harness-bridge.js'
import { semanticConstraintCheckEnabled } from './constraint-check.js'
import { wrapProposerWithInjectedFailure } from './benchmark-injected-failure.js'
import { DEFAULT_ONE_LOOP_MODE, type OneLoopMode } from './one-loop-flag.js'
import { DEFAULT_ASK_MODE, type AskMode } from './ask-mode-flag.js'
import { DEFAULT_AMBIGUITY_GUARD_MODE, type AmbiguityGuardMode } from './ambiguity-guard-flag.js'
import { DEFAULT_PLAN_MODE, type PlanRolloutMode } from './plan-mode-flag.js'
import { AskClarificationService } from './ask-clarification-service.js'
import { formatAskQuestions } from './ask-response-format.js'
import { ResponseService } from './response-service.js'
import { createSteeringReconcileChannel } from './goal-graph-reconcile.js'
import { loadGoalGraphRecord, saveGoalGraphRecord, createEmptyGoalGraphRecord } from './goal-graph-store.js'
import { proposeNextSteps, proposeTurnNextSteps } from './next-step-proposer.js'
import { checkReplyGrounding, semanticGroundingEnabled } from './grounding-check.js'
import { buildNextStepContext, type NextStepContext } from './next-step-context.js'
import type { GoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
import { selectActiveThread } from './goal-thread-scheduler.js'
import { resolveTurnGoalThread } from './goal-thread-identity.js'
import { getGoalGraphState, type GoalGraphState } from './goal-graph-service.js'
import type { LiveSteeringChannel } from './live-steering-channel.js'
import type { AssistantSource } from './assistant-source.js'
import type { DebugLogEntry } from './debug-log.js'
import type { AssistantTurnResult, AssistantProgress, ProposerKind } from './assistant-types.js'
import { resolveSupervisorEnabled } from './supervisor-flag.js'

// Re-exported for full backward compatibility — every one of these used to be defined directly
// in this file; they now live in the module that owns their logic (see each module's own doc
// comment), and this file re-exports them under their original names so existing imports from
// './assistant.js' (index.ts, cli.ts, cli-session.ts, assistant.test.ts) keep working unchanged.
export type { MemorySummary, MemoryExport, PendingFact } from './memory-service.js'
export type { FactCategory } from './turn-intent-classifier.js'
export type { IndexedMessage, TranscriptSearchHit } from './assistant-session.js'
export type { GoalGraphState, GoalThreadView, GoalThreadVisibility, GoalTaskSummary } from './goal-graph-service.js'
export type { BatchBudgetState } from './agent-loop.js'
export { trimmedAverage, nextItemBudget } from './agent-loop.js'
export type { AssistantSource } from './assistant-source.js'
export type { DebugLogEntry } from './debug-log.js'
export type { AssistantTrace, AssistantTurnResult, AssistantProgress, ProposerKind } from './assistant-types.js'
export type { PlanDecision, PlanApprovalEdits } from './plan-approval-service.js'
export type { PlanMode } from './plan-store.js'

/** Adds token usage records together; undefined when none carried any. */
function sumUsage(parts: (TokenUsage | undefined)[]): TokenUsage | undefined {
  let total: TokenUsage | undefined
  for (const u of parts) {
    if (!u) continue
    total = {
      inputTokens: (total?.inputTokens ?? 0) + u.inputTokens,
      outputTokens: (total?.outputTokens ?? 0) + u.outputTokens,
      costUsd: u.costUsd !== undefined ? (total?.costUsd ?? 0) + u.costUsd : total?.costUsd,
      cachedInputTokens: u.cachedInputTokens !== undefined ? (total?.cachedInputTokens ?? 0) + u.cachedInputTokens : total?.cachedInputTokens,
    }
  }
  return total
}

/**
 * The order of one turn (the shared `turn_sequencer` part runs it). A stage ends the turn by finishing it with a result; the statuses it may
 * stop at to wait for a person are listed as `pauses`.
 */
export const TURN_DESIGN: TurnDesign = {
  stages: [
    { id: 'goal_scope' },
    { id: 'resume_action', pauses: ['needs_approval', 'escalated'] },
    { id: 'resume_clarification', pauses: ['needs_clarification'] },
    { id: 'resume_plan_approval', pauses: ['needs_plan_approval'] },
    { id: 'plan_mode', pauses: ['needs_plan_approval', 'needs_clarification'] },
    { id: 'prepare' },
    { id: 'classify', pauses: ['needs_approval'] },
    { id: 'standing_rules' },
    { id: 'plan_gate', pauses: ['needs_plan_approval'] },
    { id: 'draft', pauses: ['needs_approval', 'escalated'] },
    { id: 'trivial' },
    { id: 'tasks' },
    { id: 'harness', pauses: ['needs_clarification', 'needs_approval', 'escalated'] },
  ],
}

type TurnOutcome = AssistantTurnResult | Promise<AssistantTurnResult>

/** The working state of one turn, handed from stage to stage. A field set by a stage is read only by stages after it. */
interface TurnState {
  userMessage: string
  readonly options: TurnOptions
  readonly sessionId: string
  readonly transcriptKey: string
  goalThreadId: string | undefined
  readonly usage: UsageAccumulator
  readonly accumulateUsage: (u: TokenUsage) => void
  transcript: Awaited<ReturnType<AssistantSession['loadAndCompactTranscript']>>
  facts: Awaited<ReturnType<MemoryService['loadFacts']>>['facts']
  knownFactKeys: Awaited<ReturnType<MemoryService['loadFacts']>>['knownFactKeys']
  recallBlock: string
  systemPrompt: string
  classification: TurnIntentClassification
  planForCancelCheck: PlanRecord | null
  optInPlan: ReturnType<typeof resolveOptInPlan>
  planQuestionPlan: PlanRecord | null
  setAsidePlan: PlanRecord | null
  askModeEnabled: boolean
  draftReply: string
  sources: AssistantSource[] | undefined
  batchBudgetTrace: BatchBudgetTrace | undefined
  steeringAdapter: ReturnType<typeof createSteeringReconcileChannel> | undefined
  readonly reviewReasons: string[]
  readonly reviewNotes: string[]
  readonly recoveryNotes: string[]
  readonly hypothesisNotes: string[]
  readonly revisionNotes: string[]
  precomputedHypotheses: SemanticHypothesisProposal[] | null | undefined
  oneLoopProposer: ((toolCtx: ToolExecutorContext) => Promise<unknown>) | undefined
  oneLoopSources: AssistantSource[] | undefined
  oneLoopBatchBudget: (() => BatchBudgetTrace | undefined) | undefined
  planStepDescriptions: Map<string, string> | undefined
  shareAnswerAcrossTasks: boolean
  initialTasks: Task[]
  activePlan: PlanRecord | null
}

const isBrowser = (): boolean => typeof indexedDB !== 'undefined'

/** Result of `/memory confirm`/`/memory reject` (single index or bulk category) — see PersonalAssistant.confirmPendingFact/rejectPendingFact. */
export type MemoryPendingOutcome =
  | { ok: true; facts: UserFact[]; conflictNotices: string[] }
  | { ok: false; error: string }

const FACT_CATEGORIES: FactCategory[] = ['identity', 'health', 'preference', 'location', 'occupation', 'relationships', 'project', 'other']

/** `selector` matches a FactCategory name (case-insensitive) — used by confirmPendingFact/rejectPendingFact to distinguish `/memory confirm health` from `/memory confirm 3`. */
function asFactCategory(selector: string): FactCategory | undefined {
  const normalized = selector.trim().toLowerCase()
  return FACT_CATEGORIES.find((c) => c === normalized)
}

/** `/memory`'s pending listing is 1-based for the user; MemoryService's confirm/reject take a 0-based index. Returns undefined for anything that isn't a positive integer. */
function parsePendingIndex(selector: string): number | undefined {
  const n = Number.parseInt(selector.trim(), 10)
  return Number.isInteger(n) && n >= 1 ? n - 1 : undefined
}

/** How long a new turn waits for a stopped turn's pending model call to come back before going ahead anyway. */
const STOPPED_TURN_GRACE_MS = 10_000

export interface TurnOptions {
  sessionId?: string
  /** Internal: this turn is the one-time correction the reply audit asked for; it is not a user message and is never retried again. */
  auditRetry?: boolean
  /** M4: a scripted / piped / batch caller. The post-turn memory reviewer is skipped for it (it only runs for an interactive session). */
  nonInteractive?: boolean
  approved?: boolean
  pendingActionId?: string
  /**
   * Q2 of the internal plan — resolves a staged `needs_clarification`
   * result (see AssistantTurnResult.pendingClarificationId) with the user's answer. Mirrors
   * `pendingActionId`/`approved`'s own "resolved by ID, never re-derived" shape:
   * `clarificationAnswer` must answer exactly the questions that were staged, validated
   * server-side (INV-28) regardless of what the client already checked.
   */
  pendingClarificationId?: string
  clarificationAnswer?: AskResponse
  /**
   * P2 of the internal plan — resolves a staged `needs_plan_approval`
   * result (see AssistantTurnResult.planApprovalId) with the user's decision. Mirrors
   * `pendingActionId`/`approved`'s "resolved by ID, never re-derived" shape: what gets
   * approved/declined is exactly the plan that was staged, never re-drafted.
   */
  planApprovalId?: string
  /** `'approve'`/`'approve_with_edits'`/`'decline'` — required to resolve `planApprovalId`; omitting it leaves the plan `awaiting_approval` (fail closed), same as an unanswered clarification. */
  planDecision?: PlanDecision
  /** Only meaningful with `planDecision: 'approve_with_edits'` — cancels/edits applied before the plan is activated. */
  planEdits?: PlanApprovalEdits
  /**
   * Per-session override — tier 2 of Q1's three-tier INV-29 resolution. `'disabled'` forces
   * plain free-text-fallback escalations for this turn even when the global `askMode` config is
   * `'enabled'`. Absent/`'enabled'` defers to the global flag. Never widens the global flag: an
   * override can only turn structured questions off relative to it, never on when the global
   * flag is off.
   */
  askMode?: AskMode
  /**
   * Stops the turn: once it fires, no further model call starts or is kept, the transcript is left as it was before
   * the turn, and `turn()` resolves with `status: 'cancelled'` right away. Ignored when resuming a staged action
   * (`pendingActionId`), because that applies a write/shell/email the user already approved and must not be half-done.
   */
  signal?: AbortSignal
  onProgress?: (progress: AssistantProgress) => void
  /**
   * Called with each token as the model's reply streams in. On the plain chat
   * path (no tool loop active) this is the turn's one real LLM call, read via
   * callChat. On the tool-loop path (fileTools/webTools configured), every
   * tool-bearing round trip stays non-streaming — callChatStructured isn't a
   * streaming call for either backend — but once the model stops calling tools,
   * one extra callChat request re-asks for that same final answer as a real
   * streamed completion, *only when `onToken` is supplied* (so a caller who
   * doesn't listen never pays for it). ClaudeCliLLMClient's callChat isn't real
   * per-token streaming either way (it yields the whole reply as one chunk) —
   * this only reads token-by-token on the proxy backend.
   */
  onToken?: (token: string) => void
  /**
   * Called once per tool call as it happens, with a human-readable summary — the "what
   * step is the assistant on right now" signal, distinct from onTrace's name/status-only
   * telemetry. Fires for every backend: the proxy backend's tool loop reports each call it
   * dispatches directly; the claude-cli backend reports calls its own agentic loop makes
   * autonomously inside a single subprocess call, via ChatOptions.onToolStep (see
   * ClaudeCliLLMClient).
   */
  onToolStep?: (step: AssistantToolStep) => void
  /**
   * **Benchmark harness only.** Wraps the one-loop
   * proposer so its first `failIterations` harness iterations report a failed execution
   * and `seedFailures` recurring same-class records are seeded into the run's
   * `failureDiagnostics` — enough to trip `cannotMakeProgress()` on iteration 1 and
   * exercise the Trajectory Supervisor's stall edge inside a single benchmark turn. Never
   * set by a real caller; ignored unless the one-loop proposer path is active.
   */
  __benchmarkInjectedFailure?: { failIterations: number; seedFailures: number; onInjected?: () => void; symptom?: string }
  /**
   * Phase 4 of plans/hierarchical_goal_tree_and_steering_plan.html (R1/R4) — the session-scoped
   * LiveSteeringChannel a caller (cli.ts/App.tsx, Phase 3) built for mid-task steering. When
   * present, `turn()` wraps it in a scope×urgency-classifying UpdateChannel
   * (goal-graph-reconcile.ts) and threads it into harnessBridge.run() so queued messages are
   * absorbed at the harness's own checkCallerUpdates iteration boundary instead of waiting for
   * the turn to finish. PersonalAssistant never reads goalGraphMode itself (same convention as
   * oneLoopMode/askMode/planMode) — the caller decides whether to pass this at all; when absent,
   * behavior is exactly today's (INV-43). Whatever this turn's harness run doesn't get around to
   * classifying (it ends before the queue drains, or never calls harnessBridge.run() at all — a
   * trivial turn) is pushed back onto this same channel in a `finally`, so the caller's own
   * post-turn fallback drain (built in Phase 3) still picks it up — R4's "never silently drop"
   * holds either way.
   */
  steeringChannel?: LiveSteeringChannel
}

export interface PersonalAssistantOptions {
  llmClient: ILLMClient
  model?: string
  /**
   * The already-resolved project label a project-scoped fact gets tagged with and filtered
   * against — see UserFact.project's doc comment. Callers resolve `config.activeProject ??
   * workspaceRoot` themselves (cli.ts's buildAssistant) before passing it in; PersonalAssistant
   * doesn't know about workspaceRoot itself (it's a per-tool option, not assistant-wide — see
   * fileTools/shellTools/actionTools). Undefined/empty leaves every fact unscoped, matching a
   * fresh install with no workspace concept at all.
   */
  activeProject?: string
  /** M1: character budget for the facts block under `AUDIT_MEMORY_BUDGETED_RENDER` — see config.ts's `memoryBudgetChars`. */
  memoryBudgetChars?: number
  /** M6: where model-originated memory writes may land (`auto`/`staged`/`user_only`, default `staged`) — see memory-governance.ts. Changeable live via `setMemoryWriteMode`. */
  memoryWriteMode?: MemoryWriteMode
  /**
   * M5: run memory consolidation in the background on `/new` (`clearSession`). Off unless the host sets it: the CLI does; chat-ui must not until M6's pending-queue controls exist (D1 stages every proposal, and a browser user could not review one). Still gated by `AUDIT_MEMORY_CONSOLIDATION`.
   */
  consolidateOnNewSession?: boolean
  /** Conversation transcript storage — defaults to an in-process Map, swap for IndexedDBAdapter in the browser. */
  memory?: MemoryAdapter
  /** Learning-layer store — persist and pass the same instance back in across sessions to retain strategy weights. */
  experienceStore?: ExperienceStore
  /** Stores an in-flight harness run's checkpoint so a crash/reload mid-turn can resume instead of losing the turn. */
  checkpointStore?: CheckpointStore
  /**
   * Caps both the harness's plan-driven main loop (auto-raised there via
   * `Math.max(maxSteps, initialTasks.length)` so a decomposed plan is never starved) and the
   * ReAct-style tool loop's round-trips (AgentLoop.runToolLoop) — one shared per-turn step
   * budget rather than two independently-tuned constants. Defaults to 15: high enough that a
   * legitimate multi-query research task (e.g. "find primary schools near me", which can
   * easily take 5+ real search round-trips) doesn't get cut off mid-work, while still bounding
   * a stuck/looping model.
   */
  maxSteps?: number
  /**
   * When set, `turn()` gives the model real read_file/list_directory/write_file
   * tools scoped to `workspaceRoot` instead of a single plain chat call. Absent
   * by default — behavior is byte-for-byte unchanged from before this option existed.
   * `write_file` never executes inline; it always stages a proposal and the turn
   * returns `needs_approval` with a `pendingWriteId`.
   */
  fileTools?: FileToolsContext
  /**
   * When set, `turn()` also gives the model web_search/fetch_url tools, grounding replies in external content.
   * Absent by default — behavior is unchanged when unset. Results from these two tools are wrapped in
   * `<untrusted_external_content>` before they reach the model (see trust-tagging.ts) — unlike file tools,
   * this is content the assistant does not vouch for.
   */
  webTools?: WebToolsContext
  /**
   * When set, `turn()` gives the model a real run_shell_command tool scoped to `workspaceRoot`.
   * Every call is gated on approval, full stop — there is no "safe subset" the way `read_file` is
   * safe within `write_file`'s tool group (a shell command has no structural split between "reads"
   * and "mutates"). Once approved, the command's stdout+stderr is wrapped in
   * `<untrusted_external_content>` (same trust boundary as web_search/fetch_url — see
   * trust-tagging.ts) before it's saved into the transcript, since it can carry the same kind of
   * injection-shaped content a fetched web page can. Independent of `fileTools`/`webTools` so a
   * caller can enable file/web access without ever exposing shell.
   */
  shellTools?: ShellToolsContext
  /**
   * When set, `turn()` gives the model real "effect" tools — today `send_email` — scoped to
   * `workspaceRoot` for staging. Every call is approval-gated exactly like `write_file` /
   * `run_shell_command`: the model can only propose a message, never deliver one. On approval,
   * `applyPendingAction` calls `sendEmail` (email.ts's Resend transport / email-smtp.ts's SMTP
   * transport — wired in by a Node caller, never imported here). Independent of
   * `fileTools`/`webTools`/`shellTools`. Absent by default — no `send_email` tool exists unless set.
   */
  actionTools?: ActionToolsContext
  /** Stores reminders detected from "remind me"/"set a reminder"-shaped requests — defaults to an in-process store. See ReminderStore's `dueAt` doc: v1 stores raw text only, no time parsing, so `listDue()` won't return these yet. */
  reminderStore?: ReminderStore
  /** Advisor-adopted instruction fragments, already loaded once at session start (see instruction-fragments.ts). Absent or empty: every prompt is unchanged. */
  instructionFragments?: InstructionFragments
  /** Validated reusable procedures (see procedure-library.ts). Absent or empty: planning prompts are unchanged. */
  procedureLibrary?: ProcedureEntry[]
  /** Structured turn telemetry — turn/risk/triviality/harness-node/tool-call/escalation/error events. Purely additive instrumentation; no behavior change when unset. */
  onTrace?: (event: TraceEvent) => void
  /**
   * Full message/tool content for live debugging — deliberately separate from `onTrace`
   * (which is name/status-only by design, safe to hand to an arbitrary sink; see its own doc
   * comment) since this one carries the actual conversation. Off by default: nothing is
   * logged anywhere unless a caller wires this in. See DebugLogEntry.
   */
  onDebugLog?: (entry: DebugLogEntry) => void
  /**
   * Equivalent of Claude Code's own --dangerously-skip-permissions (see AssistantConfig's doc
   * comment in config.ts). When true, both the message-level risk gate and write_file/
   * run_shell_command's per-call staging resolve as if the user had already said yes, instead
   * of returning `needs_approval` — turn() auto-applies a staged action the same way a second
   * turn() call with `approved: true` would. The underlying sandboxing (path validation, SSRF
   * guard, shell env allowlist, output truncation, timeout) is never skipped — only the ask.
   * Off by default.
   */
  dangerouslySkipPermissions?: boolean
  /**
   * Aielia Write (T13): when set, each writer message is read for reviewer comments, decisions and corrections to sources, the result is
   * stored per article through this port (not per session), and the open items of the active article are added to the system prompt
   * on every turn. Unset (every other caller) means none of this runs. See plans/aielia_write_article_model_plan.html, section 8.
   */
  writerChat?: WriterChatPort
  /**
   * Opt-in session spend/turn-count ceilings — see spend-cap.ts. Undefined by default, same as
   * every other field here that changes behavior only when a caller sets it: no ceiling means
   * exactly today's unbounded behavior. Checked once per turn, before any LLM call that turn
   * would make (see turn()) — never mid-turn.
   */
  spendCap?: SpendCapConfig
  /**
   * R2 of the internal plan — see one-loop-flag.ts's doc comment for the
   * full rollout rationale. 'disabled' (the default, for the whole R2-R4 rollout window): today's
   * behavior, byte-for-byte — HarnessBridge.run() always uses `() => draftReply` as its toolFn,
   * regardless of whether a caller happens to supply a proposer. 'enabled' lets a supplied
   * proposer (see HarnessRunParams.oneLoopProposer) actually be used. PersonalAssistant itself
   * never touches process.env — only cli.ts (or an equivalent surface entry point) is expected to
   * call resolveOneLoopMode(process.env) and pass the result here.
   */
  oneLoopMode?: OneLoopMode
  /** AL8a — layer policy mode ('static' default = today's behaviour). Resolved by the surface via resolveLayerPolicyMode; PersonalAssistant never reads process.env for it. */
  layerPolicyMode?: LayerPolicyMode
  /**
   * R7 (Tier 1.5) — next-step suggestions, one bounded LLM call each: after every full
   * (non-trivial, `ok`) turn, up to three options are attached to the result as `nextSteps` for
   * the front end to show under the reply; and when a GoalThread finishes its last task, its own
   * suggestions are persisted on the thread for `/goals`. Defaults to 'disabled' — like
   * oneLoopMode/askMode/planMode, the front end resolves the flag (cli.ts / App.tsx pass
   * `config.goalGraphSuggestMode`, which defaults to enabled), so a library or benchmark caller
   * that never asks for suggestions makes no extra call and sees no new field (INV-43).
   */
  goalGraphSuggestMode?: GoalGraphSuggestMode
  /** Run the reply audit (reply-audit.ts) after each successful turn; defaults to the AIELIA_REPLY_AUDIT env gate (on). */
  replyAudit?: boolean
  /**
   * Q2 of the internal plan — global-flag control point (tier 1 of
   * INV-29) for the ask-question mechanism. Undefined (the default) falls back to
   * `DEFAULT_ASK_MODE` ('disabled') — today's behavior, byte-for-byte: every escalation stays on
   * the plain `escalated`/`reply: null` path. Only cli.ts/chat-ui's App.tsx (or an equivalent
   * surface entry point) is expected to resolve this from ASSISTANT_ASK_MODE/
   * VITE_ASSISTANT_ASK_MODE and pass it down — PersonalAssistant itself never touches
   * process.env, mirroring oneLoopMode's own convention.
   */
  askMode?: AskMode
  /**
   * P11 of the internal plan — see plan-mode-flag.ts's doc comment for
   * the full rollout rationale. 'legacy' (the default, for the whole rollout window): P3's
   * judgment-based auto-trigger below never fires, so `turn()` never auto-enters plan mode's
   * exclusive drafting+approval loop — today's behavior, byte-for-byte, for every real user turn.
   * 'gated' lets that auto-trigger run. PersonalAssistant itself never touches process.env — only
   * cli.ts/chat-ui's App.tsx (or an equivalent surface entry point) is expected to call
   * resolvePlanMode(process.env)/normalizePlanMode(import.meta.env...) and pass the result here.
   */
  planMode?: PlanRolloutMode
  /**
   * AL3a — see ambiguity-guard-flag.ts. Absent/'disabled' (the default): routing is byte-identical to
   * before. 'enabled': a consequential turn whose request doesn't determine the action gets a
   * clarifying question instead of a staged guess. PersonalAssistant never reads process.env; the
   * surface entry point resolves ASSISTANT_AMBIGUITY_GUARD / `/config set ambiguityGuardMode`.
   */
  ambiguityGuardMode?: AmbiguityGuardMode
}

/**
 * A light, everyday-use wrapper around HarnessRuntime: one harness run per chat turn,
 * one real LLM call per turn (skipped entirely while a HIGH-risk action awaits approval).
 * Conversation history lives beside the harness run (in `memory`), not inside it — each
 * turn's WorldModel/TaskGraph/etc. are scratch state for that single turn, same as the
 * rest of the 11-layer runtime; only the transcript, the ExperienceStore, and (while a
 * turn is actually in flight) a HarnessRunState checkpoint persist.
 *
 * Phase 4d of the architecture remediation plan split this class's internals into 8
 * single-purpose collaborators (MemoryService, AssistantSession, AgentLoop,
 * ActionApprovalService, PlanService, TurnInterpreter, HarnessBridge, ResponseService), each
 * constructed once here and wired together. This class itself is now a thin facade + sequencer:
 * its public constructor signature and every public method below are unchanged, so every
 * existing caller (cli.ts, chat-ui's App.tsx, assistant.test.ts's ~89 `new PersonalAssistant(...)`
 * call sites) keeps working with zero call-site changes.
 */
export class PersonalAssistant {
  private readonly llmClient: ILLMClient
  private readonly abortGate: AbortGate = {}
  /** A stopped turn whose in-flight model call has not come back yet. Its gate stays armed until it settles, so it cannot write the transcript late. */
  private stoppedWork?: Promise<void>
  private model?: string
  private activeProject?: string
  private memoryBudgetChars?: number
  private memoryWriteMode: MemoryWriteMode
  private consolidateOnNewSession = false
  private readonly memory: MemoryAdapter
  private readonly webTools?: WebToolsContext
  private readonly onTrace?: (event: TraceEvent) => void
  private readonly onDebugLog?: (entry: DebugLogEntry) => void
  private readonly dangerouslySkipPermissions: boolean
  private readonly writerChat: WriterChatPort | undefined
  /** Whenever any of fileTools/webTools/shellTools is configured, `turn()` routes through AgentLoop instead of a single plain chat call — computed once here since it never changes for the lifetime of an instance. */
  private readonly toolLoopWillRun: boolean
  private readonly instructionFragments: InstructionFragments | undefined
  private readonly procedureLibrary: ProcedureEntry[] | undefined
  /** R3 of the internal plan — mirrors the same flag HarnessBridge was given at construction, kept here too so runTurn can decide whether to defer the tool loop into a harness-driven proposer instead of precomputing draftReply. See PersonalAssistantOptions.oneLoopMode's doc comment. */
  private readonly oneLoopMode: OneLoopMode
  private readonly layerPolicyMode: LayerPolicyMode
  /** Q2 — global-flag tier of the ask-question mechanism's three-tier INV-29 resolution. See PersonalAssistantOptions.askMode's doc comment. */
  private readonly askMode: AskMode
  /** P11 — gates whether P3's auto-trigger below can ever enter plan mode for real traffic. See PersonalAssistantOptions.planMode's doc comment. */
  private readonly planMode: PlanRolloutMode
  /**
   * Scratch slot for which proposer drove the most recent runTurn — read by `turn()` to stamp
   * AssistantTurnResult.proposerKind, and emitted as a 'proposer_selected' trace event from
   * runTurn itself. A single mutable field is safe because `turn()` is awaited end to end (turns
   * never overlap within one instance). See AssistantTurnResult.proposerKind and
   * the internal plan phase B1.
   */
  private lastProposerKind: ProposerKind = 'posthoc'
  /** See PersonalAssistantOptions.goalGraphSuggestMode. */
  private readonly goalGraphSuggestMode: GoalGraphSuggestMode

  private readonly memoryService: MemoryService
  /** M4 post-turn cross-turn memory reviewer; inert unless `AUDIT_MEMORY_REVIEWER` is on. */
  private readonly memoryReviewer: MemoryReviewer
  private readonly session: AssistantSession
  private readonly agentLoop: AgentLoop
  private readonly actionApproval: ActionApprovalService
  /** Set when the reply was already logged by the reply-ready hook this turn (see AssistantSession.replyReadyHook). */
  private replyLoggedEarly = false
  /** Automatic correction retries still allowed for the current user message; resumed (approval) turns share it so a retry cannot chain. */
  private auditRetryBudget = 1
  /** The session of the turn in progress, for log lines written by code that has no session of its own (the side-call retry note). */
  private lastSessionId = 'default'
  /** The last real (not fail-safe) risk classification of a user message, per session, for the audit retry that may correct its reply. */
  private readonly lastClassifiedBySession = new Map<string, TurnIntentClassification>()
  /** Files, directories and pages each session's turns have read (tool and target, oldest first, capped): the reply audit needs reads from EARLIER turns too, or a correct answer about a file read last turn looks like an unverified outside fact (V1). In memory only; cleared with the session. */
  private readonly sourcesReadBySession = new Map<string, string[]>()
  /** Index into the action list where the current user message's actions start; an approval resume is a separate turn() call but the same user message. */
  private userMessageActionsStart = 0
  private readonly replyAuditOn: boolean
  private readonly planService: PlanService
  private readonly planApproval: PlanApprovalService
  private readonly planDrafting: PlanDraftingService
  private readonly planSketch: PlanSketchService
  private readonly turnInterpreter: TurnInterpreter
  private readonly harnessBridge: HarnessBridge
  private readonly responseService: ResponseService
  private readonly askClarification: AskClarificationService

  constructor(options: PersonalAssistantOptions) {
    // Inside the abort gate: a stopped turn must not wait out a hedged attempt. The note is what makes a slow endpoint visible in the activity log.
    this.llmClient = gateLlmClient(
      withSideCallPolicy(options.llmClient, { onHedge: ({ afterMs }) => this.onDebugLog?.({ kind: 'note', sessionId: this.lastSessionId, content: `a model side call had not answered after ${Math.round(afterMs / 1000)}s; asked a second time beside it` }) }),
      this.abortGate,
    )
    this.model = options.model
    this.activeProject = options.activeProject
    this.memoryBudgetChars = options.memoryBudgetChars
    this.memoryWriteMode = resolveMemoryWriteMode(options.memoryWriteMode)
    this.consolidateOnNewSession = options.consolidateOnNewSession === true
    this.memory = options.memory ?? new InMemoryAdapter({ scope: 'thread', namespace: 'personal-assistant' })
    const experienceStore = options.experienceStore ?? new InMemoryExperienceStore()
    const checkpointStore = options.checkpointStore ?? new InMemoryAdapter({ scope: 'thread', namespace: 'personal-assistant-checkpoints' })
    const maxSteps = options.maxSteps ?? 15
    const fileTools = options.fileTools
    this.webTools = options.webTools
    const shellTools = options.shellTools
    const actionTools = options.actionTools
    const reminderStore = options.reminderStore ?? new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: 'personal-assistant-reminders' }))
    this.onTrace = options.onTrace
    this.instructionFragments = options.instructionFragments
    this.procedureLibrary = options.procedureLibrary
    this.onDebugLog = options.onDebugLog
    this.dangerouslySkipPermissions = options.dangerouslySkipPermissions ?? false
    this.writerChat = options.writerChat
    const spendCap = options.spendCap
    this.toolLoopWillRun = Boolean(fileTools || this.webTools || shellTools || actionTools)
    this.oneLoopMode = options.oneLoopMode ?? DEFAULT_ONE_LOOP_MODE
    this.askMode = options.askMode ?? DEFAULT_ASK_MODE
    this.planMode = options.planMode ?? DEFAULT_PLAN_MODE

    // Threaded as a getter closure — never a captured string — into every collaborator that
    // reads the current model, so `setModel()` (the `/model` command) keeps working for all of
    // them mid-session instead of freezing whichever model was set at construction time.
    const model = (): string | undefined => this.model
    // Same getter-closure convention as `model` above — MemoryService reads this fresh on every
    // recordFacts()/loadFacts() call, so setActiveProject() takes effect on the very next turn.
    const currentProject = (): string => this.activeProject ?? ''

    this.memoryService = new MemoryService(this.memory, reminderStore, experienceStore, this.llmClient, model, currentProject, () => this.memoryBudgetChars ?? DEFAULT_MEMORY_BUDGET_CHARS, () => this.memoryWriteMode)
    // M5: registered here (not per host) so every host and every /config-set rebuild gets it; the consolidator itself is gated by AUDIT_MEMORY_CONSOLIDATION + /memory off.
    this.memoryService.registerConsolidator(async ({ sessionId }) => this.runRegisteredConsolidation(sessionId))
    this.memoryReviewer = new MemoryReviewer(this.memoryService, this.llmClient, () => this.model, (sid) => this.session.getTranscript(sid))
    this.session = new AssistantSession(this.memory, checkpointStore, spendCap, model, fileTools, shellTools, actionTools)
    this.agentLoop = new AgentLoop(
      this.memory,
      this.llmClient,
      model,
      fileTools,
      this.webTools,
      shellTools,
      actionTools,
      reminderStore,
      maxSteps,
      this.onTrace,
      this.onDebugLog,
    )
    // M3: recall_memory reads episodic digests through the memory service's DigestStore (offered only under AUDIT_RECALL_TOOL).
    this.agentLoop.digestReader = storeDigestReader(this.memoryService.digests)
    // A write over an existing file is refused unless this session read it or wrote it itself (see AgentLoop.unreadExistingFile).
    this.agentLoop.sessionKnowsFile = (sessionId, relative) => {
      const root = fileTools?.workspaceRoot ?? ''
      if ((this.sourcesReadBySession.get(sessionId) ?? []).some((entry) => entry.startsWith('read_file: ') && workspaceRelative(root, entry.slice('read_file: '.length)) === relative)) return true
      return this.actionApproval.appliedActions.some((action) => action.startsWith('wrote ') && workspaceRelative(root, action.slice('wrote '.length)) === relative)
    }
    // Plan mode's P5 file-backed persistence reuses AssistantSession's existing
    // write_file/run_shell_command workspace lookup rather than re-deriving fileTools/
    // shellTools/actionTools precedence a second time here — `undefined` on a surface with no
    // real filesystem (e.g. a browser tab), same as undoWorkspace()'s other callers.
    this.planService = new PlanService(this.memory, this.session.undoWorkspace())
    this.planApproval = new PlanApprovalService(this.planService, this.session, this.onTrace)
    this.planDrafting = new PlanDraftingService(this.planService, this.session, this.llmClient, model, this.planApproval, this.onTrace, this.agentLoop, this.memory)
    this.planSketch = new PlanSketchService(this.llmClient, model, this.onTrace, this.agentLoop)
    this.actionApproval = new ActionApprovalService(
      this.memory,
      this.llmClient,
      model,
      fileTools,
      shellTools,
      actionTools,
      this.session,
      this.agentLoop,
      this.onTrace,
      this.onDebugLog,
    )
    // AL8b: LLM injection detection is routed through the layer policy; it can only be skipped on a
    // non-linguistic proof of safety (fetched content is untrusted by definition, so that means no
    // tool-capable next step). Non-adaptive modes install no gate ⇒ always detect.
    if ((options.layerPolicyMode ?? 'static') === 'adaptive') {
      const mode = options.layerPolicyMode ?? 'static'
      this.agentLoop.injectionDetectionGate = () => {
        const consequentialTools = deriveConsequentialTools(Object.keys(TOOL_EFFECT_CLASS), TOOL_EFFECT_CLASS)
        const plan = resolveEscalationPlan(mode, { riskLevel: 'LOW', taskCount: 1, hasDurablePlan: false, consequentialTools }, undefined)
        return injectionDetectionEnabled(plan, { untrustedContentInContext: true, toolCapableNextStep: consequentialTools.size > 0 })
      }
    }
    this.layerPolicyMode = options.layerPolicyMode ?? 'static'
    this.turnInterpreter = new TurnInterpreter(this.llmClient, model, this.planService, reminderStore, options.ambiguityGuardMode ?? DEFAULT_AMBIGUITY_GUARD_MODE, options.layerPolicyMode ?? 'static')
    this.harnessBridge = new HarnessBridge(
      this.memory, experienceStore, checkpointStore, this.llmClient, model, maxSteps,
      this.planService, this.session, this.onTrace, this.oneLoopMode, options.layerPolicyMode ?? 'static',
    )
    this.goalGraphSuggestMode = options.goalGraphSuggestMode ?? 'disabled'
    this.replyAuditOn = options.replyAudit ?? replyAuditEnabled()
    const goalGraphSuggestMode = this.goalGraphSuggestMode
    this.responseService = new ResponseService(
      this.memoryService, this.session, this.planService, this.onTrace, this.memory,
      goalGraphSuggestMode === 'enabled'
        ? async (thread, onUsage, sessionId) => {
            const bigPicture = await this.nextStepContext(sessionId, { focusThreadId: thread.id })
            return (await proposeNextSteps(thread, this.llmClient, goalGraphSuggestMode, this.model, onUsage, bigPicture)).map(({ goalThreadId: _goalThreadId, ...suggestion }) => suggestion)
          }
        : undefined,
      semanticGroundingEnabled()
        ? (input, onUsage) => checkReplyGrounding(input, this.llmClient, this.model, onUsage)
        : undefined,
    )
    this.session.replyReadyHook = (sessionId, reply) => {
      this.replyLoggedEarly = true
      this.onDebugLog?.({ kind: 'assistant_reply', sessionId, content: `[ok] ${stripActionRecord(reply)}` })
    }
    this.askClarification = new AskClarificationService(this.memory, this.session, this.harnessBridge, this.responseService, this.onTrace)

    // Fire-and-forget, not awaited: a large pre-existing history must not delay this
    // constructor or the first turn/render. Covers every front end (CLI, chat-ui, desktop)
    // and both construction paths (this constructor directly, and static create() below,
    // which calls back into it) since it's rooted here rather than in cli.ts.
    void this.session.backfillMessageIndex()
    // Fire-and-forget, same reasoning as backfillMessageIndex above.
    void this.session.sweepAbandonedPendingActionsOnStartup()
  }

  /**
   * Preferred entry point in a browser: defaults transcript, learning, and
   * checkpoint storage to their IndexedDB/Dexie-backed implementations so all
   * three survive a page reload, instead of the in-process defaults the plain
   * constructor uses. Falls back to the same in-memory defaults as `new
   * PersonalAssistant(...)` outside a browser (e.g. the CLI).
   */
  static async create(options: PersonalAssistantOptions): Promise<PersonalAssistant> {
    if (!isBrowser()) return new PersonalAssistant(options)

    const memory = options.memory ?? new IndexedDBAdapter({ namespace: 'personal-assistant' })
    const experienceStore = options.experienceStore ?? await DexieExperienceStore.create({ namespace: 'personal-assistant' })
    const checkpointStore = options.checkpointStore ?? new IndexedDBAdapter({ namespace: 'personal-assistant-checkpoints' })

    return new PersonalAssistant({ ...options, memory, experienceStore, checkpointStore })
  }

  /**
   * The bigger picture both next-step proposers get (see next-step-context.ts): earlier
   * conversation, the steps taken this turn, and every goal thread the session tracks. Best-effort —
   * any read failure just yields no extra context, never a failed turn. At turn end the focus
   * thread is the one the graph currently marks active; for a thread that just finished it is that
   * thread.
   */
  private async nextStepContext(
    sessionId: string,
    opts: { focusThreadId?: string; currentUserMessage?: string; sources?: AssistantSource[] },
  ): Promise<NextStepContext> {
    try {
      const transcript = await this.session.getTranscript(sessionId)
      const goalGraph = (await loadGoalGraphRecord(this.memory, sessionId, this.session.undoWorkspace())) ?? undefined
      return buildNextStepContext({
        transcript,
        currentExchange: opts.currentUserMessage === undefined ? undefined : { userMessage: opts.currentUserMessage },
        goalGraph,
        focusThreadId: opts.focusThreadId ?? goalGraph?.activeThreadId ?? undefined,
        sources: opts.sources,
      })
    } catch {
      return {}
    }
  }

  /** Logs a message that arrived while a turn was running, at receipt time (its `user_message` is only logged when it is processed). */
  logQueuedMessage(sessionId: string, message: string): void {
    this.onDebugLog?.({ kind: 'user_message_queued', sessionId, content: message })
  }

  /**
   * Thin wrapper around runTurn(): emits turn_start/turn_end/error trace events
   * around the actual logic, so every one of runTurn's return paths gets a
   * matching turn_end without instrumenting each one individually.
   */
  async turn(userMessage: string, options: TurnOptions = {}): Promise<AssistantTurnResult> {
    const sessionId = options.sessionId ?? 'default'
    this.lastSessionId = sessionId
    // Reset per turn — runTurn flips it to 'flat-oneloop'/'batch-oneloop' only on the flag-ON
    // paths that actually defer the tool loop into a harness-driven proposer.
    this.lastProposerKind = 'posthoc'
    // M4: a new turn cancels an in-flight memory review (it only ever runs between turns).
    this.memoryReviewer.abort()
    const writesBefore = this.memoryService.writeCount
    this.onTrace?.({ kind: 'turn_start', sessionId, message: userMessage })
    this.replyLoggedEarly = false
    if (!options.pendingActionId && !options.auditRetry && !(options.approved === true && !options.pendingClarificationId && !options.planApprovalId)) {
      // Two attempts at most: the first for any finding, the second only when the correction itself came back unfinished or as a non-answer.
      this.auditRetryBudget = 2
      this.userMessageActionsStart = this.actionApproval.appliedActions.length
    }
    // A pendingActionId call resumes a turn whose user message was already logged when it first
    // started (it only carries that message along), so logging it again duplicated every
    // approved turn's user_message in the activity log.
    // A message-level approval re-runs the same message with approved: true; that is likewise not a new user message.
    const isMessageGateRetry = options.approved === true && !options.pendingActionId && !options.pendingClarificationId && !options.planApprovalId
    if (!options.pendingActionId && !isMessageGateRetry && !options.auditRetry) this.onDebugLog?.({ kind: 'user_message', sessionId, content: userMessage })
    if (isMessageGateRetry) this.onDebugLog?.({ kind: 'approval_decision', sessionId, content: 'approved message-level gate' })

    // Pre-turn only, never mid-turn — a turn already in flight always finishes (see
    // spend-cap.ts's checkSpendCap doc comment). A pendingActionId call is a continuation of a
    // turn that already passed this check when it first started (the message-level risk gate or
    // a staged write/shell/batch action awaiting the user's yes/no), not a new turn on its own,
    // so it's exempt — otherwise a turn that was allowed to start, then paused for approval,
    // could get silently stuck refusing to ever resolve once the ceiling was crossed by
    // something else in between.
    // The audit retry is the same user message's own correction: a cap crossed by the flagged turn must not replace its delivered reply with an escalation.
    if (!options.pendingActionId && !options.auditRetry) {
      const check = await this.session.checkSpendCapForTurn(sessionId)
      if (!check.allowed) {
        this.onTrace?.({ kind: 'turn_end', sessionId, status: 'escalated' })
        return { status: 'escalated', reply: null, reason: check.reason, proposerKind: 'posthoc' }
      }
    }

    const signal = options.pendingActionId ? undefined : options.signal
    // A previous stopped turn may still be waiting on its model call; let it die (its gate is still armed) before this turn re-arms the gate.
    if (this.stoppedWork) await Promise.race([this.stoppedWork, new Promise<void>((r) => setTimeout(r, STOPPED_TURN_GRACE_MS))])
    this.abortGate.signal = signal
    let turnWork: Promise<AssistantTurnResult> | undefined
    let stopped = false
    try {
      if (signal?.aborted) throw new TurnAbortedError()
      turnWork = this.runTurn(userMessage, options, sessionId)
      const result = await (signal ? raceAbort(turnWork, signal) : turnWork)
      // Reads from earlier turns, as the reply audit must see them; this turn's own reads join the record after the snapshot.
      const earlierSourcesRead = this.sourcesReadBySession.get(sessionId) ?? []
      this.noteSourcesRead(sessionId, result.sources)
      // `excerpt` is raw tool text kept only for the grounding check; some paths (the approval-resume loop) hand sources back unstripped.
      if (result.sources) result.sources = result.sources.map(({ excerpt: _excerpt, ...source }) => source)
      // The system's own action record goes into the stored transcript only, never into the reply that is shown. A marker in the
      // reply is the model imitating it (it claimed writes and test runs that never happened in benchmark scenarios 05 and 13).
      let forgedRecord = false
      if (result.reply && containsActionRecord(result.reply)) {
        forgedRecord = true
        this.onDebugLog?.({ kind: 'note', sessionId, content: 'the reply contained a forged "Recorded by the system" action list; removed' })
        result.reply = stripActionRecord(result.reply)
        result.auditNotice = FORGED_ACTION_RECORD_NOTE
      }
      // Logged before the reply audit and the next-step proposal (each an extra LLM call, the audit possibly followed by a
      // retry turn, up to minutes): a reply that is already on screen must not be missing from the activity log because the
      // process ended while those calls were in flight.
      // cachedInputTokens is included here (not just in the usage/cost UI) specifically so it's
      // visible in the same terminal log stream as every other debug-log line — the only way to
      // confirm, from a real live response, whether a given backend/model is actually reporting
      // prompt-cache hits at all (several OpenAI-compatible providers, OpenRouter included, only
      // populate usage.prompt_tokens_details.cached_tokens for some underlying models).
      const cacheNote = result.usage?.cachedInputTokens !== undefined ? ` [cached: ${result.usage.cachedInputTokens}/${result.usage.inputTokens} input tokens]` : ''
      if (!this.replyLoggedEarly || result.status !== 'ok') this.onDebugLog?.({
        kind: 'assistant_reply',
        sessionId,
        content: `[${result.status}]${result.riskLevel ? ` (${result.riskLevel})` : ''}${cacheNote} ${result.reply ?? (result.questions?.length ? formatAskQuestions(result.questions) : result.reason) ?? '(no reply)'}`,
      })
      // Reply audit: claims of work the system did not record, promises of work not done, unverified outside facts.
      if (this.replyAuditOn && result.status === 'ok' && result.reply && result.reply.trim() !== '') {
        const recorded = this.actionApproval.appliedActions.slice(this.userMessageActionsStart)
        const auditUsage: TokenUsage[] = []
        const audit = await auditReply(
          {
            userMessage,
            reply: result.reply,
            actions: recorded,
            actionDetails: this.actionApproval.appliedActionDetails.slice(this.userMessageActionsStart),
            earlierActions: this.actionApproval.appliedActions.slice(0, this.userMessageActionsStart),
            recentCommandOutputs: this.actionApproval.recentCommandOutputs,
            sourcesRead: (result.sources ?? []).map((src) => `${src.tool}: ${src.path}`),
            earlierSourcesRead,
            lookupUnavailable: this.actionApproval.networkDenied(sessionId),
          },
          this.llmClient,
          this.model,
          (u) => auditUsage.push(u),
          { checkNonAnswer: true },
        )
        // Only the system writes the action record, so a model that wrote one into a turn that recorded no action was presenting work or
        // results nothing produced (benchmark scenario 09 turn 3: five invented commits for "git log -5", no command run, and the audit
        // called it clean). That is a claim of unrecorded work whatever the audit says; it gets the same correction retry. This keys on the
        // system's own marker, not on the reply's wording.
        if (forgedRecord && recorded.length === 0) audit.claimsUnrecordedWork = true
        const auditNotice = replyAuditNotice(audit, recorded)
        if (!auditNotice) this.onDebugLog?.({ kind: 'note', sessionId, content: `reply audit: clean (recorded ${recorded.length} action(s), ${this.actionApproval.recentCommandOutputs.length} command output(s) checked)` })
        // One automatic correction: the reply claimed or promised work with no recorded action, or stated outside
        // facts as verified. The model gets a nudge to do the work with its tools or to say plainly that it did not.
        // A correction that is itself an announcement with nothing after it, or a non-answer, has corrected nothing (benchmark scenario 02 turn 2:
        // "Let me check only those directly:" and then nothing), so it earns the one further attempt; any other finding on a retry is final.
        const retryMayRetry = !options.auditRetry || audit.promisesWorkNotDone || audit.nonAnswer
        const nudge = !retryMayRetry || this.auditRetryBudget <= 0 ? undefined : auditRetryNudge(audit, recorded, userMessage)
        if (nudge) {
          this.auditRetryBudget--
          this.onDebugLog?.({ kind: 'note', sessionId, content: `reply audit: ${auditNotice ?? 'flagged'} — retrying once with a nudge` })
          // The flagged turn is a finished, billed turn: record what it and its audit cost before the retry runs (the early return skips recordSpend below).
          await this.session.recordSpend(sessionId, sumUsage([result.usage, ...auditUsage]))
          // The flagged reply is already delivered. If the correction cannot run (it comes back as an escalation, an approval request or an
          // error, or throws), the flagged reply stands with the audit's notice instead of being replaced by that failure (benchmark scenario 10 turn 2).
          let retried: AssistantTurnResult | undefined
          // The flagged reply was already streamed to the screen; the corrected one follows it, so mark where it starts instead of running the two together.
          options.onToken?.('\n\n— Correcting my last answer —\n')
          try {
            retried = await this.turn(nudge, { ...options, sessionId, auditRetry: true, approved: undefined, pendingActionId: undefined, pendingClarificationId: undefined, planApprovalId: undefined })
          } catch (err) {
            this.onDebugLog?.({ kind: 'note', sessionId, content: `the audit retry failed (${err instanceof Error ? err.message : String(err)}); keeping the flagged reply with the audit notice` })
          }
          // A retry that pauses for the user (a command or write that needs their approval, a question) is a normal correction in progress: it is returned as before.
          if (retried && (retried.status === 'ok' || retried.status === 'needs_approval' || retried.status === 'needs_clarification' || retried.status === 'needs_plan_approval')) return retried
          if (retried) this.onDebugLog?.({ kind: 'note', sessionId, content: `the audit retry did not complete (${retried.status}); keeping the flagged reply with the audit notice` })
          if (auditNotice) {
            result.auditNotice = result.auditNotice ? `${result.auditNotice}\n${auditNotice}` : auditNotice
            this.onDebugLog?.({ kind: 'note', sessionId, content: `reply audit: ${auditNotice}` })
          }
          // Spend was recorded above; the flagged reply is the turn's answer, so close the turn the way the normal path does.
          result.proposerKind = this.lastProposerKind
          this.onTrace?.({ kind: 'turn_end', sessionId, status: result.status })
          return result
        }
        if (auditNotice) {
          result.auditNotice = result.auditNotice ? `${result.auditNotice}\n${auditNotice}` : auditNotice
          this.onDebugLog?.({ kind: 'note', sessionId, content: `reply audit: ${auditNotice}` })
        }
        for (const u of auditUsage) result.usage = addUsage(result.usage, u)
      }
      // Every return path leaves proposerKind unset — stamp the one runTurn resolved (defaults
      // to 'posthoc'). A path that already set it explicitly (the spend-cap early return above)
      // never reaches here.
      result.proposerKind = this.lastProposerKind
      // R7: after a full turn (ok, and not the triviality fast path), propose next steps for the
      // user. Best-effort — proposeTurnNextSteps never throws — and its one LLM call is folded into
      // this turn's usage/spend like every other call the turn made.
      if (result.status === 'ok' && !result.harnessSkipped && result.reply && this.goalGraphSuggestMode === 'enabled') {
        const extra: TokenUsage[] = []
        const bigPicture = await this.nextStepContext(sessionId, { currentUserMessage: userMessage, sources: result.sources })
        const nextSteps = await proposeTurnNextSteps({ userMessage, reply: result.reply }, this.llmClient, this.goalGraphSuggestMode, this.model, (u) => extra.push(u), bigPicture)
        if (nextSteps.length > 0) {
          result.nextSteps = nextSteps
          this.onDebugLog?.({ kind: 'next_steps', sessionId, content: nextSteps.map((s, i) => `${i + 1}. ${s.description} [${s.confidence}]`).join('\n') })
        }
        for (const u of extra) result.usage = addUsage(result.usage, u)
      }
      if (result.status === 'ok') await this.session.recordSpend(sessionId, result.usage)
      if (result.status === 'ok' && !options.pendingActionId) this.maybeStartMemoryReview(sessionId, result, this.memoryService.writeCount !== writesBefore, options)
      this.onTrace?.({ kind: 'turn_end', sessionId, status: result.status })
      return result
    } catch (err) {
      if (err instanceof TurnAbortedError) {
        stopped = true
        if (turnWork) {
          const armed = this.abortGate.signal
          const settled = turnWork.then(() => undefined, () => undefined).then(() => { if (this.abortGate.signal === armed) this.abortGate.signal = undefined; if (this.stoppedWork === settled) this.stoppedWork = undefined })
          this.stoppedWork = settled
        }
        this.onTrace?.({ kind: 'turn_end', sessionId, status: 'cancelled' })
        this.onDebugLog?.({ kind: 'assistant_reply', sessionId, content: '[cancelled] Stopped by user' })
        return { status: 'cancelled', reply: null, reason: 'Stopped by user', proposerKind: this.lastProposerKind }
      }
      const message = err instanceof Error ? err.message : String(err)
      this.onTrace?.({ kind: 'error', message })
      this.onDebugLog?.({ kind: 'assistant_reply', sessionId, content: `[threw] ${message}` })
      throw err
    } finally {
      if (!stopped || !turnWork) this.abortGate.signal = undefined
    }
  }

  /**
   * M4: after a delivered, ordinary interactive reply, counts the turn and (every N turns without a memory write) starts the
   * cross-turn memory review in the background. Not awaited: the reply is already on its way. Skipped for non-interactive and
   * batch-research turns, and when the layer policy switched the layer off. Its spend is recorded through the same
   * `recordSpend` path as the turn's own, so `/cost` and the spend cap include it.
   */
  private maybeStartMemoryReview(sessionId: string, result: AssistantTurnResult, wroteMemory: boolean, options: TurnOptions): void {
    if (!optInLayerEnabled('memory_reviewer', memoryReviewerEnabled(), this.agentLoop.optInPlan)) return
    if (options.nonInteractive || result.trace?.batchBudget !== undefined) return
    if (!this.memoryReviewer.trigger.noteTurn(sessionId, wroteMemory)) return
    this.memoryReviewer.start(sessionId, (u) => { void this.session.recordSpend(sessionId, { inputTokens: u.inputTokens, outputTokens: u.outputTokens, costUsd: u.costUsd, cachedInputTokens: u.cachedInputTokens }) })
  }

  /** Resolves when any in-flight background memory review has finished (a host about to exit, or a test). */
  async awaitMemoryReview(): Promise<void> {
    await this.memoryReviewer.settled()
  }

  /** Persisted alongside transcript/facts/plan — survives a process restart, same as everything else keyed by sessionId, so the ceiling is genuinely cross-session, not just cross-turn within one process lifetime. */
  async getSpendState(sessionId: string): Promise<SpendState> {
    return this.session.getSpendState(sessionId)
  }

  /** The session's conversation transcript, oldest first — same array `turn()` reads/appends to. Used by `/export`. */
  async getTranscript(sessionId: string): Promise<ChatMessage[]> {
    return this.session.getTranscript(sessionId)
  }

  /**
   * What a staged action would be remembered under for "don't ask again" (approval-memory.ts), read from the staged record
   * itself, never from the model's text. Undefined when the id is unknown or that kind of action is never remembered.
   */
  async approvalScopeOfPendingAction(pendingActionId: string): Promise<ApprovalScope | undefined> {
    return this.actionApproval.scopeOfPendingAction(pendingActionId)
  }

  /**
   * Records a message-level risk-gate decline as a resolved, paired exchange, once the caller
   * (cli.ts) knows the final answer was "no". See AssistantSession.recordDeclinedRequest's doc
   * comment for the full reasoning.
   */
  async recordDeclinedRequest(sessionId: string, userMessage: string, reason: string): Promise<void> {
    this.onDebugLog?.({ kind: 'approval_decision', sessionId, content: 'declined message-level gate' })
    return this.session.recordDeclinedRequest(sessionId, userMessage, reason)
  }

  /** Ends the current conversation — see AssistantSession.clearSession's doc comment for exactly what is and isn't cleared. */
  /** Remembers what a turn read (tool and target) for the reply audit of later turns; oldest entries drop first. */
  private noteSourcesRead(sessionId: string, sources: AssistantSource[] | undefined): void {
    if (!sources || sources.length === 0) return
    const known = this.sourcesReadBySession.get(sessionId) ?? []
    for (const src of sources) {
      const entry = `${src.tool}: ${src.path}`
      if (known[known.length - 1] !== entry) known.push(entry)
    }
    this.sourcesReadBySession.set(sessionId, known.slice(-60))
  }

  async clearSession(sessionId: string): Promise<void> {
    this.sourcesReadBySession.delete(sessionId)
    if (episodicDigestEnabled()) {
      try {
        await this.endSession(sessionId)
      } finally {
        await this.memoryService.endDigestConversation(sessionId)
      }
    }
    // M4 session edge: review once more before the transcript is deleted. Awaited (the transcript is about to go), best-effort.
    if (memoryReviewerEnabled() && optInLayerEnabled('memory_reviewer', true, this.agentLoop.optInPlan)) {
      this.memoryReviewer.abort()
      await this.memoryReviewer.runNow(sessionId, (u) => { void this.session.recordSpend(sessionId, u) })
    }
    this.memoryReviewer.trigger.reset(sessionId)
    await this.session.clearSession(sessionId)
    // M5: consolidate what the session that just ended left behind. Never awaited (zero foreground latency) and fail-open.
    if (this.consolidateOnNewSession && memoryConsolidationEnabled()) void this.proposeMemoryConsolidation(sessionId).catch(() => undefined)
  }

  /** M5: propose memory consolidation (applies nothing). `manual` forces the model pass past the cost gate. Usage is recorded against the spend state like any other call. */
  async proposeMemoryConsolidation(sessionId: string, manual = false): Promise<Awaited<ReturnType<MemoryService['runConsolidation']>>> {
    const usages: TokenUsage[] = []
    const result = await this.memoryService.runConsolidation({ manual, onUsage: (u) => usages.push(u) })
    for (const u of usages) await this.session.recordSpend(sessionId, u).catch(() => undefined)
    return result
  }

  /** The consolidator MemoryService.consolidate() runs for `/memory consolidate` (chat-ui's button): runs the proposal pass now and reports; applying anything is still the user's accept. */
  private async runRegisteredConsolidation(sessionId: string): Promise<ConsolidationOutcome> {
    const run = await this.proposeMemoryConsolidation(sessionId, true)
    if (run.status === 'disabled') return { status: 'nothing_to_do', message: 'Memory consolidation is off (set AUDIT_MEMORY_CONSOLIDATION=1).' }
    if (run.status === 'needs_audit_log') return { status: 'nothing_to_do', message: 'Consolidation needs the audit log so every change can be undone (AUDIT_MEMORY_AUDIT_LOG=1).' }
    if (run.status === 'failed') return { status: 'nothing_to_do', message: 'The consolidation call failed; nothing was changed.' }
    const staged = (await this.memoryProposals()).length
    return staged === 0
      ? { status: 'nothing_to_do', message: 'No consolidation proposals.' }
      : { status: 'done', message: `${staged} consolidation proposal${staged === 1 ? '' : 's'} staged; review and accept or dismiss them (nothing has changed yet).` }
  }

  /** M5: staged proposals awaiting the user. */
  async memoryProposals(): Promise<ConsolidationProposal[]> {
    return this.memoryService.getConsolidationProposals()
  }

  /** M5: `/memory consolidate accept <n>` (1-based). */
  async acceptMemoryProposal(selector: string, sessionId: string): Promise<{ ok: boolean; message: string }> {
    const n = parsePendingIndex(selector)
    if (n === undefined) return { ok: false, message: 'Usage: /memory consolidate accept <n>' }
    return this.memoryService.acceptProposal(n, sessionId)
  }

  /** M5: `/memory consolidate dismiss <n>` (1-based). */
  async dismissMemoryProposal(selector: string): Promise<{ ok: boolean; message: string }> {
    const n = parsePendingIndex(selector)
    if (n === undefined) return { ok: false, message: 'Usage: /memory consolidate dismiss <n>' }
    const p = await this.memoryService.dismissProposal(n)
    return p ? { ok: true, message: `Dismissed proposal #${n + 1}; it will not be raised again.` } : { ok: false, message: `No proposal #${n + 1}.` }
  }

  /** How many entries at the head of `listArchivedFacts()` were set aside by staged forgetting (M5) and can be restored; the rest were replaced by a newer statement. */
  async restorableArchiveCount(): Promise<number> {
    return (await this.memoryService.getArchivedFacts()).length
  }

  /** `/memory archive restore <n>` (1-based, over the same numbered listing as `/memory archive`). */
  async restoreArchivedMemory(selector: string, sessionId: string): Promise<{ ok: boolean; message: string }> {
    const n = parsePendingIndex(selector)
    if (n === undefined) return { ok: false, message: 'Usage: /memory archive restore <n>' }
    const fact = await this.memoryService.restoreArchivedFact(n, sessionId)
    return fact ? { ok: true, message: `Restored: ${fact.text}` } : { ok: false, message: `No archived fact #${n + 1}.` }
  }

  /**
   * M3 session edge: with AUDIT_EPISODIC_DIGEST on, writes the conversation's handoff digest (one bounded call, fail-open)
   * for the current conversation (the rolling digest is refreshed, not duplicated, if the same conversation is digested again). `clearSession` (/new) calls it, then ends the conversation's digest identity; the CLI calls it on exit; never from inside a turn.
   * With the flag off this does nothing, so the old behaviour is untouched.
   */
  async endSession(sessionId: string): Promise<void> {
    if (!episodicDigestEnabled()) return
    await this.memoryService.writeSessionDigest(sessionId, await this.session.getTranscript(sessionId))
  }

  /** Stored episodic digests (newest first), for the memory panel and `/memory`; read-only. */
  async listSessionDigests(): Promise<SessionDigest[]> {
    return this.memoryService.digests.listDigests(100)
  }

  /** Which optional memory writers are switched on for this process (their `AUDIT_*` flags): hosts use it to show or hide the matching controls. A writer that is off makes no model call and no write. */
  memoryWriterFlags(): { reviewer: boolean; consolidation: boolean; digest: boolean } {
    return { reviewer: memoryReviewerEnabled(), consolidation: memoryConsolidationEnabled(), digest: episodicDigestEnabled() }
  }

  /** M3 (D4): `/memory forget digest <id>` or all digests when `id` is omitted; returns how many were removed. */
  async forgetDigests(id?: string): Promise<number> {
    return this.memoryService.forgetDigests(id)
  }

  /**
   * P1 of the internal plan — explicit entry point into plan mode's
   * exclusive drafting state. No production caller yet: P3 will later set this automatically from
   * a judgment-based trigger ahead of TurnInterpreter's classification. Until then this is reached
   * only by a caller (a future `/plan` CLI command, or a test) that wants to exercise the drafting
   * loop directly. Once active, every `turn()` call for this session routes to
   * `PlanDraftingService` instead of the normal pipeline until the user says an explicit
   * cancel/abort phrase.
   */
  async enterPlanMode(sessionId: string): Promise<{ active: boolean; draftId: string }> {
    return this.session.enterPlanMode(sessionId)
  }

  /**
   * P7 of the internal plan — the raw current `PlanRecord` for this
   * session, regardless of `mode`, so a caller (chat-ui's persistent banner, the CLI's `/plan
   * show`) can display live drafting/awaiting-approval state independent of any single turn's
   * own result (a `needs_plan_approval` result only carries a snapshot at the moment it's
   * staged; a plain `status: 'ok'` drafting reply doesn't carry `rationale`/`reviewNotes` at
   * all). Returns `null` when no plan record exists for this session yet.
   */
  async getPlanState(sessionId: string): Promise<PlanRecord | null> {
    return this.planService.loadPlanRecord(sessionId)
  }

  /**
   * Phase 7 of plans/hierarchical_goal_tree_and_steering_plan.html (R5, "Visibility") — the shared
   * read surface behind the CLI's `/goals` and chat-ui's GoalsPanel, analogous to `searchTranscript`
   * above. A pure query over whatever Phases 4-5 already populate in this session's
   * `GoalGraphRecord`; never mints or mutates one. Returns the empty state for a session with no
   * goal graph yet, same "nothing to show" convention `getGoalGraphState` itself documents.
   */
  async getGoalGraphState(sessionId: string): Promise<GoalGraphState> {
    return getGoalGraphState(this.memory, sessionId, this.session.undoWorkspace())
  }

  /**
   * Read-only source for the plan graph view: the session's goal graph when it has threads, else its
   * plan record, else `null`. Never throws and never creates a record.
   */
  async getPlanGraph(sessionId: string): Promise<PlanRecord | GoalGraphRecord | null> {
    try {
      const goalGraph = await loadGoalGraphRecord(this.memory, sessionId, this.session.undoWorkspace())
      if (goalGraph && goalGraph.threads.length > 0) return goalGraph
      return await this.planService.loadPlanRecord(sessionId)
    } catch {
      return null
    }
  }

  /**
   * P9 of the internal plan — the lightweight plan-sketch delegate: a
   * cheaper "just go research and draft an approach" path than plan mode's durable task-graph
   * machinery (P0-P8), explicitly invoked (a CLI `/plan sketch <request>` command, a chat-ui
   * "Sketch a plan" action) rather than auto-triggered. Returns advice in the reply text — it
   * never creates a `PlanRecord`, never sets `planMode.active` (`enterPlanMode` above), never
   * stages anything for `PlanApprovalService`, and cannot execute a single task (INV-35). A real,
   * cost-incurring LLM call, so it still goes through the same session spend-cap check/record as
   * an ordinary `turn()` — just none of `turn()`'s classification/tool-loop/plan-mode machinery.
   */
  async sketchPlan(sessionId: string, request: string): Promise<AssistantTurnResult> {
    const check = await this.session.checkSpendCapForTurn(sessionId)
    if (!check.allowed) {
      return { status: 'escalated', reply: null, reason: check.reason, proposerKind: 'posthoc' }
    }
    let usage: TokenUsage | undefined
    const result = await this.planSketch.sketch(request, (u) => {
      usage = u
    })
    result.usage = usage
    result.proposerKind = 'posthoc'
    await this.session.recordSpend(sessionId, usage)
    return result
  }

  /** Scoped recovery for a stuck harness checkpoint — see AssistantSession.clearCheckpoint's doc comment. */
  async clearCheckpoint(sessionId: string): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }> {
    return this.session.clearCheckpoint(sessionId)
  }

  /** Read-only counterpart to clearCheckpoint — see AssistantSession.getCheckpointStatus's doc comment. */
  async getCheckpointStatus(sessionId: string): Promise<{ present: boolean; stepsUsed?: number; currentNode?: string; failedResumeAttempts: number }> {
    return this.session.getCheckpointStatus(sessionId)
  }

  /** Removes the most recent exchange from conversation history — see AssistantSession.undoLastTurn's doc comment. */
  async undoLastTurn(sessionId: string): Promise<{ undone: boolean }> {
    return this.session.undoLastTurn(sessionId)
  }

  /** Real filesystem effects still on record as revertible, newest first — see AssistantSession.listUndoLogEntries's doc comment. */
  async listUndoLogEntries(): Promise<UndoLogEntry[]> {
    return this.session.listUndoLogEntries()
  }

  /** Stages a revert of undo-log entry `id` as its own approval-gated pending action — see AssistantSession.stageUndoAction's doc comment. */
  async stageUndoAction(id: string): Promise<{ status: 'staged'; pendingActionId: string; reason: string } | { status: 'error'; message: string }> {
    return this.session.stageUndoAction(id)
  }

  /** Read-only snapshot of what this session/assistant has learned — see MemoryService.getMemorySummary's doc comment. Used by `/memory`. */
  async getMemorySummary(sessionId: string): Promise<MemorySummary> {
    return this.memoryService.getMemorySummary(sessionId)
  }

  /** Full, unbounded snapshot of everything learned so far — see MemoryService.exportMemory's doc comment. Used by `/memory export`. */
  async exportMemory(sessionId: string): Promise<MemoryExport> {
    return this.memoryService.exportMemory(sessionId)
  }

  /**
   * `/memory confirm <n|category>` — `selector` is either a 1-based index into `/memory`'s
   * flat, display-order "Pending confirmation" listing, or one of FactCategory's names for a
   * bulk confirm. Phase 3 of the internal plan.
   * `conflictNotices` (if any) are advisory only — every confirmed fact is promoted regardless,
   * matching how every other contradiction check in this codebase never gates belief admission.
   */
  async confirmPendingFact(selector: string): Promise<MemoryPendingOutcome> {
    const category = asFactCategory(selector)
    if (category) {
      const outcomes = await this.memoryService.confirmPendingCategory(category)
      if (outcomes.length === 0) return { ok: false, error: `No pending facts in category "${category}".` }
      return { ok: true, facts: outcomes.map((o) => o.fact), conflictNotices: outcomes.map((o) => o.conflictNotice).filter((n): n is string => Boolean(n)) }
    }
    const index = parsePendingIndex(selector)
    if (index === undefined) return { ok: false, error: 'Usage: /memory confirm <n> or /memory confirm <category>' }
    const outcome = await this.memoryService.confirmPendingFact(index)
    if (!outcome) return { ok: false, error: `No pending fact #${index + 1}.` }
    return { ok: true, facts: [outcome.fact], conflictNotices: outcome.conflictNotice ? [outcome.conflictNotice] : [] }
  }

  /** `/memory reject <n|category>` — mirror of confirmPendingFact, see its doc comment for `selector`'s shape. */
  async rejectPendingFact(selector: string): Promise<MemoryPendingOutcome> {
    const category = asFactCategory(selector)
    if (category) {
      const rejected = await this.memoryService.rejectPendingCategory(category)
      if (rejected.length === 0) return { ok: false, error: `No pending facts in category "${category}".` }
      return { ok: true, facts: rejected, conflictNotices: [] }
    }
    const index = parsePendingIndex(selector)
    if (index === undefined) return { ok: false, error: 'Usage: /memory reject <n> or /memory reject <category>' }
    const fact = await this.memoryService.rejectPendingFact(index)
    if (!fact) return { ok: false, error: `No pending fact #${index + 1}.` }
    return { ok: true, facts: [fact], conflictNotices: [] }
  }

  /**
   * `/memory forget <n>` — `n` is a 1-based index into `/memory`'s "Facts I know" listing (durable
   * facts first, then session facts — the same order `getMemorySummary()` returns). Unlike
   * confirm/reject, there's no category form: a durable/session fact carries no `category` field,
   * only pending model-inferred guesses do. Hard-deletes rather than routing through
   * REJECTED_FACTS_KEY — see MemoryService.forgetFact's doc comment. By default the removal is recorded
   * in the audit log with the fact's text (so `/memory undo` can restore it); `erase` also scrubs that text.
   */
  async forgetFact(selector: string, sessionId: string, erase = false): Promise<MemoryPendingOutcome> {
    const index = parsePendingIndex(selector)
    if (index === undefined) return { ok: false, error: 'Usage: /memory forget <n>' }
    const fact = await this.memoryService.forgetFact(index, sessionId, erase)
    if (!fact) return { ok: false, error: `No fact #${index + 1}.` }
    return { ok: true, facts: [fact], conflictNotices: [] }
  }

  /** `/memory history` — the newest audit-log entries (M2). Empty unless `AUDIT_MEMORY_AUDIT_LOG` is on. */
  async memoryHistory(limit = 20): Promise<AuditEntry[]> {
    return this.memoryService.getAuditLog(limit)
  }

  /** `/memory history events [fact]` — transition events with reason and sources (`AUDIT_MEMORY_EVENTS`, default on). */
  async memoryEvents(limit = 50, filter: EventFilter = {}): Promise<MemoryEvent[]> {
    return this.memoryService.getEvents(limit, filter)
  }

  /** `/memory undo <seq>` — restores the pre-image of one audit entry (M2). */
  async undoMemoryChange(selector: string, sessionId: string): Promise<{ ok: boolean; message: string }> {
    const seq = Number(selector)
    if (!Number.isInteger(seq) || seq <= 0) return { ok: false, message: 'Usage: /memory undo <seq>' }
    return this.memoryService.undoAudit(seq, sessionId)
  }

  /** `/memory` governance mode (M6) — takes effect on the next write. */
  getMemoryWriteMode(): MemoryWriteMode {
    return this.memoryWriteMode
  }

  /** Live mode change (CLI `/config set` reloads the assistant; chat-ui calls this directly). Unknown values keep the default rather than widening write authority. */
  setMemoryWriteMode(mode: MemoryWriteMode | string): void {
    this.memoryWriteMode = resolveMemoryWriteMode(mode)
  }

  /** `/memory off` / `/memory on` — stop or resume all memory writes (facts, pending queue, digests, reviewer, consolidation) for this install. Existing data stays readable and removable. */
  async setMemoryEnabled(enabled: boolean): Promise<void> {
    await this.memoryService.setMemoryOff(!enabled)
  }

  async isMemoryEnabled(): Promise<boolean> {
    return !(await this.memoryService.isMemoryOff())
  }

  /** Store size vs budget, pending/audit counts, last consolidation, governance state — `/doctor` and the memory panel. Read-only. */
  async getMemoryStatus(sessionId: string): Promise<MemoryStatus> {
    return this.memoryService.getMemoryStatus(sessionId)
  }

  /** The facts the last turn's prompt actually contained, plus how many were left out — the "Why?" panel / `/why` line. Undefined before the first turn. */
  getLastMemoryInjection(): MemoryInjection | undefined {
    return this.memoryService.getLastInjection()
  }

  /** `/memory archive` — entries set aside by staged forgetting (restorable, first) then entries a keyed update replaced (newest first). */
  async listArchivedFacts(): Promise<UserFact[]> {
    return this.memoryService.listArchive()
  }

  /** `/memory archive forget <n>` — permanently erases one archived entry and its history pre-images. */
  async forgetArchivedFact(selector: string): Promise<MemoryPendingOutcome> {
    const index = parsePendingIndex(selector)
    if (index === undefined) return { ok: false, error: 'Usage: /memory archive forget <n>' }
    const fact = await this.memoryService.forgetArchived(index)
    if (!fact) return { ok: false, error: `No archived fact #${index + 1}.` }
    return { ok: true, facts: [fact], conflictNotices: [] }
  }

  /** `/memory consolidate` — runs the registered consolidator (M5). Until M5 registers one this reports `unavailable`. */
  async consolidateMemory(sessionId: string): Promise<ConsolidationOutcome | { status: 'unavailable' | 'blocked'; message: string }> {
    return this.memoryService.consolidate(sessionId)
  }

  /** M5 hook: lets the consolidation phase plug in without touching the surfaces. */
  registerMemoryConsolidator(fn: Parameters<MemoryService['registerConsolidator']>[0]): void {
    this.memoryService.registerConsolidator(fn)
  }

  /** Ranked search over the per-message index — see AssistantSession.searchTranscript's doc comment. Used by `/search`. */
  async searchTranscript(query: string, topK = 10): Promise<TranscriptSearchHit[]> {
    return this.session.searchTranscript(query, topK)
  }

  /** Changes the model used by every subsequent `turn()` call, mid-session — no reconstruction needed. Used by `/model`. Every collaborator constructed above reads this field through a getter closure, never a captured string, so this takes effect for all of them immediately. */
  setModel(model: string | undefined): void {
    this.model = model
  }

  /** The project label new project-scoped facts are tagged with and existing ones are filtered against this session — see UserFact.project's doc comment. Empty string when none is set (cli.ts's buildAssistant always resolves one from workspaceRoot, but a bare `new PersonalAssistant()` with no `activeProject` option should read as "no project concept" rather than `undefined`). */
  getActiveProject(): string {
    return this.activeProject ?? ''
  }

  /** Mid-session override for `activeProject`, mirroring setModel — takes effect on the very next turn via the same getter-closure MemoryService already reads through. Used by `/project <name>` outside the CLI's own /config-set-and-reload path (e.g. a future non-CLI embedder). */
  setActiveProject(project: string | undefined): void {
    this.activeProject = project
  }

  /**
   * The sequencer: constructs no state of its own beyond what a single turn needs
   * (transcript/facts/system prompt, the turn-scoped usage accumulator), and otherwise just
   * calls each collaborator in the same order the pre-split code ran their logic inline, wiring
   * each one's output into the next. See turn-interpreter.ts/agent-loop.ts/harness-bridge.ts/
   * response-service.ts for where the real control-flow subtlety (the batch-research path, the
   * plan-cancel bypass, the triviality fast path) actually lives now.
   */
  private async runTurn(userMessage: string, options: TurnOptions, sessionId: string): Promise<AssistantTurnResult> {
    const state = this.newTurnState(userMessage, options, sessionId)
    // The order of the turn is data (TURN_DESIGN); each stage is a function below that either lets the next one run or finishes the turn.
    const run = await runTurnStages(TURN_DESIGN, this.turnStageHandlers(), state)
    return run.result
  }

  private newTurnState(userMessage: string, options: TurnOptions, sessionId: string): TurnState {
    // Accumulates usage across every real LLM call this turn makes — a turn can make several
    // (decomposition, plan-building, up to maxSteps tool-loop round trips) — into one turn-level
    // total attached to a successful AssistantTurnResult. Absent (stays undefined) on a turn
    // that never calls onUsage at all — same "absent when unused" convention trace/sources
    // already follow.
    const usage = createUsageAccumulator()
    // Fields a stage sets are read only by stages after it (the order is TURN_DESIGN's), hence `undefined as never` here.
    return {
      userMessage, options, sessionId,
      transcriptKey: `transcript:${sessionId}`,
      goalThreadId: undefined,
      usage,
      accumulateUsage: (u: TokenUsage): void => usage.add(u),
      transcript: undefined as never, facts: undefined as never, knownFactKeys: undefined as never, recallBlock: undefined as never, systemPrompt: undefined as never,
      classification: undefined as never, planForCancelCheck: undefined as never, optInPlan: undefined as never, planQuestionPlan: undefined as never, setAsidePlan: undefined as never,
      askModeEnabled: undefined as never, draftReply: undefined as never, sources: undefined, batchBudgetTrace: undefined, steeringAdapter: undefined,
      reviewReasons: [], reviewNotes: [], recoveryNotes: [], hypothesisNotes: [], revisionNotes: [],
      precomputedHypotheses: undefined, oneLoopProposer: undefined, oneLoopSources: undefined, oneLoopBatchBudget: undefined,
      planStepDescriptions: undefined, shareAnswerAcrossTasks: false,
      initialTasks: undefined as never, activePlan: undefined as never,
    }
  }

  /** The stage functions of TURN_DESIGN, by stage id. The code of each is the part of the former runTurn that sat between the same two early returns. */
  private turnStageHandlers(): TurnStageHandlers<TurnState, TurnOutcome> {
    return {
    goal_scope: async (ctx) => {
      const { options, sessionId } = ctx
      // Phase 5 of plans/hierarchical_goal_tree_and_steering_plan.html — the Scheduler's natural,
      // turn-scoped selection pass (goal-thread-scheduler.ts's selectActiveThread): the per-turn
      // analog of "off a control_state BLOCKED trigger" from the plan's resolved "ACTIVE-pointer
      // write authority" decision, since a GoalThread's TaskGraph is only ever loaded/swapped at
      // turn boundaries, never hot-swapped mid-iteration. Gated purely on options.steeringChannel
      // being present — same "caller decides, PersonalAssistant never reads goalGraphMode itself"
      // convention Phase 4 established (TurnOptions.steeringChannel's own doc comment) — so every
      // caller that predates goalGraphMode, and every flag-off session, sees zero behavior change
      // (INV-43): goalThreadId stays undefined and every plan-mode/drafting call below resolves to
      // its exact original session-global key.
      if (options.steeringChannel) {
        const fsPersistence = this.session.undoWorkspace()
        const goalGraph = (await loadGoalGraphRecord(this.memory, sessionId, fsPersistence)) ?? createEmptyGoalGraphRecord()
        const selection = selectActiveThread(goalGraph)
        if (selection.switched) {
          await saveGoalGraphRecord(this.memory, sessionId, selection.record, fsPersistence)
        }
        ctx.goalThreadId = selection.activeThreadId ?? undefined
      }
      return proceedTurn()
    },
    resume_action: async (ctx) => {
      const { options, sessionId, transcriptKey, userMessage, accumulateUsage, goalThreadId } = ctx
      // A staged action is resumed by ID, not re-derived from a second LLM call — see T4 in
      // the internal plan for why a second call has no guarantee of
      // proposing identical content (and, for a shell command, no guarantee of proposing the same
      // command at all).
      if (options.pendingActionId) {
        // Resuming an approved action continues the paused tool loop (more calls, further approvals,
        // a final answer) — a further pause is turned into a result the same way a first one is,
        // except the user message is already in the transcript (resumed: true).
        const resumed = await this.actionApproval.resolvePendingAction(
          sessionId, transcriptKey, options.pendingActionId, options.approved ?? false, userMessage,
          this.loopResumeOptions(sessionId, transcriptKey, userMessage, { onToken: options.onToken, onToolStep: options.onToolStep }),
        )
        // The approvals the request was waiting on are all applied: its goal thread is finished, not "no tasks yet".
        if (options.approved && resumed.status === 'ok') await this.responseService.completeGoalThread(sessionId, goalThreadId, accumulateUsage)
        return finishTurn(resumed)
      }
      return proceedTurn()
    },
    resume_clarification: async (ctx) => {
      const { options, sessionId, transcriptKey, accumulateUsage } = ctx
      // Q2 — resolving a staged needs_clarification result is a resume, not a fresh turn: the
      // effective askMode carried here only decides whether a *follow-up* (INV-37) escalation
      // re-stages instead of falling back to the terminal `escalated` path — see
      // AskClarificationService.resolvePendingClarification's own EscalationHalt catch.
      if (options.pendingClarificationId) {
        // P8 of the internal plan — a nested ask raised mid-draft stages
        // into PlanDraftingService's own side channel, not AskClarificationService's (there is no
        // harness run mid-draft to resume). Both produce the same opaque `pendingClarificationId`
        // shape, so the caller (chat-ui/CLI) never needs to know which one it's resolving — this is
        // the one place that has to check, by peeking which store actually staged it.
        if (await this.planDrafting.isPendingAsk(options.pendingClarificationId)) {
          return finishTurn(this.planDrafting.resolvePendingAsk(sessionId, transcriptKey, options.pendingClarificationId, options.clarificationAnswer, accumulateUsage))
        }
        const askModeEnabledForResume = resolveEffectiveAskMode({
          globalEnabled: this.askMode === 'enabled',
          sessionAskMode: options.askMode === undefined ? undefined : options.askMode === 'enabled',
        })
        const resolved = await this.askClarification.resolvePendingClarification(
          sessionId, transcriptKey, options.pendingClarificationId, options.clarificationAnswer, askModeEnabledForResume, this.oneLoopMode === 'enabled',
        )
        if (!('fallThrough' in resolved)) return finishTurn(resolved)
        // The validated answer becomes this turn's message and the ordinary pipeline (with its one-loop proposer) carries on,
        // the way an approved plan does below — see resolvePendingClarification's `handOffToOrdinaryTurn`.
        ctx.userMessage = resolved.answerText
      }
      return proceedTurn()
    },
    resume_plan_approval: async (ctx) => {
      const { options, sessionId, goalThreadId } = ctx
      // P2 — resolving a staged needs_plan_approval result. `resolvePendingPlanApproval` mutates
      // plan state (or leaves it untouched, fail-closed) and either returns a terminal result
      // (stale/missing ID, no decision, or a failed edit/activation) or `{ fallThrough: true }`,
      // meaning we keep going below with this SAME userMessage — approve/approve-with-edits lets
      // the ordinary pipeline pick up the newly-`active` plan exactly the way a freshly
      // template-matched plan already does today (TurnInterpreter.resolveTasks -> loadActivePlan),
      // decline lets it fall through with no plan at all. Checked before planMode.active (below) —
      // same position pendingActionId/pendingClarificationId already occupy.
      if (options.planApprovalId) {
        const outcome = await this.planApproval.resolvePendingPlanApproval(sessionId, options.planApprovalId, options.planDecision, options.planEdits, goalThreadId)
        if (!('fallThrough' in outcome)) return finishTurn(outcome)
      }
      return proceedTurn()
    },
    plan_mode: async (ctx) => {
      const { sessionId, transcriptKey, userMessage, accumulateUsage, goalThreadId } = ctx
      // P1 of the internal plan — the exclusive plan-mode session-state
      // switch: while active, every message (short of an explicit cancel phrase, handled inside
      // PlanDraftingService itself) is routed here instead of TurnInterpreter's normal
      // classify/tool-loop pipeline below, and no tool loop of any kind runs for this turn (INV-30).
      // No production caller ever sets this today (see PersonalAssistant.enterPlanMode's doc
      // comment) — inert by construction until P3 wires an automatic trigger.
      const planModeState = await this.session.getPlanModeState(sessionId, goalThreadId)
      if (planModeState?.active) {
        // No `seed` passed here (this is a resumed/manual drafting turn, not a fresh auto-triggered
        // one) — draftTurn's `{ fallThrough: true }` outcome is only ever produced when a `seed` is
        // given, so this is always a real AssistantTurnResult in practice; the `in` check just keeps
        // the return type honest without asserting past PlanDraftOutcome's union.
        const draftOutcome = await this.planDrafting.draftTurn(sessionId, transcriptKey, userMessage, accumulateUsage, undefined, goalThreadId)
        if (!('fallThrough' in draftOutcome)) return finishTurn(draftOutcome)
      }
      return proceedTurn()
    },
    prepare: async (ctx) => {
      const { sessionId, userMessage, accumulateUsage } = ctx
      // Aielia Write: read this message for chat-held state (comments, decisions, corrections) before the prompt is built. Inert without a port.
      const writerBlock = this.writerChat ? await processWriterMessage({ message: userMessage, port: this.writerChat }, this.llmClient, this.model, accumulateUsage) : ''

      const transcript = await this.session.loadAndCompactTranscript(
        sessionId,
        semanticCompactionEnabled() ? (older) => summarizeOlderMessages(older, this.llmClient, this.model, accumulateUsage) : undefined,
        episodicDigestEnabled() ? (older) => this.memoryService.flushBeforeCompaction(sessionId, older, accumulateUsage) : undefined,
      )
      const { facts, factsBlock, knownFactKeys } = await this.memoryService.loadFacts(sessionId)
      const { remindersBlock } = await this.memoryService.loadActiveReminders()
      const recallBlock = await recallPointerBlock(this.agentLoop.digestReader)
      // What memory is doing right now, stated outright: without it the model guessed from earlier turns of the conversation and, after
      // `/memory on`, kept telling the person memory was off (and that nothing would be kept).
      const memoryStateBlock = (await this.memoryService.isMemoryOff())
        ? '\n\n[Memory state, set by the user: memory writes are OFF from now on. What the user says from this message on is not saved and will not be remembered after this conversation, so do not say it was or will be. Facts saved earlier (including earlier in this conversation, while memory was on) stay saved and readable: do not withdraw or contradict what you said about those before.]'
        : '\n\n[Memory state: memory writes are ON. The system saves what the user tells you about themselves, so do not say that nothing is being saved. Anything the user said while memory was off was NOT saved: do not say it was, and do not offer to keep or remember it unless they say it again now.]'
      // The single insertion point for advisor instruction fragments (tool-use slot, only when a tool loop runs); empty slot = byte-identical prompt.
      const systemPrompt = withInstructionFragments(`${SYSTEM_PROMPT}${factsBlock}${recallBlock}${remindersBlock}${memoryStateBlock}${writerBlock}`, this.toolLoopWillRun ? this.instructionFragments : undefined, 'tool_use')
      ctx.transcript = transcript
      ctx.facts = facts
      ctx.knownFactKeys = knownFactKeys
      ctx.recallBlock = recallBlock
      ctx.systemPrompt = systemPrompt
      return proceedTurn()
    },
    classify: async (ctx) => {
      const { options, sessionId, transcriptKey, userMessage, accumulateUsage, transcript, knownFactKeys } = ctx

      const interpretation = await this.turnInterpreter.interpretIntent({
        userMessage,
        sessionId,
        toolLoopWillRun: this.toolLoopWillRun,
        // The audit retry's nudge is system text, not a user message, and the flagged turn it corrects already passed this gate (it finished ok). Gating it would make the host re-send the ORIGINAL message with approved: true, which runs it as a fresh turn and stores the user message a second time (issue Q1). Write/shell tool approvals still apply.
        approved: (options.approved ?? false) || options.auditRetry === true,
        dangerouslySkipPermissions: this.dangerouslySkipPermissions,
        onUsage: accumulateUsage,
        inheritedClassification: options.auditRetry ? this.lastClassifiedBySession.get(sessionId) : undefined,
        recentTranscript: transcript,
        standingConstraints: semanticConstraintCheckEnabled() ? await this.session.getStandingConstraints(sessionId) : undefined,
        knownFactKeys,
      })

      if (interpretation.kind === 'bypass') {
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: interpretation.transcriptAppend.user })
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: interpretation.transcriptAppend.assistant })
        this.onTrace?.({ kind: 'plan_updated', templateName: interpretation.planUpdatedTrace.templateName, completionPct: interpretation.planUpdatedTrace.completionPct })
        classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: true, isBatchResearch: false, isTrivial: false, requiresApproval: false })
        return finishTurn(interpretation.result)
      }

      this.onTrace?.({ kind: 'risk_classified', riskLevel: interpretation.classification.riskLevel, requiresApproval: interpretation.classification.requiresApproval })
      // What an automatic audit retry of this message will run under (see classificationForAuditRetry); a failed classification is never passed on.
      if (!options.auditRetry && interpretation.classification.riskLevel !== 'UNKNOWN') this.lastClassifiedBySession.set(sessionId, interpretation.classification)
      // UNKNOWN is only ever the fail-safe: the classifier call errored, timed out or returned something unusable. Say so in the log, or the approval it forces looks unexplained (benchmark scenarios 06 and 13: minutes of silence, then an UNKNOWN gate).
      if (interpretation.classification.riskLevel === 'UNKNOWN') this.onDebugLog?.({ kind: 'note', sessionId, content: 'risk classification failed or timed out; asking for approval' })

      if (interpretation.kind === 'needs_question') {
        // AL3a — the question is an ordinary assistant reply: record it so the user's answer next turn
        // is read against it. Nothing was staged, so there is no pending action to resolve.
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: interpretation.result.reply ?? '' })
        classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: false, isBatchResearch: false, isTrivial: false, requiresApproval: false })
        return finishTurn(interpretation.result)
      }

      if (interpretation.kind === 'needs_approval') {
        this.onDebugLog?.({ kind: 'approval_request', sessionId, content: `message-level gate (${interpretation.result.riskLevel ?? 'HIGH'}): ${interpretation.result.reason ?? ''}` })
        classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: false, isBatchResearch: false, isTrivial: false, requiresApproval: true })
        return finishTurn(interpretation.result)
      }

      const { classification, planForCancelCheck } = interpretation
      ctx.classification = classification
      ctx.planForCancelCheck = planForCancelCheck
      return proceedTurn()
    },
    standing_rules: async (ctx) => {
      const { sessionId, classification, planForCancelCheck } = ctx
      let systemPrompt = ctx.systemPrompt
      // Opt-in layers obey the layer policy (adaptive mode only; otherwise undefined and each layer's own flag decides).
      const optInPlan = resolveOptInPlan(this.layerPolicyMode, classification)
      this.agentLoop.optInPlan = optInPlan
      // A constraint the user states governs the rest of the session, not just this turn: remember it (even on a trivial
      // turn that never reaches the harness) so later turns are checked against it. `/new` clears it with the session.
      // A message can also lift one ("tabs are fine now") — those go first, so a rule restated in the same message survives.
      if (semanticConstraintCheckEnabled() && classification.liftedConstraints && classification.liftedConstraints.length > 0) {
        await this.session.liftStandingConstraints(sessionId, classification.liftedConstraints)
      }
      if (semanticConstraintCheckEnabled() && classification.statedConstraints && classification.statedConstraints.length > 0) {
        await this.session.recordStandingConstraints(
          sessionId,
          // Only the rules meant to outlast this answer; a classifier that omitted the field keeps them all (the old behaviour).
          classification.lastingConstraints
            ? classification.statedConstraints.filter((_, i) => classification.lastingConstraints!.includes(i + 1))
            : classification.statedConstraints,
        )
      }

      // Tell the model the rules in force, this message's included: a quick turn is never checked against them afterwards, and the reply that
      // confirmed "keep every reply to two sentences" was itself three (it was written before the rule was recorded).
      if (semanticConstraintCheckEnabled()) {
        const inForce = await this.session.getStandingConstraints(sessionId)
        if (inForce.length > 0) systemPrompt += `\n\n[Standing instructions from the user for this conversation — follow them in this reply too, including a reply that just acknowledges them:\n${inForce.map((c) => `- ${c}`).join('\n')}]`
      }

      // A message that only asks about the active plan is answered from the plan's recorded state; the
      // plan is not handed to the harness, so asking where it stands can never re-run (or strand) its tasks.
      const planQuestionPlan = shouldRoutePlanQuestion({ mode: planQuestionRoutingMode(), plan: planForCancelCheck, isPlanQuestion: classification.isPlanQuestion }) ? planForCancelCheck : null
      if (planQuestionPlan) systemPrompt += renderPlanStateBlock(planQuestionPlan)
      // A stuck plan is resumed only by a message that says to carry it on. Anything else is answered on its own terms, the
      // plan is kept out of the harness (so the failed step is not silently retried), and the reply asks whether to retry it.
      const setAsidePlan = !planQuestionPlan && shouldSetAsideStuckPlan({ enabled: stuckPlanResumeEnabled(), plan: planForCancelCheck, isPlanQuestion: classification.isPlanQuestion, continuesPlan: classification.continuesPlan }) ? planForCancelCheck : null
      if (setAsidePlan) systemPrompt += renderStuckPlanNudge(setAsidePlan)
      ctx.systemPrompt = systemPrompt
      ctx.optInPlan = optInPlan
      ctx.planQuestionPlan = planQuestionPlan
      ctx.setAsidePlan = setAsidePlan
      return proceedTurn()
    },
    plan_gate: async (ctx) => {
      const { sessionId, transcriptKey, userMessage, accumulateUsage, goalThreadId, classification, planForCancelCheck } = ctx

      // P3 of the internal plan — the generalized, judgment-based auto-entry
      // into plan mode's exclusive drafting loop (P1/P2), replacing the old direct-to-active
      // template-match path (TurnInterpreter.resolveTasks used to build and immediately activate a
      // PlanRecord the instant a template matched, with no approval step at all). A template match
      // still seeds the draft with that template's own skeleton (today's behavior, reused — see
      // PlanDraftingService.draftTurn/seedFromTemplate), and a request with no template match but a
      // genuine multi-step shape (classification.needsMultiStepPlan — includes a code-implementation
      // request per Section 5b-6) seeds a from-scratch draft, grounded via a bounded
      // read_file/list_directory walk. Checked here (before the tool loop / draftReply generation
      // below ever runs) rather than inside resolveTasks, so drafting stays genuinely exclusive
      // (INV-30) instead of running a wasted ordinary turn alongside it. Nothing runs until the user
      // explicitly approves the finished draft (P2) — auto-entry is safe specifically because that
      // approval gate is mandatory and never risk-tiered. `planForCancelCheck` null is required
      // defensively even though `classification.matchedPlanTemplate`/`needsMultiStepPlan` are already
      // gated to false whenever a plan is active (turn-intent-classifier.ts) — belt and suspenders
      // against ever entering drafting on top of an already-running plan.
      // P11 — 'legacy' (the default) keeps this auto-trigger off: a plan-shaped classification
      // just falls through to resolveTasks below, which already treats matchedPlanTemplate/
      // needsMultiStepPlan as a pure observability trace once plan mode is bypassed (see its own
      // doc comment) rather than building/activating a PlanRecord — this is the one production
      // call site that ever calls enterPlanMode, so gating it here makes the entire P1-P8/P10
      // apparatus downstream stay dormant for real traffic without needing a flag check anywhere
      // else (manual/test-only enterPlanMode calls are deliberately left ungated — see
      // plan-mode-flag.ts's doc comment).
      if (this.planMode === 'gated' && !planForCancelCheck && (classification.matchedPlanTemplate !== null || classification.needsMultiStepPlan)) {
        await this.session.enterPlanMode(sessionId, goalThreadId)
        this.onTrace?.({ kind: 'plan_classified', isCandidate: true, matchedTemplate: classification.matchedPlanTemplate })
        const draftOutcome = await this.planDrafting.draftTurn(
          sessionId,
          transcriptKey,
          userMessage,
          accumulateUsage,
          {
            templateName: classification.matchedPlanTemplate,
            grounded: classification.matchedPlanTemplate === null,
          },
          goalThreadId,
        )
        // Validation (P3): a fresh draft that fails outright (malformed/insufficient LLM output)
        // falls back to not entering plan mode at all — draftTurn already exited plan mode and left
        // the transcript untouched, so ordinary turn handling below picks up this same userMessage
        // cleanly, exactly like a failed old-style buildPlanFromTemplate call used to fall through
        // to ad hoc decomposition.
        if (!('fallThrough' in draftOutcome)) return finishTurn(draftOutcome)
      }
      return proceedTurn()
    },
    draft: async (ctx) => {
      const { options, sessionId, transcriptKey, userMessage, accumulateUsage, transcript, recallBlock, systemPrompt, classification, planForCancelCheck, optInPlan } = ctx

      // Q2 — the effective askMode for this turn (Q1's three-tier INV-29 resolution: global config
      // AND session override AND per-call-site, most-restrictive-wins). Threaded into
      // harnessBridge.run() (so the harness's own supervisor ASK_USER path batches consistently,
      // and so its checkpoint survives a structured-question escalation) and into the
      // EscalationHalt catch below (so it — not the harness — decides whether to promote to
      // needs_clarification).
      const askModeEnabled = resolveEffectiveAskMode({
        globalEnabled: this.askMode === 'enabled',
        sessionAskMode: options.askMode === undefined ? undefined : options.askMode === 'enabled',
      })

      let draftReply: string
      let sources: AssistantSource[] | undefined
      // Set only when the batch-research path (AgentLoop.runBatchToolLoop) drove this turn —
      // carried into every trace built below so AssistantTrace.batchBudget stays populated even
      // though the batch loop itself finishes long before the harness run that ultimately builds
      // `trace`.
      let batchBudgetTrace: BatchBudgetTrace | undefined
      // Phase 4 — see TurnOptions.steeringChannel's doc comment. Built fresh each turn (cheap: no
      // LLM/IO cost until channel.poll() actually classifies a drained message) rather than reused
      // across turns, since goal-graph state itself is loaded fresh from `memory` on each poll().
      // Not for the audit retry: it is the correction of a reply that is already delivered, and a message the user queued while the
      // flagged turn ran must stay queued for the caller's post-turn drain. Reconciled here it was classified as a new goal and
      // deferred, and only started after the retry's own audit and next-step calls (benchmark scenario 05 turn 6: minutes later).
      const steeringAdapter = options.steeringChannel && !options.auditRetry
        ? createSteeringReconcileChannel({
            steeringChannel: options.steeringChannel,
            sessionId,
            memory: this.memory,
            llmClient: this.llmClient,
            model: this.model,
            onUsage: accumulateUsage,
            fsPersistence: this.session.undoWorkspace(),
          })
        : undefined

      // The semantic change reviewer is advisory (see HarnessRunOptions.onReviewConflict): a conflict
      // it finds becomes (a) a note the one-loop proposer reads on its next call, which drains
      // `reviewNotes`, and (b) — only if no proposer ever read it (a tool-less turn's draft already
      // exists) — a `reviewNotice` shown to the user after the reply.
      const reviewNotes = ctx.reviewNotes
      // A failure-mode-biased recovery switch is proposer-facing only, never shown to the user
      // directly (unlike reviewNotice) — see recovery-note.ts's doc comment.
      const recoveryNotes = ctx.recoveryNotes
      // Competing explanations for an underdetermined request (AUDIT_SEMANTIC_HYPOTHESES) — proposer-facing too.
      const hypothesisNotes = ctx.hypothesisNotes
      // A reviewer finding that sent the last answer back for one revision (AUDIT_REVIEWER_REVISION).
      const revisionNotes = ctx.revisionNotes
      // Set on a tool-less turn, where the reply is drafted BEFORE the harness runs: the explanations are asked for up front so the
      // draft can see them, and the harness is handed the same answer instead of asking again. undefined = not asked.
      // A steering note handed to the model is a user message in its own right: log it once and queue it for the transcript.
      const takeSteeringNotes = (): string[] => {
        const taken = steeringAdapter?.takeNotes() ?? []
        for (const note of taken) {
          this.onDebugLog?.({ kind: 'user_message', sessionId, content: note })
          this.session.recordAbsorbedSteering(sessionId, note)
        }
        return taken
      }
      const takeProposerNotes = (): string[] => [...takeSteeringNotes(), ...reviewNotes.splice(0), ...recoveryNotes.splice(0), ...hypothesisNotes.splice(0), ...revisionNotes.splice(0)]
      // R3 of the internal plan: set only on the flag-ON, non-batch,
      // non-trivial path below — passed to harnessBridge.run() as the toolExecutors 'default' entry
      // instead of precomputing draftReply via AgentLoop.runToolLoop up front, so the harness's own
      // driveMainLoop drives the actual tool calls one iteration at a time.
      let oneLoopProposer: ((toolCtx: ToolExecutorContext) => Promise<unknown>) | undefined
      // Step id → description for a turn an approved plan drives; filled in once the plan's tasks are known
      // (resolveTasks, below) and read lazily by the proposer, which only runs during the harness run.
      // True while several ordinary subtasks stand for one answer (set with the tasks, below).
      const shareAnswer = decomposedAnswerOnceEnabled() ? () => ctx.shareAnswerAcrossTasks : undefined
      const stepInstruction = planStepPromptEnabled()
        ? (taskId: string): string | undefined => {
            const description = ctx.planStepDescriptions?.get(taskId)
            return description ? withInstructionFragments(withProcedureHint(buildStepInstruction(description), this.procedureLibrary, 'decomposition', 'multi_step_plan'), this.instructionFragments, 'plan_step') : undefined
          }
        : undefined
      // The mutable array AgentLoop.createOneLoopProposer's proposer pushes to as it dispatches
      // tool calls during the harness run — read back into `sources` once that run finishes (see
      // below), mirroring `loopResult.sources` on the flag-OFF path.
      let oneLoopSources: AssistantSource[] | undefined
      // R4: set only on the flag-ON batch path — the batch counterpart to oneLoopSources, since a
      // batch turn also needs to read its BatchBudgetTrace back once the harness run building it
      // (via AgentLoop.createBatchOneLoopProposer) has finished, mirroring `loopResult.batchBudget`
      // on the flag-OFF path.
      let oneLoopBatchBudget: (() => BatchBudgetTrace | undefined) | undefined
      // M3: with no other tool configured, the read-only recall_memory tool still needs the tool loop to be callable; recallBlock is non-empty only with AUDIT_RECALL_TOOL on and a digest existing.
      if (this.toolLoopWillRun || recallBlock !== '') {
        // Gated entry point for the batch-research path: only when webTools is configured, the
        // message is an explicit ≥3-item list (batch-list-detector.ts's narrow, syntactic-only
        // shape), and this turn isn't already inside a plan-driven run (planForCancelCheck is the
        // same "is there an active plan" check TurnInterpreter.resolveTasks re-derives as
        // `activePlan`). Every other case falls straight into today's flat AgentLoop.runToolLoop,
        // byte-for-byte unchanged.
        const batch = this.webTools && !planForCancelCheck ? detectHomogeneousBatchList(userMessage) : null
        // R3 routed the flat (non-batch) tool loop under the harness's own driveMainLoop when the
        // flag is enabled; R4 (the internal plan) does the same for batch
        // research, via AgentLoop.createBatchOneLoopProposer — so `!batch` no longer excludes a
        // turn from useOneLoop. A trivial turn still returns below without ever calling
        // harnessBridge.run() (see classification.isTrivial below) — there is no harness run to
        // defer the tool loop into, so it keeps resolving synchronously here too, same as flag-OFF.
        const useOneLoop = this.oneLoopMode === 'enabled' && !classification.isTrivial

        if (useOneLoop && batch) {
          this.lastProposerKind = 'batch-oneloop'
          const built = this.agentLoop.createBatchOneLoopProposer(
            batch.items, sessionId, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage,
          )
          oneLoopProposer = built.proposer
          oneLoopSources = built.sources
          oneLoopBatchBudget = built.getBatchBudget
          draftReply = ''
        } else if (useOneLoop) {
          this.lastProposerKind = 'flat-oneloop'
          const built = this.agentLoop.createOneLoopProposer(
            sessionId, transcript, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, classification.riskLevel,
            takeProposerNotes, stepInstruction, shareAnswer,
          )
          oneLoopProposer = built.proposer
          oneLoopSources = built.sources
          draftReply = ''
        } else {
          // Phase 4c: one live ControlState per turn, shared across every tool call this turn
          // makes — including across batch items (see AgentLoop.createControlPlaneState /
          // tool-control-plane.ts) — so a failure pattern discovered partway through the turn can
          // actually gate a later call via checkToolPolicy. The flag-ON harness-driven proposers
          // above build their own via createControlPlaneState() too (and additionally pin the
          // harness's own live per-iteration ControlState on as the gate floor — see
          // createHarnessProposer's doc comment); this branch just constructs it here instead.
          const controlPlaneState = this.agentLoop.createControlPlaneState()
          const loopResult = batch
            ? await this.agentLoop.runBatchToolLoop(batch.items, sessionId, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, controlPlaneState)
            : await this.agentLoop.runToolLoop(sessionId, transcript, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, classification.riskLevel, controlPlaneState)

          if (loopResult.kind === 'needs_approval' || loopResult.kind === 'escalated') {
            return finishTurn(this.buildToolLoopPauseResult(sessionId, transcriptKey, userMessage, loopResult, classification, undefined, undefined, { onToken: options.onToken, onToolStep: options.onToolStep }))
          }
          draftReply = loopResult.content
          sources = loopResult.sources.length > 0 ? loopResult.sources : undefined
          batchBudgetTrace = loopResult.batchBudget
        }
      } else {
        // The only real network call this turn makes — everything the harness does around it
        // (risk, gating, verification, recovery, review) is local bookkeeping. Read via callChat
        // (not callChatSync) so a caller-supplied onToken sees each chunk as it arrives;
        // accumulating here gives the exact same final string callChatSync would have returned
        // when no listener is attached.
        draftReply = ''
        let draftSystemPrompt = systemPrompt
        if (optInLayerEnabled('semantic_hypotheses', semanticHypothesesEnabled(), optInPlan) && classification.isUnderdetermined === true && !classification.isTrivial) {
          ctx.precomputedHypotheses = await proposeCompetingExplanations({ request: userMessage, observations: [], beliefs: [] }, this.llmClient, this.model, accumulateUsage)
          if (ctx.precomputedHypotheses) {
            draftSystemPrompt = `${systemPrompt}\n\n${hypothesisContextMessage(renderHypothesisNote(ctx.precomputedHypotheses).slice(HYPOTHESIS_NOTE_PREFIX.length))}`
          }
        }
        for await (const token of this.llmClient.callChat(
          [{ role: 'system', content: draftSystemPrompt }, ...transcript, { role: 'user', content: userMessage }],
          { model: this.model, onUsage: accumulateUsage },
        )) {
          draftReply += token
          options.onToken?.(token)
        }
      }
      ctx.askModeEnabled = askModeEnabled
      ctx.draftReply = draftReply
      ctx.sources = sources
      ctx.batchBudgetTrace = batchBudgetTrace
      ctx.steeringAdapter = steeringAdapter
      ctx.oneLoopProposer = oneLoopProposer
      ctx.oneLoopSources = oneLoopSources
      ctx.oneLoopBatchBudget = oneLoopBatchBudget
      return proceedTurn()
    },
    trivial: async (ctx) => {
      const { sessionId, transcriptKey, userMessage, accumulateUsage, classification, draftReply, sources, batchBudgetTrace } = ctx

      // Self-contained factual questions ("what timezone is Tokyo in") skip the harness run
      // entirely — no verification/reviewer pass/checkpoint for this turn. Deliberately
      // conservative: see turn-intent-classifier.ts's isTrivial contract for what disqualifies a
      // turn from this path.
      this.onTrace?.({ kind: 'proposer_selected', proposerKind: this.lastProposerKind })
      this.onTrace?.({ kind: 'triviality_classified', isTrivial: classification.isTrivial })
      // Phase D3: recomputed via turn-policy.ts rather than read directly off
      // classification.requiresApproval — see turn-interpreter.ts's identical call for why.
      const turnPolicyDecision = evaluateTurnPolicy({ riskHint: classification.riskLevel, isBulkReminderRequest: classification.isBulkReminderRequest })
      classifyAndTraceExecutionMode(this.onTrace, {
        isPlanCancelBypass: false,
        isBatchResearch: batchBudgetTrace !== undefined,
        isTrivial: classification.isTrivial,
        requiresApproval: turnPolicyDecision.decision === 'REQUIRE_APPROVAL',
      })
      if (classification.isTrivial) {
        return finishTurn(this.responseService.buildTrivialResult({ sessionId, transcriptKey, userMessage, draftReply, classification, sources, batchBudgetTrace, usageTotal: ctx.usage.total(), onUsage: accumulateUsage }))
      }
      return proceedTurn()
    },
    tasks: async (ctx) => {
      const { options, sessionId, userMessage, accumulateUsage, classification, planForCancelCheck, planQuestionPlan, setAsidePlan } = ctx
      let oneLoopProposer = ctx.oneLoopProposer

      // Cross-turn goal identity (goal-thread-identity.ts): which goal thread does this full turn
      // belong to? A continuation of an earlier goal brings that thread back into focus; anything
      // else starts its own. Same gate as the Scheduler pass above (the caller passed
      // `steeringChannel`, i.e. goalGraphMode is on), and never for a resumed turn — a staged-action
      // approval, clarification answer or plan decision continues the thread the previous turn already
      // resolved. (`approved` alone is not a resume marker: front ends pass `approved: false` on every
      // ordinary turn, and a message-level approval re-runs a message that never got a thread.)
      // Trivial one-liners returned just above, so they never create a thread or make this call.
      // The automatic audit nudge is not something the user asked: it continues the flagged turn's thread (it used to mint a goal thread
      // named "[automatic reply check] ...").
      const isContinuation = options.pendingActionId !== undefined || options.pendingClarificationId !== undefined || options.planApprovalId !== undefined || options.auditRetry === true
      if (options.steeringChannel && this.memory && !isContinuation) {
        ctx.goalThreadId = (await resolveTurnGoalThread({
          userMessage,
          sessionId,
          memory: this.memory,
          llmClient: this.llmClient,
          model: this.model,
          onUsage: accumulateUsage,
          fsPersistence: this.session.undoWorkspace(),
        })) ?? ctx.goalThreadId
      }

      // A compound-looking request decomposes into multiple tasks, and/or an active/matched
      // durable plan drives this turn's task graph instead — see TurnInterpreter.resolveTasks.
      const { initialTasks, activePlan, planClassifiedTrace } =
        await this.turnInterpreter.resolveTasks({ userMessage, sessionId, classification, planForCancelCheck, onUsage: accumulateUsage, planQuestion: planQuestionPlan !== null || setAsidePlan !== null })
      if (planClassifiedTrace) {
        this.onTrace?.({ kind: 'plan_classified', isCandidate: planClassifiedTrace.isCandidate, matchedTemplate: planClassifiedTrace.matchedTemplate })
      }
      // An approved plan drives this turn: each of its steps is its own piece of work for the model.
      if (activePlan && !planQuestionPlan && !setAsidePlan) ctx.planStepDescriptions = new Map(initialTasks.map((t) => [t.id, t.description]))
      // A request split into subtasks without a plan is still ONE answer to the user.
      ctx.shareAnswerAcrossTasks = !activePlan && initialTasks.length > 1

      // Eval harness only — see benchmark-injected-failure.ts. Wraps the one-loop proposer to
      // force a stall so the Trajectory Supervisor's stall edge is exercised in one turn.
      if (options.__benchmarkInjectedFailure && oneLoopProposer) {
        oneLoopProposer = wrapProposerWithInjectedFailure(oneLoopProposer, options.__benchmarkInjectedFailure)
      }
      ctx.initialTasks = initialTasks
      ctx.activePlan = activePlan
      ctx.oneLoopProposer = oneLoopProposer
      return proceedTurn()
    },
    harness: async (ctx) => {
      const { options, sessionId, transcriptKey, userMessage, accumulateUsage, goalThreadId, facts, classification, initialTasks, activePlan, planQuestionPlan, setAsidePlan, draftReply, askModeEnabled, optInPlan, oneLoopSources, oneLoopBatchBudget, steeringAdapter, reviewReasons, reviewNotes, recoveryNotes, hypothesisNotes, revisionNotes } = ctx
      const oneLoopProposer = ctx.oneLoopProposer
      let sources = ctx.sources
      let batchBudgetTrace = ctx.batchBudgetTrace
      try {
        const outcome = await this.harnessBridge.run({
          sessionId,
          userMessage,
          facts,
          // Phase 4 of the internal plan: the same
          // merged lexical+LLM list recordFacts() (called later, in responseService's build*Result)
          // derives its writes from — computed independently here (both calls are pure given the
          // same sessionId/userMessage/statedFacts) so the harness's World Model sees a same-turn
          // LLM-caught fact immediately instead of only after this turn's post-hoc recordFacts call.
          currentTurnFacts: buildTurnFacts(sessionId, userMessage, classification.statesDurableFacts),
          draftReply,
          classification,
          initialTasks,
          // Null for a plan question: the harness must not execute, pace or check the plan's tasks.
          activePlan: planQuestionPlan || setAsidePlan ? null : activePlan,
          sources,
          onProgress: options.onProgress,
          onUsage: accumulateUsage,
          oneLoopProposer,
          askModeEnabled,
          // Trajectory Supervisor GATHER_EVIDENCE host (S5). Bound to this turn's read-only
          // tools + risk hint; inert unless resolveSupervisorEnabled() also wires a supervisorDecider
          // (harness-bridge.ts), and then only reached on a real stall edge.
          runInvestigation: resolveSupervisorEnabled()
            ? (req) => this.agentLoop.runSupervisorInvestigation(req, { riskHint: classification.riskLevel })
            : undefined,
          updateChannel: steeringAdapter?.channel,
          precomputedHypotheses: ctx.precomputedHypotheses,
          optInPlan,
          onReviewerRevision: (e) => { revisionNotes.push(e.note) },
          onConstraintRevision: (e) => { revisionNotes.push(`${REVISION_NOTE_PREFIX}${e.note}`) },
          tokensUsed: () => {
            const usageTotal = ctx.usage.total()
            return (usageTotal?.inputTokens ?? 0) + (usageTotal?.outputTokens ?? 0)
          },
          onSemanticHypothesis: (e) => {
            if (e.kind === 'generated') hypothesisNotes.push(renderHypothesisNote(e.hypotheses))
          },
          onReviewConflict: (e) => {
            reviewReasons.push(e.reason)
            reviewNotes.push(`${REVIEW_NOTE_PREFIX}${e.reason}`)
          },
          onFailureModeSwitch: (e) => {
            recoveryNotes.push(`${RECOVERY_NOTE_PREFIX}${recoveryNoteText(e.failure_class, e.strategy)}`)
          },
          onLearnedStrategySwitch: (e) => {
            recoveryNotes.push(`${RECOVERY_NOTE_PREFIX}${learnedRecoveryNoteText(e.failure_class, e.strategy)}`)
          },
        })

        // Only a note no proposer drained needs to reach the user directly — see reviewNotes above.
        const withReviewNotice = <T extends AssistantTurnResult>(built: T): T =>
          reviewNotes.length > 0 ? { ...built, reviewNotice: reviewNoticeText(reviewReasons) } : built

        // R3: oneLoopSources is only set on the flag-ON path above, and only gets pushed to once
        // the harness run just awaited has actually dispatched tool calls through the proposer — so
        // this can only be read back afterward, unlike the flag-OFF path's `sources`, which is
        // already known by the time harnessBridge.run() is called.
        if (oneLoopSources) sources = oneLoopSources.length > 0 ? oneLoopSources : undefined
        // R4: the batch counterpart to the sources read-back above — only set once the harness run
        // driven by AgentLoop.createBatchOneLoopProposer has reached its 'synthesize' phase.
        if (oneLoopBatchBudget) batchBudgetTrace = oneLoopBatchBudget()

        if (outcome.status === 'paused') {
          return finishTurn(withReviewNotice(await this.responseService.buildPausedResult({
            sessionId,
            transcriptKey,
            userMessage,
            draftReply,
            classification,
            activePlan,
            checkpoint: outcome.checkpoint,
            lastVerification: outcome.lastVerification,
            layerActivity: outcome.layerActivity,
            sources,
            batchBudgetTrace,
            usageTotal: ctx.usage.total(),
            onUsage: accumulateUsage,
            goalThreadId,
            taskNotes: outcome.taskNotes,
          })))
        }

        return finishTurn(withReviewNotice(await this.responseService.buildSuccessResult({
          sessionId,
          transcriptKey,
          userMessage,
          draftReply,
          classification,
          activePlan,
          result: outcome.result,
          lastVerification: outcome.lastVerification,
          layerActivity: outcome.layerActivity,
          sources,
          batchBudgetTrace,
          usageTotal: ctx.usage.total(),
          onUsage: accumulateUsage,
          goalThreadId,
          taskNotes: outcome.taskNotes,
        })))
      } catch (err) {
        if (err instanceof EscalationHalt) {
          // Q2 — a populated `blocker.questions` (Q0) with the effective askMode enabled promotes
          // to needs_clarification instead of the terminal escalated/reply:null path; flag-off or
          // no `questions` at all falls straight through to buildEscalatedResult, byte-identical to
          // pre-Q2 output.
          if (askModeEnabled && err.blocker.questions && err.blocker.questions.length > 0) {
            return finishTurn(this.askClarification.stageAndRespond({
              sessionId,
              transcriptKey,
              userMessage,
              questions: err.blocker.questions,
              classification,
              activePlan,
              facts,
              draftReply,
            }))
          }
          return finishTurn(this.responseService.buildEscalatedResult({ sessionId, transcriptKey, userMessage, err, classification }))
        }
        // R3 of the internal plan: the harness-driven proposer's
        // counterpart to the flag-OFF loopResult.kind === 'needs_approval'/'escalated' branches
        // above — execute.ts rethrows a HarnessPauseSignal (which OneLoopPause implements)
        // unexamined, so it propagates out of harnessBridge.run() as a thrown error rather than a
        // `{ status: 'paused' }` outcome; caught here instead.
        if (err instanceof OneLoopPause) {
          // The turn stops here for a staged write/command: put the request's tasks on its goal thread now, or Goals says "no tasks yet".
          await this.responseService.syncGoalThread(sessionId, goalThreadId, initialTasks, accumulateUsage)
          // P10: activePlan/err.currentTaskId give buildToolLoopPauseResult what it needs for the
          // INV-36 trust check — this is the only call site with a real answer for "which task was
          // RUNNING", since it's reached only once the harness has actually started driving the
          // plan's task graph (see that method's own doc comment on why the flag-OFF call site
          // below can't supply either).
          return finishTurn(this.buildToolLoopPauseResult(sessionId, transcriptKey, userMessage, err.result, classification, activePlan, err.currentTaskId, { onToken: options.onToken, onToolStep: options.onToolStep }))
        }
        throw err
      } finally {
        // R4: whatever steeringAdapter's channel never got around to classifying this turn (the
        // harness run ended — DONE, paused, or escalated — before the queue drained, or this turn's
        // harness run threw before ever reaching checkCallerUpdates) goes back onto the caller's own
        // channel, never dropped. See TurnOptions.steeringChannel's doc comment.
        if (steeringAdapter && options.steeringChannel) {
          for (const event of steeringAdapter.drainUnconsumed()) {
            options.steeringChannel.enqueue(event.message)
          }
        }
      }

    },
    }
  }


  /** What ActionApprovalService needs to continue a paused tool loop after an approval: the live callbacks, and how a further pause becomes a turn result. */
  private loopResumeOptions(
    sessionId: string,
    transcriptKey: string,
    userMessage: string,
    live: { onToken?: (token: string) => void; onToolStep?: (step: AssistantToolStep) => void },
    activePlan?: PlanRecord | null,
    currentTaskId?: string,
  ): ResumeOptions {
    return {
      onToken: live.onToken,
      onToolStep: live.onToolStep,
      handleLoopPause: (result) =>
        this.buildToolLoopPauseResult(sessionId, transcriptKey, userMessage, result, { riskLevel: 'HIGH' }, activePlan, currentTaskId, { ...live, resumed: true }),
    }
  }

  /**
   * Shared by the flag-OFF flat/batch tool loop's own needs_approval/escalated ToolLoopResult and
   * the flag-ON harness-driven proposer's equivalent OneLoopPause (R3 of
   * the internal plan, see runTurn's two call sites) — "the model wants
   * to write/run/send something" or "the tool loop gave up" means the same thing to the caller
   * regardless of which loop discovered it.
   */
  private async buildToolLoopPauseResult(
    sessionId: string,
    transcriptKey: string,
    userMessage: string,
    loopResult: Extract<ToolLoopResult, { kind: 'needs_approval' | 'escalated' }>,
    classification: Pick<TurnIntentClassification, 'riskLevel'>,
    // P10: only ever supplied by the flag-ON OneLoopPause catch below, which is the only call
    // site with a real "which plan task was RUNNING" answer — the flag-OFF flat/batch loop calls
    // this before any plan task has been selected at all (see runTurn's own call site), so trust
    // mode structurally never applies there (currentTaskId stays undefined, INV-36's match always
    // fails). activePlan defaults to undefined/null rather than being required so that call site
    // doesn't need to thread through a value it doesn't have.
    activePlan?: PlanRecord | null,
    currentTaskId?: string,
    live: { onToken?: (token: string) => void; onToolStep?: (step: AssistantToolStep) => void; resumed?: boolean } = {},
  ): Promise<AssistantTurnResult> {
    // A pause reached again while resuming an earlier one (the approved action's result went back
    // into the loop, which then asked for another approval) belongs to a turn whose user message
    // the first pause already recorded.
    if (!live.resumed) await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
    if (loopResult.kind === 'needs_approval') {
      this.onDebugLog?.({ kind: 'approval_request', sessionId, content: `${loopResult.pendingActionKind} ${loopResult.pendingActionId}: ${loopResult.reason}` })
      classifyAndTraceExecutionMode(this.onTrace, { isPlanCancelBypass: false, isBatchResearch: false, isTrivial: false, requiresApproval: true })
      // dangerouslySkipPermissions auto-applies the staged action the same way a second turn()
      // call with `approved: true` would — resolvePendingAction is exactly that path, just
      // invoked immediately instead of waiting for the caller to resume it.
      if (this.dangerouslySkipPermissions) {
        return this.actionApproval.resolvePendingAction(sessionId, transcriptKey, loopResult.pendingActionId, true, userMessage, this.loopResumeOptions(sessionId, transcriptKey, userMessage, live, activePlan, currentTaskId))
      }
      // INV-36 (plan mode's P10): the one narrow, per-plan opt-in exception to the same rule —
      // auto-apply only a write/shell/email action proposed while executing the specific task
      // that is this trust-approved plan's currently RUNNING one (not any task, not any plan).
      // 'batch' pendingActionKind is excluded — it's a search-cost pacing confirmation, not an
      // ActionApprovalService-style consequential action, and was never in scope for trust mode.
      if (
        loopResult.pendingActionKind !== 'batch' &&
        activePlan?.trustApprovedSteps === true &&
        currentTaskId !== undefined &&
        activePlan.tasks.some((t) => t.id === currentTaskId)
      ) {
        this.onTrace?.({ kind: 'plan_trust_auto_applied', pendingActionKind: loopResult.pendingActionKind, taskId: currentTaskId })
        return this.actionApproval.resolvePendingAction(sessionId, transcriptKey, loopResult.pendingActionId, true, userMessage, this.loopResumeOptions(sessionId, transcriptKey, userMessage, live, activePlan, currentTaskId))
      }
      return {
        status: 'needs_approval',
        reply: null,
        reason: loopResult.reason,
        // A write_file/run_shell_command call is consequential regardless of what the classifier
        // made of the message text — this is a tool-call-level gate, not the message-level one.
        riskLevel: 'HIGH',
        pendingActionId: loopResult.pendingActionId,
        pendingActionKind: loopResult.pendingActionKind,
      }
    }
    this.onTrace?.({ kind: 'escalation', reason: loopResult.reason })
    return { status: 'escalated', reply: null, reason: loopResult.reason, riskLevel: classification.riskLevel }
  }
}
