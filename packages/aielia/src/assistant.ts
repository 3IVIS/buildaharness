import { keepSnapshot, takeSnapshotBefore } from '@buildaharness/runtime'
import { auditReply, replyAuditEnabled } from './reply-audit.js'
import { plannedReminderCount, BEYOND_PLAN_NOTICE, type ReminderAllowance } from './planned-actions.js'
import type { MemoryImport, ImportedMessage } from './import-files.js'
import { withSideCallPolicy } from '@buildaharness/runtime'
import { containsActionRecord, stripActionRecord, FORGED_ACTION_RECORD_NOTE } from './action-record.js'
import { deriveConsequentialTools, STALLED_RUN_REASON } from '@buildaharness/harness'
import { TOOL_EFFECT_CLASS } from './tool-effect-class.js'
import { resolveEscalationPlan, injectionDetectionEnabled, resolveOptInPlan, optInLayerEnabled } from './layer-policy-wiring.js'
import {
  InMemoryExperienceStore,
  resolveAskMode as resolveEffectiveAskMode,
  type ExperienceStore,
  type CheckpointStore,
  type ToolExecutorContext,
  type AskResponse,
} from '@buildaharness/harness'
import { joinContextSources, type TurnContextSource,
  InMemoryAdapter,
  IndexedDBAdapter,
  DexieExperienceStore,
  InMemoryReminderStore, createConversationList, type Conversation, type ConversationList, conversationTitle,
  type MemoryAdapter,
  type ILLMClient,
  type ChatMessage,
  type ReminderStore,
  type TokenUsage,
  createUsageAccumulator,
  replyLogLine,
  createTurnGuard,
  startTurn,
  turnSignal,
  createEntryStages,
  runPrepareStage,
  runStandingRulesStage,
  createLoopPause,
  createSourcesReadRecord,
  clearSessionSequence,
  sessionKnowsFile,
  consolidationOutcome,
  type ConsolidationWording,
  createRetryBudget,
  selectGoalScope,
  applyStandingConstraints,
  type GoalPort,
  routeInterpretation,
  runTrivialStage,
  runDraftStage,
  runTasksStage,
  runHarnessStageWithPorts,
  takeSteeringNotes,
  returnUnconsumedSteering,
  createTurnDelivery,
  readNextStepContext,
  TurnNotes,
  runTurnStages,
  proceedTurn,
  finishTurn,
  type TurnDesign,
  type TurnStageHandlers,
  type UsageAccumulator,
  confirmPendingFact,
  rejectPendingFact,
  forgetListedFact,
  forgetArchivedFact,
  acceptMemoryProposal,
  dismissMemoryProposal,
  restoreArchivedMemory,
  undoMemoryChange,
  sketchWithSpend,
  readPlanGraph,
  type PendingFactPorts,
  type MemoryChangePorts,
  TRANSCRIPT_PREFIX,
  createActionClaims,
  processClaim,
  webLocksClaim,
  type ActionClaims,
  type ClaimLock,
  type ClaimRefusal,
} from '@buildaharness/runtime'
import { quotableRequest, withoutAttachedText } from './attachments.js'
import type { ExternalToolsContext } from './external-tools.js'
import { exchangeVersionsKey, exchangeVersionPosition, switchExchangeVersion, versionsAfterReplacing } from './exchange-versions.js'
import { gateLlmClient } from '@buildaharness/runtime'
import { evaluateTurnPolicy } from './turn-policy.js'
import { workspaceRelative, type FileToolsContext } from './file-tools.js'
import type { ApprovalScope } from './approval-memory.js'
import type { UndoLogEntry } from './action-snapshot.js'
import type { WebToolsContext } from './web-tools.js'
import type { ShellToolsContext } from './shell-tools.js'
import type { ActionToolsContext } from './action-tools.js'
import type { SpendCapConfig, SpendState } from './spend-cap.js'
import { SYSTEM_PROMPT } from './system-prompt.js'
import { writerContextSource, type WriterChatPort } from './writer/writer-chat-turn.js'
import type { AskedMessage } from './forget-exchanges.js'
import type { TraceEvent } from './trace-events.js'
import type { AssistantToolStep } from './tool-step.js'

import type { LayerPolicyMode } from '@buildaharness/harness'
import { MemoryService, DEFAULT_MEMORY_BUDGET_CHARS, buildTurnFacts, type MemorySummary, type MemoryExport, type AuditEntry, type MemoryStatus, type MemoryInjection, type ConsolidationOutcome } from './memory-service.js'
import { PackageMemoryService } from './package-memory.js'
import type { RecordStore } from '@buildaharness/memory'
import type { EventFilter, MemoryEvent } from './memory-events.js'
import { resolveMemoryWriteMode, type MemoryWriteMode } from './memory-governance.js'
import { memoryConsolidationEnabled, type ConsolidationProposal } from './memory-consolidation.js'
import type { UserFact } from './fact-extraction.js'
import { REVIEW_NOTE_PREFIX, reviewNoticeText } from './review-checker.js'
import { renderHypothesisNote, hypothesisContextMessage, proposeCompetingExplanations, semanticHypothesesEnabled, HYPOTHESIS_NOTE_PREFIX } from './semantic-hypotheses.js'
import type { SemanticHypothesisProposal, Task } from '@buildaharness/harness'
import { RECOVERY_NOTE_PREFIX, recoveryNoteText, learnedRecoveryNoteText } from './recovery-note.js'
import { REVISION_NOTE_PREFIX } from './reviewer-revision.js'
import { AssistantSession, type TranscriptSearchHit, goalSnapshotsKey } from './assistant-session.js'
import { episodicDigestEnabled, type SessionDigest } from './episodic-digest.js'
import { recallPointerBlock, storeDigestReader } from './recall-tool.js'
import { semanticCompactionEnabled, summarizeOlderMessages } from './semantic-compaction.js'
import { MemoryReviewer, memoryReviewerEnabled } from './memory-reviewer.js'
import { AgentLoop, OneLoopPause, toolLoopPendingKey, type BatchBudgetTrace, type BatchPendingState } from './agent-loop.js'
import type { TurnIntentClassification, FactCategory } from './turn-intent-classifier.js'
import { PendingApprovals, APPROVAL_REFUSALS, type PendingApprovalView } from './pending-approval.js'
import { ActionApprovalService, type ResumeOptions } from './action-approval-service.js'
import { PlanService } from './plan-service.js'
import { PlanDraftingService } from './plan-drafting-service.js'
import { planQuestionRoutingMode, renderPlanStateBlock, renderStuckPlanNudge, shouldRoutePlanQuestion, shouldSetAsideStuckPlan, stuckPlanResumeEnabled } from './plan-question.js'
import { buildStepInstruction, planStepPromptEnabled } from './plan-step-prompt.js'
import { withInstructionFragments, type InstructionFragments } from '@buildaharness/runtime'
import { decomposedAnswerOnceEnabled } from './decomposed-answer.js'
import { batchResearchEnabled, readBatchRequest } from './batch-request.js'
import { withProcedureHint, type ProcedureEntry } from '@buildaharness/runtime'
import { PlanApprovalService, type PlanDecision, type PlanApprovalEdits, type PendingPlanView } from './plan-approval-service.js'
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
import { loadGoalGraphRecord, peekGoalGraphRecord, saveGoalGraphRecord, createEmptyGoalGraphRecord } from './goal-graph-store.js'
import { proposeNextSteps, proposeTurnNextSteps } from './next-step-proposer.js'
import { checkReplyGrounding, semanticGroundingEnabled } from './grounding-check.js'
import type { NextStepContext } from './next-step-context.js'
import type { GoalGraphSuggestMode } from './goal-graph-suggest-flag.js'
import { selectActiveThread } from './goal-thread-scheduler.js'
import { resolveTurnGoalThread } from './goal-thread-identity.js'
import { getGoalGraphState, type GoalGraphState } from './goal-graph-service.js'
import type { MessageInbox as LiveSteeringChannel } from '@buildaharness/runtime'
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

/**
 * The order of one turn (the shared `turn_sequencer` part runs it). A stage ends the turn by finishing it with a result; the statuses it may
 * stop at to wait for a person are listed as `pauses`.
 */
/** The result of an answer that was not carried out: it says so, and there is nothing to retry. */
const refusal = (why: ClaimRefusal): AssistantTurnResult => ({ status: 'ok', reply: APPROVAL_REFUSALS[why], approvalRefused: why, proposerKind: 'posthoc' })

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
  /** What the harness hands back during the run (review, recovery, competing explanations, revision), for the proposer and the person. */
  readonly notes: TurnNotes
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

export interface TurnOptions {
  sessionId?: string
  /** Internal: this turn is the one-time correction the reply audit asked for; it is not a user message and is never retried again. */
  auditRetry?: boolean
  /** M4: a scripted / piped / batch caller. The post-turn memory reviewer is skipped for it (it only runs for an interactive session). */
  nonInteractive?: boolean
  /** The person chose "Just answer": nothing is changed on this turn (no reminder, no write, no command, no email). */
  answerOnly?: boolean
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
  /** Set to keep facts with @buildaharness/memory in this store instead of the key-value lists. */
  memoryStore?: RecordStore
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
   * The lock under which a staged action is claimed, shared by everyone who shares `memory`, so it is carried out at most once.
   * `create()` in a browser uses the Web Locks (none: nothing can be approved); otherwise the default holds within this process,
   * and a host whose processes share a folder passes a file lock.
   */
  actionLock?: ClaimLock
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
   * `'refuse'` for a surface with no way to answer an approval: a search or fetch that would need a yes (web-gate.ts) is refused
   * instead of asked about.
   */
  webApproval?: 'ask' | 'refuse'
  /** Whether `appContext` currently puts the contents of files in front of the model (an app's project files). */
  appContextHoldsFiles?: () => boolean | Promise<boolean>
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
  /** Tools of outside (MCP) servers the person added — see external-tools.ts. Absent by default: nothing outside is offered. */
  externalTools?: ExternalToolsContext
  /** When set, the only tools (by name) the model is offered and may run, whatever contexts are configured. Unset: no restriction. */
  toolAllowList?: readonly string[]
  /** Stores reminders detected from "remind me"/"set a reminder"-shaped requests — defaults to an in-process store. See ReminderStore's `dueAt` doc: v1 stores raw text only, no time parsing, so `listDue()` won't return these yet. */
  reminderStore?: ReminderStore
  /** Offer the reminder tools even when no other tool is configured (without the tool loop the model cannot set a reminder). */
  offerReminderTools?: boolean
  /** For a surface that shows due reminders: `create_reminder` then takes the time, read by the model from what was said. */
  reminderClock?: () => Date
  /** The key spending is counted under, whatever the conversation: an app with many conversations sets it, so a new one does not reset the ceiling. */
  spendScope?: string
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
   * Any app's own context for a turn: given the message, the text to append to the system prompt (see `captureContextSource` and
   * `renderOutline` in the runtime). Unset means none of it runs. `writerChat` is Write's shorthand for one; with both, Write's text comes first.
   */
  appContext?: TurnContextSource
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
  /**
   * Reads an explicit list of lookup targets out of a message, so a request over several named items runs as batch research. Absent (the
   * default, and every surface's setting): no message starts batch research. No word list ships with this package any more
   * (removed 2026-12-09); an app that wants batch research supplies its own reading here.
   */
  batchListReader?: (message: string) => { items: string[] } | null
}

const CONSOLIDATION_WORDING: ConsolidationWording = {
  disabled: 'Memory consolidation is off (set AUDIT_MEMORY_CONSOLIDATION=1).',
  needsAuditLog: 'Consolidation needs the audit log so every change can be undone (AUDIT_MEMORY_AUDIT_LOG=1).',
  failed: 'The consolidation call failed; nothing was changed.',
  none: 'No consolidation proposals.',
  staged: (n) => `${n} consolidation proposal${n === 1 ? '' : 's'} staged; review and accept or dismiss them (nothing has changed yet).`,
}

const ANSWER_ONLY_NOTE = '\n\nThe person chose "Just answer": you cannot set reminders, change files, run commands or send anything now. Do not say you did. If they ask for a change, say that the mode box by the message has to be set back to Auto.'

/** A question waiting for the person, as `getPendingQuestion` gives it back. */
export interface PendingQuestion {
  pendingClarificationId: string
  questions: NonNullable<AssistantTurnResult['questions']>
  userMessage: string
}

const pendingQuestionKey = (sessionId: string): string => `pending-question:${sessionId}`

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
const reminderAllowanceKey = (sessionId: string): string => `reminder-allowance:${sessionId}`

export class PersonalAssistant {
  private readonly llmClient: ILLMClient
  /** Spend check, stop, correction retry and usage sums around a turn (the shared turn guard). A stopped turn's gate stays armed until its in-flight model call settles, so it cannot write the transcript late. */
  private readonly turnGuard = createTurnGuard()
  private model?: string
  private activeProject?: string
  private memoryBudgetChars?: number
  private memoryWriteMode: MemoryWriteMode
  private consolidateOnNewSession = false
  private readonly memory: MemoryAdapter
  private readonly reminderStore: ReminderStore
  private readonly webTools?: WebToolsContext
  private readonly onTrace?: (event: TraceEvent) => void
  private readonly onDebugLog?: (entry: DebugLogEntry) => void
  private readonly dangerouslySkipPermissions: boolean
  private readonly turnContext: TurnContextSource
  private readonly appContextHoldsFiles?: PersonalAssistantOptions['appContextHoldsFiles']
  /** Whenever any of fileTools/webTools/shellTools is configured, `turn()` routes through AgentLoop instead of a single plain chat call — computed once here since it never changes for the lifetime of an instance. */
  private readonly toolLoopWillRun: boolean
  private readonly conversations: ConversationList
  private readonly instructionFragments: InstructionFragments | undefined
  private readonly procedureLibrary: ProcedureEntry[] | undefined
  /** R3 of the internal plan — mirrors the same flag HarnessBridge was given at construction, kept here too so runTurn can decide whether to defer the tool loop into a harness-driven proposer instead of precomputing draftReply. See PersonalAssistantOptions.oneLoopMode's doc comment. */
  private readonly oneLoopMode: OneLoopMode
  private readonly batchListReader: ((message: string) => { items: string[] } | null) | undefined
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
  private readonly pendingApprovals: PendingApprovals
  /** One execution per staged action, across every assistant that shares this store and lock. */
  private readonly actionClaims: ActionClaims
  private readonly actionLock: ClaimLock
  /** Set when the reply was already logged by the reply-ready hook this turn (see AssistantSession.replyReadyHook). */
  private replyLoggedEarly = false
  /** Automatic correction retries still allowed for the current user message; resumed (approval) turns share it so a retry cannot chain. */
  private readonly auditRetryBudget = createRetryBudget(2, 1)
  /** The session of the turn in progress, for log lines written by code that has no session of its own (the side-call retry note). */
  private lastSessionId = 'default'
  /** The last real (not fail-safe) risk classification of a user message, per session, for the audit retry that may correct its reply. */
  private readonly lastClassifiedBySession = new Map<string, TurnIntentClassification>()
  /** Files, directories and pages each session's turns have read (tool and target, oldest first, capped): the reply audit needs reads from EARLIER turns too, or a correct answer about a file read last turn looks like an unverified outside fact (V1). In memory only; cleared with the session. */
  private readonly sourcesRead = createSourcesReadRecord()
  /** Index into the action list where the current user message's actions start; an approval resume is a separate turn() call but the same user message. */
  private userMessageActionsStart = 0
  private readonly replyAuditOn: boolean
  private readonly planService: PlanService
  private readonly planApproval: PlanApprovalService
  private readonly planDrafting: PlanDraftingService
  /** The goal tree of a session as the shared GoalPort; the workspace mirror is looked up per call (it is wired after construction). */
  private readonly goalPort: GoalPort<GoalGraphRecord> = {
    load: (sessionId) => loadGoalGraphRecord(this.memory, sessionId, this.session.undoWorkspace()),
    empty: createEmptyGoalGraphRecord,
    save: (sessionId, record) => saveGoalGraphRecord(this.memory, sessionId, record, this.session.undoWorkspace()),
  }
  private readonly planSketch: PlanSketchService
  /** What a tool loop that stopped becomes (the shared loop-pause part over this app's approval service and result shapes). */
  private readonly loopPause: ReturnType<typeof createLoopPause<AssistantTurnResult, PlanRecord, string, AssistantToolStep, ResumeOptions, Pick<TurnIntentClassification, 'riskLevel'>>>
  /** What happens to a finished result (the shared turn delivery part over this app's audit, log, spend and post-turn hook). */
  private readonly deliverResult: ReturnType<typeof createTurnDelivery<AssistantTurnResult, TurnOptions>>
  private readonly turnInterpreter: TurnInterpreter
  private readonly harnessBridge: HarnessBridge
  private readonly responseService: ResponseService
  private readonly askClarification: AskClarificationService
  /** The stores behind `/memory confirm|reject|forget` (the shared session-commands part reads the selectors and words the outcomes). */
  private readonly pendingFacts: PendingFactPorts<UserFact, FactCategory> = {
    categories: FACT_CATEGORIES,
    confirmCategory: (category) => this.memoryService.confirmPendingCategory(category),
    confirmIndex: (index) => this.memoryService.confirmPendingFact(index),
    rejectCategory: (category) => this.memoryService.rejectPendingCategory(category),
    rejectIndex: (index) => this.memoryService.rejectPendingFact(index),
    forget: (index, sessionId, erase) => {
      // A review in flight read the conversation before the removal: it must not stage it back. The erase below reads this session too.
      this.memoryReviewer.abort()
      this.lastSessionId = sessionId
      return this.memoryService.forgetFact(index, sessionId, erase)
    },
    forgetArchived: (index) => {
      this.memoryReviewer.abort()
      return this.memoryService.forgetArchived(index)
    },
  }
  private readonly memoryChanges: MemoryChangePorts = {
    acceptProposal: (index, sessionId) => this.memoryService.acceptProposal(index, sessionId),
    dismissProposal: (index) => this.memoryService.dismissProposal(index),
    restoreArchived: (index, sessionId) => this.memoryService.restoreArchivedFact(index, sessionId),
    undoAudit: (seq, sessionId) => this.memoryService.undoAudit(seq, sessionId),
  }

  constructor(options: PersonalAssistantOptions) {
    // Inside the abort gate: a stopped turn must not wait out a hedged attempt. The note is what makes a slow endpoint visible in the activity log.
    this.llmClient = gateLlmClient(
      withSideCallPolicy(options.llmClient, { onHedge: ({ afterMs }) => this.onDebugLog?.({ kind: 'note', sessionId: this.lastSessionId, content: `a model side call had not answered after ${Math.round(afterMs / 1000)}s; asked a second time beside it` }) }),
      this.turnGuard.gate,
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
    this.reminderStore = reminderStore
    this.onTrace = options.onTrace
    this.instructionFragments = options.instructionFragments
    this.procedureLibrary = options.procedureLibrary
    this.onDebugLog = options.onDebugLog
    this.dangerouslySkipPermissions = options.dangerouslySkipPermissions ?? false
    this.turnContext = joinContextSources([options.writerChat && writerContextSource(options.writerChat), options.appContext])
    const spendCap = options.spendCap
    this.toolLoopWillRun = Boolean(fileTools || this.webTools || shellTools || actionTools || options.externalTools || options.offerReminderTools)
    this.oneLoopMode = options.oneLoopMode ?? DEFAULT_ONE_LOOP_MODE
    this.batchListReader = options.batchListReader
    this.askMode = options.askMode ?? DEFAULT_ASK_MODE
    this.planMode = options.planMode ?? DEFAULT_PLAN_MODE

    // Threaded as a getter closure — never a captured string — into every collaborator that
    // reads the current model, so `setModel()` (the `/model` command) keeps working for all of
    // them mid-session instead of freezing whichever model was set at construction time.
    const model = (): string | undefined => this.model
    // Same getter-closure convention as `model` above — MemoryService reads this fresh on every
    // recordFacts()/loadFacts() call, so setActiveProject() takes effect on the very next turn.
    const currentProject = (): string => this.activeProject ?? ''

    const memoryArgs = [this.memory, reminderStore, experienceStore, this.llmClient, model, currentProject, () => this.memoryBudgetChars ?? DEFAULT_MEMORY_BUDGET_CHARS, () => this.memoryWriteMode] as const
    this.memoryService = options.memoryStore
      ? new PackageMemoryService(
          {
            store: options.memoryStore,
            llm: this.llmClient,
            model,
            currentProject,
            budgetChars: () => this.memoryBudgetChars ?? DEFAULT_MEMORY_BUDGET_CHARS,
            policyWriteMode: () => this.memoryWriteMode,
            transcript: (sessionId) => this.session.getTranscript(sessionId),
            maySpend: async (sessionId) => (await this.session.checkSpendCapForTurn(sessionId)).allowed,
            spend: async (sessionId, usage) => { await this.session.recordSpend(sessionId, usage) },
            onError: (error) => console.warn('[memory]', error instanceof Error ? error.message : error),
          },
          this.memory,
          ...memoryArgs,
        )
      : new MemoryService(...memoryArgs)
    // M5: registered here (not per host) so every host and every /config-set rebuild gets it; the consolidator itself is gated by AUDIT_MEMORY_CONSOLIDATION + /memory off.
    this.memoryService.registerConsolidator(async ({ sessionId }) => this.runRegisteredConsolidation(sessionId))
    this.memoryReviewer = new MemoryReviewer(this.memoryService, this.llmClient, () => this.model, async (sid) => withoutAttachedText(await this.memoryService.visibleToMemory(await this.session.getTranscript(sid))))
    this.memoryService.storedConversations = async () => {
      const ids = new Set([this.lastSessionId, ...(await this.conversations.list()).map((c) => c.id)])
      return Promise.all([...ids].map((id) => this.session.getTranscript(id)))
    }
    this.conversations = createConversationList(this.memory)
    this.session = new AssistantSession(this.memory, checkpointStore, spendCap, model, fileTools, shellTools, actionTools, options.spendScope)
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
    this.agentLoop.reminderClock = options.reminderClock
    this.agentLoop.externalTools = options.externalTools
    // M3: recall_memory reads episodic digests through the memory service's DigestStore (offered only under AUDIT_RECALL_TOOL).
    this.agentLoop.toolAllowList = options.toolAllowList
    this.agentLoop.digestReader = storeDigestReader(this.memoryService.digests)
    // A write over an existing file is refused unless this session read it or wrote it itself (see AgentLoop.unreadExistingFile).
    this.agentLoop.sessionKnowsFile = (sessionId, relative) => sessionKnowsFile({
      sourcesRead: this.sourcesRead.get(sessionId),
      appliedActions: this.actionApproval.appliedActions,
      relative,
      relativeOf: (path) => workspaceRelative(fileTools?.workspaceRoot ?? '', path),
    })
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
    const actionLock = options.actionLock ?? processClaim(this.memory)
    this.actionLock = actionLock
    this.actionClaims = createActionClaims({ lock: actionLock, store: this.memory })
    this.pendingApprovals = new PendingApprovals({
      claims: this.actionClaims,
      lock: actionLock,
      keep: async (sessionId, userMessage, note) => {
        const transcriptKey = `transcript:${sessionId}`
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
        await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'assistant', content: note })
      },
      memory: this.memory,
      transcript: (sessionId) => this.session.getTranscript(sessionId),
      record: (id) => this.actionApproval.stagedRecord(id),
      discard: (id) => this.actionApproval.discardStaged(id),
      discardLoop: (id) => this.memory.delete(toolLoopPendingKey(id)),
      reason: (record) => this.actionApproval.stagedReason(record),
    })
    this.agentLoop.skipWebApproval = this.dangerouslySkipPermissions
    this.appContextHoldsFiles = options.appContextHoldsFiles
    this.agentLoop.canAskAboutWeb = options.webApproval !== 'refuse'
    this.agentLoop.onToolAction = (clause) => this.actionApproval.recordAction(clause)
    this.loopPause = createLoopPause({
      resolveAction: (sessionId, transcriptKey, id, approved, userMessage, resume) => this.answerOnce(id, approved, () => this.actionApproval.resolvePendingAction(sessionId, transcriptKey, id, approved, userMessage, resume)),
      resumeOptions: (live, handleLoopPause) => ({ onToken: live.onToken, onToolStep: live.onToolStep, handleLoopPause: (result) => handleLoopPause(result) }),
      appendUserMessage: (sessionId, transcriptKey, userMessage) => this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage }),
      trace: (event) => this.onTrace?.(event),
      approvalRequested: (sessionId, content) => this.onDebugLog?.({ kind: 'approval_request', sessionId, content }),
      skipPermissions: this.dangerouslySkipPermissions,
      needsApproval: (stop) => ({
        status: 'needs_approval',
        reply: null,
        reason: stop.reason,
        // A write_file/run_shell_command call is consequential regardless of what the classifier made of the message text — this is a
        // tool-call-level gate, not the message-level one.
        riskLevel: 'HIGH',
        pendingActionId: stop.pendingActionId,
        pendingActionKind: stop.pendingActionKind,
      }),
      escalated: (stop, classification) => ({ status: 'escalated', reply: null, reason: stop.reason, riskLevel: classification.riskLevel }),
      resumedClassification: { riskLevel: 'HIGH' },
    })
    this.deliverResult = createTurnDelivery<AssistantTurnResult, TurnOptions>({
      sourcesRead: { get: (id) => this.sourcesRead.get(id), note: (id, sources) => this.sourcesRead.note(id, sources as AssistantSource[] | undefined) },
      // The system's own action record goes into the stored transcript only, never into the reply that is shown. A marker in the
      // reply is the model imitating it (it claimed writes and test runs that never happened in benchmark scenarios 05 and 13).
      forgedRecord: { contains: containsActionRecord, strip: stripActionRecord, notice: FORGED_ACTION_RECORD_NOTE },
      replyLoggedEarly: () => this.replyLoggedEarly,
      log: (sessionId, kind, content) => this.onDebugLog?.({ kind, sessionId, content }),
      // cachedInputTokens is included here (not just in the usage/cost UI) specifically so it's visible in the same terminal log stream as
      // every other debug-log line — the only way to confirm, from a real live response, whether a given backend/model is actually reporting
      // prompt-cache hits at all (several OpenAI-compatible providers, OpenRouter included, only populate usage.prompt_tokens_details.cached_tokens
      // for some underlying models).
      replyLine: (r) => replyLogLine({ status: r.status, riskLevel: r.riskLevel, usage: r.usage, text: r.reply ?? (r.questions?.length ? formatAskQuestions(r.questions) : r.reason) ?? '(no reply)' }),
      auditEnabled: () => this.replyAuditOn,
      // Reply audit: claims of work the system did not record, promises of work not done, unverified outside facts.
      audit: {
        budget: this.auditRetryBudget,
        recorded: () => this.actionApproval.appliedActions.slice(this.userMessageActionsStart),
        commandOutputCount: () => this.actionApproval.recentCommandOutputs.length,
        run: ({ sessionId, userMessage, flagged, recorded, earlierSourcesRead }, onUsage) => auditReply(
          {
            userMessage,
            reply: flagged.reply as string,
            actions: [...recorded],
            actionDetails: this.actionApproval.appliedActionDetails.slice(this.userMessageActionsStart),
            earlierActions: this.actionApproval.appliedActions.slice(0, this.userMessageActionsStart),
            recentCommandOutputs: this.actionApproval.recentCommandOutputs,
            sourcesRead: (flagged.sources ?? []).map((src) => `${src.tool}: ${src.path}`),
            earlierSourcesRead,
            lookupUnavailable: this.actionApproval.networkDenied(sessionId),
          },
          this.llmClient,
          this.model,
          onUsage,
          { checkNonAnswer: true },
        ),
        retryTurn: (nudge, options) => this.turn(nudge, options),
      },
      // Every return path leaves proposerKind unset — stamp the one runTurn resolved (defaults to 'posthoc').
      proposerKind: () => this.lastProposerKind,
      // R7: after a full turn, propose next steps. Best-effort — proposeTurnNextSteps never throws — and its one LLM call is folded into
      // this turn's usage/spend like every other call the turn made.
      nextSteps: {
        enabled: () => this.goalGraphSuggestMode === 'enabled',
        propose: async ({ sessionId, userMessage }, r) => {
          const usage: TokenUsage[] = []
          const bigPicture = await this.nextStepContext(sessionId, { currentUserMessage: userMessage, sources: r.sources })
          const steps = await proposeTurnNextSteps({ userMessage, reply: r.reply as string }, this.llmClient, this.goalGraphSuggestMode, this.model, (u) => usage.push(u), bigPicture)
          return { steps, usage }
        },
      },
      recordSpend: (sessionId, usage) => this.session.recordSpend(sessionId, usage),
      afterDelivered: ({ sessionId, options, writesBefore }, r) => this.maybeStartMemoryReview(sessionId, r, this.memoryService.writeCount !== writesBefore, options),
      traceEnd: (sessionId, status) => this.onTrace?.({ kind: 'turn_end', sessionId, status: status as AssistantTurnResult['status'] }),
    })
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
    this.turnInterpreter = new TurnInterpreter(this.llmClient, model, this.planService, reminderStore, options.ambiguityGuardMode ?? DEFAULT_AMBIGUITY_GUARD_MODE)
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

    // Shared between the tabs of this origin, which share the stores above.
    const actionLock = options.actionLock ?? webLocksClaim()

    return new PersonalAssistant({ ...options, memory, experienceStore, checkpointStore, actionLock })
  }

  /**
   * The bigger picture both next-step proposers get (see next-step-context.ts): earlier
   * conversation, the steps taken this turn, and every goal thread the session tracks. Best-effort —
   * any read failure just yields no extra context, never a failed turn. At turn end the focus
   * thread is the one the graph currently marks active; for a thread that just finished it is that
   * thread.
   */
  private nextStepContext(sessionId: string, opts: { focusThreadId?: string; currentUserMessage?: string; sources?: AssistantSource[] }): Promise<NextStepContext> {
    return readNextStepContext({ transcript: (id) => this.session.getTranscript(id), goalGraph: (id) => this.goalPort.load(id) }, sessionId, opts)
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
    const id = options.pendingActionId
    if (!id) {
      if (options.planApprovalId) return this.decidePlanOnce(options.planApprovalId, () => this.runOneTurn(userMessage, options))
      // A yes to a whole message is claimed too: a card left open after its chat was deleted, undone or answered runs nothing.
      const sessionId = options.sessionId ?? 'default'
      const gate = options.approved === true && !options.pendingClarificationId ? await this.pendingApprovals.gateOf(sessionId, userMessage) : undefined
      if (!gate) return this.runOneTurn(userMessage, options)
      return this.answerOnce(gate, true, () => this.runOneTurn(userMessage, options), () => this.pendingApprovals.gateStands(sessionId, userMessage, gate))
    }
    return this.answerOnce(id, options.approved === true, async () => {
      try {
        return await this.runOneTurn(userMessage, options)
      } catch (err) {
        await this.pendingApprovals.failed(options.sessionId ?? 'default', id).catch(() => undefined)
        throw err
      }
    })
  }

  /** One decision on a staged plan at a time, from here or elsewhere; a later one finds the plan no longer waiting. */
  private async decidePlanOnce(id: string, work: () => Promise<AssistantTurnResult>): Promise<AssistantTurnResult> {
    // Where there are no locks the decision still goes through, checked against the stored plan alone.
    const release = await this.actionLock.claim(`plan-approval:${id}`).catch(() => undefined)
    if (release === null) return refusal('in_progress')
    try {
      return await work()
    } finally {
      await release?.()
    }
  }

  /** Claims the staged action before `work` may carry it out; a second answer, from here or elsewhere, is told so and does nothing. */
  private async answerOnce(id: string, approved: boolean, work: () => Promise<AssistantTurnResult>, stands?: () => Promise<boolean>): Promise<AssistantTurnResult> {
    let ran = false
    // A message-level request has no record: it stands until it has been run once.
    const isStaged = stands ? async () => !ran && stands() : () => this.actionApproval.isStaged(id)
    const outcome = await this.actionClaims.run(id, approved, isStaged, async () => {
      const result = await work()
      // Only a run that finished uses a message-level request up: after a failed one the person may try again.
      ran = true
      return result
    })
    return 'value' in outcome ? outcome.value : refusal(outcome.refused)
  }

  private async runOneTurn(userMessage: string, options: TurnOptions): Promise<AssistantTurnResult> {
    const sessionId = options.sessionId ?? 'default'
    let writesBefore = 0
    let newMessage = false
    this.agentLoop.answerOnly = this.turnInterpreter.answerOnly = options.answerOnly === true
    // The start of a turn (shared part): reset, trace, bookkeeping of a new message, the logs, then the pre-turn spend check. A call that continues
    // a turn which already passed the check (a resume after an approval, the audit correction) is exempt: otherwise a ceiling crossed in between
    // could leave a turn that was allowed to start stuck for ever.
    const started = await startTurn<AssistantTurnResult>({
      options,
      start: () => {
        this.lastSessionId = sessionId
        // Reset per turn — runTurn flips it to 'flat-oneloop'/'batch-oneloop' only on the flag-ON paths that actually defer the tool loop into a harness-driven proposer.
        this.lastProposerKind = 'posthoc'
        // M4: a new turn cancels an in-flight memory review (it only ever runs between turns).
        this.memoryReviewer.abort()
        writesBefore = this.memoryService.writeCount
      },
      traceStart: () => {
        this.onTrace?.({ kind: 'turn_start', sessionId, message: userMessage })
        this.replyLoggedEarly = false
      },
      // Two attempts at most: the first for any finding, the second only when the correction itself came back unfinished or as a non-answer.
      startMessage: () => {
        newMessage = options.approved === undefined
        this.auditRetryBudget.reset()
        this.userMessageActionsStart = this.actionApproval.appliedActions.length
      },
      // A resume by id only carries the message along (logging it again duplicated every approved turn's user_message), and a message-level approval re-runs the same message.
      logUserMessage: () => this.onDebugLog?.({ kind: 'user_message', sessionId, content: userMessage }),
      logGateRetry: () => this.onDebugLog?.({ kind: 'approval_decision', sessionId, content: 'approved message-level gate' }),
      checkSpend: () => this.session.checkSpendCapForTurn(sessionId),
      traceRefused: () => this.onTrace?.({ kind: 'turn_end', sessionId, status: 'escalated' }),
      refused: (reason) => ({ status: 'escalated', reply: null, reason, proposerKind: 'posthoc' }),
    })
    if (!started.admitted) return started.result

    // The goal tree before the turn, kept afterwards if the turn changed it, so `/undo` can take that back with the exchange.
    const goalsBefore = JSON.parse(JSON.stringify(await peekGoalGraphRecord(this.memory, sessionId))) as GoalGraphRecord | null
    await this.agentLoop.beginTurn(sessionId, userMessage, { typed: !options.auditRetry, hasHistory: (await this.session.getTranscript(sessionId)).length > 0 })
    await this.boundReminders(sessionId, userMessage, options)

    const answered = options.pendingActionId
    // A request staged by a turn whose conversation is deleted or undone while it runs is never offered.
    const revocations = await this.pendingApprovals.revocations(sessionId)
    if (answered) await this.pendingApprovals.answering(sessionId, answered, options.approved === true)
    else await this.pendingApprovals.newMessage(sessionId)

    const signal = turnSignal(options)
    // The guard first lets a previous stopped turn, which may still be waiting on its model call, die (its gate is still armed) before this turn re-arms the gate.
    return this.turnGuard.run<AssistantTurnResult>(signal, async (start) => {
      let result: AssistantTurnResult
      try {
        result = await start(() => this.runTurn(userMessage, options, sessionId))
      } catch (err) {
        await this.keepGoalsBefore(sessionId, userMessage, goalsBefore, !newMessage)
        throw err
      }
      // What happens to the finished result (shared `turn_delivery` part): sources, forged record, log, the audit and its one correction, next steps, spend, close.
      const delivered = await this.deliverResult(result, { sessionId, userMessage, options, writesBefore })
      if (!options.auditRetry) await this.keepGoalsBefore(sessionId, userMessage, goalsBefore, !newMessage)
      if (answered) await this.pendingApprovals.answered(sessionId, answered)
      if (delivered.status === 'needs_clarification' && delivered.pendingClarificationId && delivered.questions) {
        await this.memory.set(pendingQuestionKey(sessionId), { pendingClarificationId: delivered.pendingClarificationId, questions: delivered.questions, userMessage, messages: (await this.session.getTranscript(sessionId)).length })
      } else if (delivered.status !== 'cancelled') {
        await this.memory.delete(pendingQuestionKey(sessionId))
      }
      const allowance = this.agentLoop.reminderAllowance
      if (allowance) {
        // Said by the system, whatever the reply itself claims.
        if (allowance.exceeded && delivered.status === 'ok') {
          delivered.reply = [delivered.reply, BEYOND_PLAN_NOTICE].filter(Boolean).join('\n\n')
          allowance.exceeded = false
        }
        await this.memory.set(reminderAllowanceKey(sessionId), allowance)
      }
      // The lookups a large batch still has to do are known exactly: list them with the question.
      if (delivered.status === 'needs_approval' && delivered.pendingActionKind === 'batch' && delivered.pendingActionId) {
        const batch = (await this.memory.get(`batch-pending:${delivered.pendingActionId}`)) as BatchPendingState | undefined
        if (batch) delivered.reason = [delivered.reason, 'Still to look up:', ...batch.remainingItems.map((item, i) => `  ${i + 1}. ${item.replace(/\s+/g, ' ')}`)].join('\n')
      }
      // A request that waits for a yes is remembered, so it can be shown again when the conversation is reopened.
      if (delivered.status === 'needs_approval' && delivered.pendingActionId) {
        if (!(await this.pendingApprovals.waiting(sessionId, { pendingActionId: delivered.pendingActionId, kind: delivered.pendingActionKind ?? 'write', reason: delivered.reason ?? '', userMessage }, revocations))) return refusal('dropped')
      } else if (delivered.status === 'needs_approval' && !answered) {
        if (!(await this.pendingApprovals.gated(sessionId, userMessage, revocations, plannedReminderCount(delivered.plannedActions)))) return refusal('dropped')
      }
      return delivered
    }, {
      onStopped: () => {
        this.onTrace?.({ kind: 'turn_end', sessionId, status: 'cancelled' })
        this.onDebugLog?.({ kind: 'assistant_reply', sessionId, content: '[cancelled] Stopped by user' })
        return { status: 'cancelled', reply: null, reason: 'Stopped by user', proposerKind: this.lastProposerKind }
      },
      onError: (err) => {
        const message = err instanceof Error ? err.message : String(err)
        this.onTrace?.({ kind: 'error', message })
        this.onDebugLog?.({ kind: 'assistant_reply', sessionId, content: `[threw] ${message}` })
      },
    })
  }

  /**
   * After a yes to a list, no more reminders may be set than the list holds: they are the one change no later approval covers. The
   * bound lasts through the resumes of that turn (an approved file, a plan, an answered question) and ends with the next message.
   */
  private async boundReminders(sessionId: string, userMessage: string, options: TurnOptions): Promise<void> {
    // The reply audit's correction runs inside the turn it corrects, under the same bound.
    if (options.auditRetry) return
    const key = reminderAllowanceKey(sessionId)
    if (options.pendingActionId || options.pendingClarificationId || options.planApprovalId) {
      this.agentLoop.reminderAllowance = ((await this.memory.get(key)) as ReminderAllowance | null | undefined) ?? undefined
      return
    }
    const shown = options.approved === true ? await this.pendingApprovals.shownReminders(sessionId, userMessage) : undefined
    this.agentLoop.reminderAllowance = shown === undefined ? undefined : { left: shown }
    if (shown === undefined) await this.memory.delete(key)
    else await this.memory.set(key, this.agentLoop.reminderAllowance)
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

  /** A saved conversation read back (`parseConversationImport`) as a conversation of its own, under an id not yet used. Nothing in it is run or remembered as a fact. */
  async importConversation(sessionId: string, messages: ImportedMessage[]): Promise<void> {
    if ((await this.session.getTranscript(sessionId)).length > 0) throw new Error('That conversation already has messages.')
    for (const m of messages) await this.session.appendTranscriptMessage(sessionId, `transcript:${sessionId}`, m)
    await this.noteConversation(sessionId)
  }

  /** The saved conversations, newest first (the shared `conversation_list` part, in the same store as the transcripts). */
  listConversations(): Promise<Conversation[]> {
    return this.conversations.list()
  }

  /** Notes that a conversation was used: a surface calls it after a turn. One with no message of the person's (all undone) leaves the list. */
  async noteConversation(sessionId: string, unansweredMessage?: string): Promise<void> {
    // A message still waiting for a yes is not in the conversation yet, but it is the person's: the chat stays reachable.
    const first = (await this.session.getTranscript(sessionId)).find((m) => m.role === 'user')?.content ?? (await this.pendingApprovals.waitingMessage(sessionId)) ?? unansweredMessage
    if (first) await this.conversations.touch(sessionId, quotableRequest(first))
    else await this.conversations.remove(sessionId)
  }

  /** Adds a conversation that has messages but is not listed yet (one kept by an earlier version); a listed one is left as it is. */
  async adoptConversation(sessionId: string): Promise<void> {
    if (!(await this.conversations.list()).some((c) => c.id === sessionId)) await this.noteConversation(sessionId)
  }

  renameConversation(sessionId: string, title: string): Promise<void> {
    return this.conversations.rename(sessionId, title)
  }

  /** Deletes one conversation and its search entries, and takes it off the list. What was learned about the person is kept. */
  async deleteConversation(sessionId: string): Promise<{ inProgress: true } | undefined> {
    // The messages and their search entries go first, with no model call in front of them: a digest or review of a chat being
    // deleted takes seconds, and a reload in that window left the chat searchable and openable.
    this.sourcesRead.clear(sessionId)
    await this.agentLoop.webGate.forget(sessionId)
    this.memoryReviewer.abort()
    this.memoryReviewer.trigger.reset(sessionId)
    const ended = await this.pendingApprovals.revoke(sessionId, () => this.session.clearSession(sessionId))
    if (ended.busy) return { inProgress: true }
    await this.memoryService.endDigestConversation(sessionId)
    await this.conversations.remove(sessionId)
    return undefined
  }

  /** Ends every request a conversation has waiting, as deleting it would, and nothing else (a surface about to delete all its data). */
  async endWaitingRequests(sessionId: string): Promise<{ inProgress: boolean }> {
    return { inProgress: (await this.pendingApprovals.revoke(sessionId, async () => undefined)).busy }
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
    await this.pendingApprovals.declinedMessage(sessionId, userMessage)
    return this.session.recordDeclinedRequest(sessionId, userMessage, reason)
  }

  /** Ends the current conversation — see AssistantSession.clearSession's doc comment for exactly what is and isn't cleared. */
  async clearSession(sessionId: string): Promise<{ inProgress: true } | undefined> {
    // Asked first, so nothing is digested or reviewed for a conversation that cannot be ended now.
    if ((await this.endWaitingRequests(sessionId)).inProgress) return { inProgress: true }
    // The order of the end of a conversation is the shared part's (forget what it read, digest, last review, delete, consolidate unawaited).
    await clearSessionSequence({
      forgetSources: () => { this.sourcesRead.clear(sessionId); void this.agentLoop.webGate.forget(sessionId) },
      digestOn: () => episodicDigestEnabled(),
      endSession: () => this.endSession(sessionId),
      endDigestConversation: () => this.memoryService.endDigestConversation(sessionId),
      // M4 session edge: review once more before the transcript is deleted. Awaited (the transcript is about to go), best-effort.
      reviewerOn: () => memoryReviewerEnabled() && optInLayerEnabled('memory_reviewer', true, this.agentLoop.optInPlan),
      abortReview: () => this.memoryReviewer.abort(),
      reviewNow: () => this.memoryReviewer.runNow(sessionId, (u) => { void this.session.recordSpend(sessionId, u) }),
      resetReviewTrigger: () => this.memoryReviewer.trigger.reset(sessionId),
      clearSession: () => this.session.clearSession(sessionId),
      // M5: consolidate what the session that just ended left behind. Never awaited (zero foreground latency) and fail-open.
      consolidateOn: () => this.consolidateOnNewSession && memoryConsolidationEnabled(),
      consolidate: () => this.proposeMemoryConsolidation(sessionId),
    })
    return undefined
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
    return consolidationOutcome(run.status, async () => (await this.memoryProposals()).length, CONSOLIDATION_WORDING)
  }

  /** M5: staged proposals awaiting the user. */
  async memoryProposals(): Promise<ConsolidationProposal[]> {
    return this.memoryService.getConsolidationProposals()
  }

  /** M5: `/memory consolidate accept <n>` (1-based). */
  async acceptMemoryProposal(selector: string, sessionId: string): Promise<{ ok: boolean; message: string }> {
    return acceptMemoryProposal(this.memoryChanges, selector, sessionId)
  }

  /** M5: `/memory consolidate dismiss <n>` (1-based). */
  async dismissMemoryProposal(selector: string): Promise<{ ok: boolean; message: string }> {
    return dismissMemoryProposal(this.memoryChanges, selector)
  }

  /** How many entries at the head of `listArchivedFacts()` were set aside by staged forgetting (M5) and can be restored; the rest were replaced by a newer statement. */
  async restorableArchiveCount(): Promise<number> {
    return (await this.memoryService.getArchivedFacts()).length
  }

  /** `/memory archive restore <n>` (1-based, over the same numbered listing as `/memory archive`). */
  async restoreArchivedMemory(selector: string, sessionId: string): Promise<{ ok: boolean; message: string }> {
    return restoreArchivedMemory(this.memoryChanges, selector, sessionId)
  }

  /**
   * M3 session edge: with AUDIT_EPISODIC_DIGEST on, writes the conversation's handoff digest (one bounded call, fail-open)
   * for the current conversation (the rolling digest is refreshed, not duplicated, if the same conversation is digested again). `clearSession` (/new) calls it, then ends the conversation's digest identity; the CLI calls it on exit; never from inside a turn.
   * With the flag off this does nothing, so the old behaviour is untouched.
   */
  async endSession(sessionId: string): Promise<void> {
    await this.memoryIdle()
    if (!episodicDigestEnabled()) return
    await this.memoryService.writeSessionDigest(sessionId, await this.session.getTranscript(sessionId))
  }

  /** Waits for the new memory to finish reading earlier turns; a no-op with the classic one. */
  async memoryIdle(): Promise<void> {
    if (this.memoryService instanceof PackageMemoryService) await this.memoryService.idle()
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
    return readPlanGraph({ loadGoalGraph: (id) => this.goalPort.load(id), loadPlan: (id) => this.planService.loadPlanRecord(id) }, sessionId)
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
    return sketchWithSpend<AssistantTurnResult>({
      checkSpend: (id) => this.session.checkSpendCapForTurn(id),
      sketch: (text, onUsage) => this.planSketch.sketch(text, onUsage),
      refused: (reason) => ({ status: 'escalated', reply: null, reason, proposerKind: 'posthoc' }),
      recordSpend: (id, usage) => this.session.recordSpend(id, usage),
      stamp: (result) => { result.proposerKind = 'posthoc' },
    }, sessionId, request)
  }

  /** Scoped recovery for a stuck harness checkpoint — see AssistantSession.clearCheckpoint's doc comment. */
  async clearCheckpoint(sessionId: string): Promise<{ cleared: boolean; stepsUsed?: number; currentNode?: string }> {
    return this.session.clearCheckpoint(sessionId)
  }

  /** Read-only counterpart to clearCheckpoint — see AssistantSession.getCheckpointStatus's doc comment. */
  async getCheckpointStatus(sessionId: string): Promise<{ present: boolean; stepsUsed?: number; currentNode?: string; failedResumeAttempts: number }> {
    return this.session.getCheckpointStatus(sessionId)
  }

  /**
   * Takes the latest exchange back so another can be made in its place (a changed message, another reply), keeping the replaced one as a
   * version that `showExchangeVersion` can bring back (exchange-versions.ts).
   */
  async replaceLatestExchange(sessionId: string, options: { removeReminders?: boolean } = {}): Promise<{ undone: boolean; inProgress?: boolean; removedReminders?: string[] }> {
    const transcript = await this.session.getTranscript(sessionId)
    const versions = await versionsAfterReplacing(this.memory, sessionId, transcript)
    const titled = await this.titledByFirstMessage(sessionId, transcript)
    const result = await this.undoLastTurn(sessionId, options)
    // A chat named by the very message being replaced is named again by the one that replaces it (noteConversation). A typed name stays.
    if (result.undone && titled && !(await this.session.getTranscript(sessionId)).some((m) => m.role === 'user')) await this.conversations.remove(sessionId)
    if (result.undone && versions) await this.memory.set(exchangeVersionsKey(sessionId), versions)
    return result
  }

  private async titledByFirstMessage(sessionId: string, transcript: ChatMessage[]): Promise<boolean> {
    const first = transcript.find((m) => m.role === 'user')?.content
    const title = (await this.conversations.list()).find((c) => c.id === sessionId)?.title
    return first !== undefined && title === conversationTitle(quotableRequest(first))
  }

  /** Which version of the latest exchange is the current one; undefined when there is only one. */
  async getExchangeVersion(sessionId: string): Promise<{ index: number; count: number } | undefined> {
    return exchangeVersionPosition(this.memory, sessionId, await this.session.getTranscript(sessionId))
  }

  /** Makes version `index` the latest exchange. Returns its messages, or undefined when it cannot be done. Files and reminders are left as they are. */
  async showExchangeVersion(sessionId: string, index: number): Promise<ChatMessage[] | undefined> {
    const transcript = await this.session.getTranscript(sessionId)
    const switched = await switchExchangeVersion(this.memory, sessionId, transcript, index)
    if (!switched) return undefined
    const titled = await this.titledByFirstMessage(sessionId, transcript)
    const first = switched.transcript.find((m) => m.role === 'user')?.content
    if (titled && first) await this.conversations.rename(sessionId, conversationTitle(quotableRequest(first)))
    await this.memory.set(`${TRANSCRIPT_PREFIX}${sessionId}`, switched.transcript)
    await this.memory.set(exchangeVersionsKey(sessionId), switched.versions)
    await this.session.reindexReplaced(sessionId, transcript.slice(switched.versions.at), switched.transcript.slice(switched.versions.at))
    return switched.transcript.slice(switched.versions.at)
  }

  /** Forgets exchanges of a conversation, not only the latest — see AssistantSession.forgetExchanges. No model call, no digest. */
  async forgetExchanges(sessionId: string, asked: readonly AskedMessage[] | 'all'): Promise<void> {
    await this.session.forgetExchanges(sessionId, asked)
  }

  private async keepGoalsBefore(sessionId: string, userMessage: string, before: GoalGraphRecord | null, continuing: boolean): Promise<void> {
    await keepSnapshot(this.memory, goalSnapshotsKey(sessionId), userMessage, before, await peekGoalGraphRecord(this.memory, sessionId), continuing)
  }

  /** The goals, tasks and suggestions of an exchange taken back go with it: they would otherwise keep feeding next-step suggestions. */
  private async restoreGoalsBefore(sessionId: string, before: ChatMessage[]): Promise<void> {
    const kept = (await this.session.getTranscript(sessionId)).length
    const removed = before.slice(kept).filter((m) => m.role === 'user').map((m) => m.content)
    const snapshot = await takeSnapshotBefore<GoalGraphRecord | null>(this.memory, goalSnapshotsKey(sessionId), removed)
    if (snapshot) await this.goalPort.save(sessionId, snapshot.value ?? this.goalPort.empty())
  }

  /** Removes the most recent exchange from conversation history — see AssistantSession.undoLastTurn's doc comment. */
  async undoLastTurn(sessionId: string, options: { removeReminders?: boolean } = {}): Promise<{ undone: boolean; inProgress?: boolean; removedReminders?: string[] }> {
    // With nothing to take back, nothing waiting is ended either.
    if ((await this.session.getTranscript(sessionId)).length === 0) return { undone: false }
    const before = await this.session.getTranscript(sessionId)
    const ended = await this.pendingApprovals.revoke(sessionId, () => this.session.undoLastTurn(sessionId))
    if (ended.busy) return { undone: false, inProgress: true }
    const result = ended.value
    if (result.undone) await this.restoreGoalsBefore(sessionId, before)
    // A replaced exchange takes the reminders it set with it (the new one sets its own), and their words are returned so the person can be
    // told. `/undo` leaves them, and says so.
    if (!result.undone || !options.removeReminders) return result
    const ids = new Set(((await this.memory.get(`turn-reminders:${sessionId}`)) as string[] | undefined) ?? [])
    const removed = this.reminderStore.remove ? (await this.reminderStore.list()).filter((r) => ids.has(r.id)) : []
    for (const r of removed) await this.reminderStore.remove!(r.id)
    await this.memory.set(`turn-reminders:${sessionId}`, [])
    return { ...result, removedReminders: removed.map((r) => r.rawText) }
  }

  /** Real filesystem effects still on record as revertible, newest first — see AssistantSession.listUndoLogEntries's doc comment. */
  async listUndoLogEntries(): Promise<UndoLogEntry[]> {
    return this.session.listUndoLogEntries()
  }

  /** Stages a revert of undo-log entry `id` as its own approval-gated pending action — see AssistantSession.stageUndoAction's doc comment. */
  async stageUndoAction(id: string, sessionId = 'default'): Promise<{ status: 'staged'; pendingActionId: string; reason: string } | { status: 'error'; message: string }> {
    const staged = await this.session.stageUndoAction(id)
    if (staged.status === 'staged') await this.pendingApprovals.waiting(sessionId, { pendingActionId: staged.pendingActionId, kind: 'revert', reason: staged.reason, userMessage: '' })
    return staged
  }

  /** The request of this conversation that is still waiting for a yes (or why it no longer is), for a surface that reopens the conversation. Approve it with `turn(userMessage, { approved, pendingActionId, sessionId })`. */
  async getPendingApproval(sessionId: string): Promise<PendingApprovalView | undefined> {
    return this.pendingApprovals.view(sessionId)
  }

  /** The plan of this conversation that is still waiting for a decision. Resolve it with `turn(userMessage, { planApprovalId, planDecision, sessionId })`. */
  getPendingPlanApproval(sessionId: string): Promise<PendingPlanView | undefined> {
    return this.planApproval.pending(sessionId)
  }

  /** The whole text of a staged write, where its question showed only the first lines. */
  getStagedWriteInFull(pendingActionId: string): Promise<string | undefined> {
    return this.actionApproval.stagedWriteInFull(pendingActionId)
  }

  /** The question of a waiting action with nothing left out, for a surface that cannot offer "show all of it" (the terminal). */
  async wholeApprovalReason(pendingActionId: string, reason: string): Promise<string> {
    return this.actionApproval.wholeApprovalReason(pendingActionId, reason)
  }

  /** A question asked of the person and not yet answered, so a surface can show it again after the chat was left or the page reloaded. */
  async getPendingQuestion(sessionId: string): Promise<PendingQuestion | undefined> {
    const kept = (await this.memory.get(pendingQuestionKey(sessionId))) as (PendingQuestion & { messages: number }) | undefined | null
    // Anything said or undone since has moved the conversation on.
    if (!kept || (await this.session.getTranscript(sessionId)).length !== kept.messages) return undefined
    return { pendingClarificationId: kept.pendingClarificationId, questions: kept.questions, userMessage: kept.userMessage }
  }

  /** Read-only snapshot of what this session/assistant has learned — see MemoryService.getMemorySummary's doc comment. Used by `/memory`. */
  async getMemorySummary(sessionId: string): Promise<MemorySummary> {
    return this.memoryService.getMemorySummary(sessionId)
  }

  /** Full, unbounded snapshot of everything learned so far — see MemoryService.exportMemory's doc comment. Used by `/memory export`. */
  async exportMemory(sessionId: string): Promise<MemoryExport> {
    return this.memoryService.exportMemory(sessionId)
  }

  /** Brings a memory export back, see MemoryService.importMemory. */
  async importMemory(data: MemoryImport): ReturnType<MemoryService['importMemory']> {
    return this.memoryService.importMemory(data)
  }

  /**
   * `/memory confirm <n|category>` — `selector` is either a 1-based index into `/memory`'s
   * flat, display-order "Pending confirmation" listing, or one of FactCategory's names for a
   * bulk confirm. Phase 3 of the internal plan.
   * `conflictNotices` (if any) are advisory only — every confirmed fact is promoted regardless,
   * matching how every other contradiction check in this codebase never gates belief admission.
   */
  async confirmPendingFact(selector: string): Promise<MemoryPendingOutcome> {
    return confirmPendingFact(this.pendingFacts, selector)
  }

  /** `/memory reject <n|category>` — mirror of confirmPendingFact, see its doc comment for `selector`'s shape. */
  async rejectPendingFact(selector: string): Promise<MemoryPendingOutcome> {
    return rejectPendingFact(this.pendingFacts, selector)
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
    return forgetListedFact(this.pendingFacts, selector, sessionId, erase)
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
    return undoMemoryChange(this.memoryChanges, selector, sessionId)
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
    return forgetArchivedFact(this.pendingFacts, selector)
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
    const before = new Set((await this.reminderStore.list()).map((r) => r.id))
    let status: string | undefined
    try {
      const run = await runTurnStages(TURN_DESIGN, this.turnStageHandlers(), state)
      const result = await run.result
      status = result.status
      return result
    } finally {
      // A completed turn is recorded when it is delivered. One that waits for a yes, was stopped or failed spent money too.
      const spent = state.usage.total()
      if (status !== 'ok' && spent) await this.session.recordSpend(sessionId, spent, { completed: false })
      const added = (await this.reminderStore.list()).filter((r) => !before.has(r.id)).map((r) => r.id)
      // Written only when there is something to record or to clear.
      const key = `turn-reminders:${sessionId}`
      if (added.length > 0 || ((await this.memory.get(key)) as string[] | undefined)?.length) await this.memory.set(key, added)
    }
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
      notes: new TurnNotes({ reviewPrefix: REVIEW_NOTE_PREFIX, revisionPrefix: REVISION_NOTE_PREFIX, recoveryPrefix: RECOVERY_NOTE_PREFIX, hypothesisNote: (h) => renderHypothesisNote(h as Parameters<typeof renderHypothesisNote>[0]), recoveryNote: recoveryNoteText, learnedRecoveryNote: learnedRecoveryNoteText }),
      precomputedHypotheses: undefined, oneLoopProposer: undefined, oneLoopSources: undefined, oneLoopBatchBudget: undefined,
      planStepDescriptions: undefined, shareAnswerAcrossTasks: false,
      initialTasks: undefined as never, activePlan: undefined as never,
    }
  }

  /** The stage functions of TURN_DESIGN, by stage id. The code of each is the part of the former runTurn that sat between the same two early returns. */
  private turnStageHandlers(): TurnStageHandlers<TurnState, TurnOutcome> {
    return {
    // The stages that decide before anything is read or drafted (shared `turn_stages` glue): the goal scope, the three resumes of something staged
    // earlier (action, clarification, plan approval) and the two plan-mode stages. This app supplies the stores and the wording behind the ports.
    ...createEntryStages<TurnState, AssistantTurnResult>({
      session: this.session.asPort(),
      // Phase 5 of plans/hierarchical_goal_tree_and_steering_plan.html — the Scheduler's natural, turn-scoped selection pass (goal-thread-scheduler.ts's
      // selectActiveThread). Gated purely on options.steeringChannel being present (the caller decides, PersonalAssistant never reads goalGraphMode itself),
      // so every flag-off session sees zero behavior change (INV-43): goalThreadId stays undefined and every plan-mode/drafting call resolves to its
      // exact original session-global key.
      selectGoalScope: (ctx) => selectGoalScope(this.goalPort, ctx.sessionId, selectActiveThread),
      // A staged action is resumed by ID, not re-derived from a second LLM call (T4 of the internal plan: a second call has no guarantee of proposing
      // identical content, and for a shell command no guarantee of the same command). Resuming an approved action continues the paused tool loop; a further
      // pause becomes a result the same way a first one does, except the user message is already in the transcript (resumed: true).
      resolveAction: (ctx, id) => this.actionApproval.resolvePendingAction(
        ctx.sessionId, ctx.transcriptKey, id, ctx.options.approved ?? false, ctx.userMessage,
        this.loopPause.loopResumeOptions(ctx.sessionId, ctx.transcriptKey, ctx.userMessage, { onToken: ctx.options.onToken, onToolStep: ctx.options.onToolStep }),
      ),
      completeGoalThread: (ctx) => this.responseService.completeGoalThread(ctx.sessionId, ctx.goalThreadId, ctx.accumulateUsage),
      // Q2 — resolving a staged needs_clarification result is a resume, not a fresh turn: the effective askMode carried here only decides whether a
      // *follow-up* (INV-37) escalation re-stages instead of falling back to the terminal `escalated` path. P8 — a nested ask raised mid-draft stages into
      // PlanDraftingService's own side channel (no harness run mid-draft to resume); both produce the same opaque `pendingClarificationId` shape.
      isDraftingAsk: (_ctx, id) => this.planDrafting.isPendingAsk(id),
      resolveDraftingAsk: (ctx, id) => this.planDrafting.resolvePendingAsk(ctx.sessionId, ctx.transcriptKey, id, ctx.options.clarificationAnswer, ctx.accumulateUsage),
      resolveAsk: (ctx, id) => this.askClarification.resolvePendingClarification(
        ctx.sessionId, ctx.transcriptKey, id, ctx.options.clarificationAnswer,
        resolveEffectiveAskMode({ globalEnabled: this.askMode === 'enabled', sessionAskMode: ctx.options.askMode === undefined ? undefined : ctx.options.askMode === 'enabled' }),
        this.oneLoopMode === 'enabled',
      ),
      // P2 — resolving a staged needs_plan_approval result mutates plan state (or leaves it untouched, fail-closed) and either returns a terminal result
      // or `{ fallThrough: true }`: approve/approve-with-edits lets the ordinary pipeline pick up the newly-`active` plan, decline lets it fall through with no plan.
      resolvePlanApproval: (ctx, id) => this.planApproval.resolvePendingPlanApproval(ctx.sessionId, id, ctx.options.planDecision, ctx.options.planEdits, ctx.goalThreadId),
      // P1 — the exclusive plan-mode switch: while active, every message (short of an explicit cancel phrase, handled inside PlanDraftingService) is routed
      // to drafting and no tool loop of any kind runs for this turn (INV-30). No seed: this is a resumed/manual drafting turn, not a fresh auto-triggered one.
      draftActive: (ctx) => this.planDrafting.draftTurn(ctx.sessionId, ctx.transcriptKey, ctx.userMessage, ctx.accumulateUsage, undefined, ctx.goalThreadId),
      // P3 — the judgment-based auto-entry into plan mode's exclusive drafting loop, checked before the tool loop / draftReply ever runs so drafting
      // stays exclusive (INV-30). A template match seeds the draft with its skeleton; a multi-step request with no template seeds a from-scratch draft
      // grounded by a bounded read_file/list_directory walk. Nothing runs until the user approves the finished draft (P2): auto-entry is safe because that
      // approval gate is mandatory. `planActive` is required defensively even though the classification is already gated to false while a plan is active.
      // P11 — 'legacy' (the default) keeps this auto-trigger off: a plan-shaped classification just falls through to resolveTasks, which treats it as a
      // pure observability trace; this is the one production call site that enters plan mode, so gating it here keeps the P1-P8/P10 apparatus dormant.
      autoEntry: {
        enabled: this.planMode === 'gated',
        planActive: (ctx) => !!ctx.planForCancelCheck,
        planShaped: (ctx) => ctx.classification.matchedPlanTemplate !== null || ctx.classification.needsMultiStepPlan === true,
        onEntered: (ctx) => this.onTrace?.({ kind: 'plan_classified', isCandidate: true, matchedTemplate: ctx.classification.matchedPlanTemplate }),
        draft: (ctx) => this.planDrafting.draftTurn(
          ctx.sessionId, ctx.transcriptKey, ctx.userMessage, ctx.accumulateUsage,
          { templateName: ctx.classification.matchedPlanTemplate, grounded: ctx.classification.matchedPlanTemplate === null },
          ctx.goalThreadId,
        ),
      },
    }),
    prepare: async (ctx) => {
      const { sessionId, userMessage, accumulateUsage } = ctx
      const prepared = await runPrepareStage({
        // The app's own context (Aielia Write reads the message for chat-held state here), before the prompt is built. Inert without a source.
        writerBlock: () => this.turnContext({ message: userMessage, llmClient: this.llmClient, model: this.model, onUsage: accumulateUsage }),
        loadTranscript: () => this.session.loadAndCompactTranscript(
          sessionId,
          semanticCompactionEnabled() ? async (older) => summarizeOlderMessages(await this.memoryService.visibleToMemory(older), this.llmClient, this.model, accumulateUsage) : undefined,
          episodicDigestEnabled() ? async (older) => this.memoryService.flushBeforeCompaction(sessionId, withoutAttachedText(await this.memoryService.visibleToMemory(older)), accumulateUsage) : undefined,
        ),
        loadFacts: () => this.memoryService.loadFacts(sessionId),
        remindersBlock: async () => (await this.memoryService.loadActiveReminders()).remindersBlock,
        recallBlock: () => recallPointerBlock(this.agentLoop.digestReader),
        memoryOff: () => this.memoryService.isMemoryOff(),
        // What memory is doing right now, stated outright: without it the model guessed from earlier turns of the conversation and, after
        // `/memory on`, kept telling the person memory was off (and that nothing would be kept).
        memoryState: {
          off: '\n\n[Memory state, set by the user: memory writes are OFF from now on. What the user says from this message on is not saved and will not be remembered after this conversation, so do not say it was or will be. Facts saved earlier (including earlier in this conversation, while memory was on) stay saved and readable: do not withdraw or contradict what you said about those before.]',
          on: '\n\n[Memory state: memory writes are ON. The system saves what the user tells you about themselves, so do not say that nothing is being saved. Anything the user said while memory was off was NOT saved: do not say it was, and do not offer to keep or remember it unless they say it again now.]',
        },
        // The single insertion point for advisor instruction fragments (tool-use slot, only when a tool loop runs); empty slot = byte-identical prompt.
        compose: (b) => withInstructionFragments(`${SYSTEM_PROMPT}${this.agentLoop.answerOnly ? ANSWER_ONLY_NOTE : ''}${b.facts}${b.recall}${b.reminders}${b.memoryState}${b.writer}`, this.toolLoopWillRun ? this.instructionFragments : undefined, 'tool_use'),
      })
      ctx.transcript = prepared.transcript
      ctx.facts = prepared.facts
      ctx.knownFactKeys = prepared.knownFactKeys
      ctx.recallBlock = prepared.recallBlock
      ctx.systemPrompt = prepared.systemPrompt
      if (await this.appContextHoldsFiles?.()) await this.agentLoop.webGate.notePrivate(sessionId)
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

      // What the reading decided (shared `turn_stages` part): a plan cancel and a clarifying question become an ordinary exchange, an approval
      // waits, anything else carries on with its classification.
      const routed = await routeInterpretation(interpretation, {
        appendMessage: (role, content) => this.session.appendTranscriptMessage(sessionId, transcriptKey, { role, content }),
        trace: (event) => this.onTrace?.(event),
        log: {
          note: (content) => this.onDebugLog?.({ kind: 'note', sessionId, content }),
          approvalRequest: (content) => this.onDebugLog?.({ kind: 'approval_request', sessionId, content }),
        },
        // What an automatic audit retry of this message will run under (see classificationForAuditRetry).
        rememberClassification: (classification) => { this.lastClassifiedBySession.set(sessionId, classification) },
        auditRetry: options.auditRetry === true,
        userMessage,
      })
      if (routed.done) return finishTurn(routed.result)
      ctx.classification = routed.classification
      ctx.planForCancelCheck = routed.planForCancelCheck
      return proceedTurn()
    },
    standing_rules: async (ctx) => {
      const { sessionId, classification, planForCancelCheck } = ctx
      const rules = await runStandingRulesStage<TurnIntentClassification, PlanRecord, ReturnType<typeof resolveOptInPlan>>({
        classification,
        plan: planForCancelCheck,
        // Opt-in layers obey the layer policy (adaptive mode only; otherwise undefined and each layer's own flag decides).
        resolveOptIn: (c) => resolveOptInPlan(this.layerPolicyMode, c),
        setOptIn: (optInPlan) => { this.agentLoop.optInPlan = optInPlan },
        // A constraint the user states governs the rest of the session, not just this turn: remember it (even on a trivial turn that never reaches
        // the harness) so later turns are checked against it. `/new` clears it with the session. A message can also lift one ("tabs are fine now") —
        // those go first, so a rule restated in the same message survives.
        constraintsOn: semanticConstraintCheckEnabled(),
        // Tell the model the rules in force, this message's included: a quick turn is never checked against them afterwards, and the reply that
        // confirmed "keep every reply to two sentences" was itself three (it was written before the rule was recorded).
        applyConstraints: (c) => applyStandingConstraints(this.session.asPort(), sessionId, c),
        constraintsLead: '\n\n[Standing instructions from the user for this conversation — follow them in this reply too, including a reply that just acknowledges them:\n',
        constraintsTail: ']',
        // A message that only asks about the active plan is answered from the plan's recorded state; the plan is not handed to the harness, so asking
        // where it stands can never re-run (or strand) its tasks.
        isPlanQuestionRouted: (plan, c) => shouldRoutePlanQuestion({ mode: planQuestionRoutingMode(), plan, isPlanQuestion: c.isPlanQuestion }),
        planStateBlock: renderPlanStateBlock,
        // A stuck plan is resumed only by a message that says to carry it on. Anything else is answered on its own terms, the plan is kept out of the
        // harness (so the failed step is not silently retried), and the reply asks whether to retry it.
        shouldSetAside: (plan, c) => shouldSetAsideStuckPlan({ enabled: stuckPlanResumeEnabled(), plan, isPlanQuestion: c.isPlanQuestion, continuesPlan: c.continuesPlan }),
        stuckPlanNudge: renderStuckPlanNudge,
      })
      ctx.systemPrompt += rules.promptAddition
      ctx.optInPlan = rules.optInPlan
      ctx.planQuestionPlan = rules.planQuestionPlan
      ctx.setAsidePlan = rules.setAsidePlan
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

      // The notes the harness hands back during the run (review, recovery, competing explanations, revision) are collected in `ctx.notes`; a
      // proposer drains them on its next call. A steering note handed to the model is a user message in its own right: log it once and
      // queue it for the transcript.
      const takeSteering = (): string[] => takeSteeringNotes(steeringAdapter, {
        log: (note) => this.onDebugLog?.({ kind: 'user_message', sessionId, content: note }),
        record: (note) => this.session.recordAbsorbedSteering(sessionId, note),
      })
      const takeProposerNotes = (): string[] => ctx.notes.takeProposerNotes(takeSteering())
      // Step id -> description for a turn an approved plan drives; filled in once the plan's tasks are known (tasks stage) and read lazily
      // by the proposer, which only runs during the harness run. True while several ordinary subtasks stand for one answer.
      const shareAnswer = decomposedAnswerOnceEnabled() ? () => ctx.shareAnswerAcrossTasks : undefined
      const stepInstruction = planStepPromptEnabled()
        ? (taskId: string): string | undefined => {
            const description = ctx.planStepDescriptions?.get(taskId)
            return description ? withInstructionFragments(withProcedureHint(buildStepInstruction(description), this.procedureLibrary, 'decomposition', 'multi_step_plan'), this.instructionFragments, 'plan_step') : undefined
          }
        : undefined

      // The draft (shared `turn_stages` part): a batch list or a flat tool loop (run here, or handed to the harness as a proposer under the
      // one-loop mode), or one streamed answer. M3: with no other tool configured, the read-only recall_memory tool still needs the tool loop.
      const drafted = await runDraftStage({
        userMessage,
        systemPrompt,
        toolLoopWillRun: this.toolLoopWillRun,
        recallPointer: recallBlock,
        hasWebTools: Boolean(this.webTools),
        planActive: Boolean(planForCancelCheck),
        oneLoopEnabled: this.oneLoopMode === 'enabled',
        isTrivial: classification.isTrivial,
        // An app-supplied reader wins; otherwise the classifier's batchItems judgement (checked against the message) starts batch research.
        detectBatch: this.batchListReader ?? (batchResearchEnabled() ? (message: string) => readBatchRequest(message, classification.batchItems) : undefined),
        setProposerKind: (kind) => { this.lastProposerKind = kind },
        loop: {
          batchOneLoop: (items: string[]) => this.agentLoop.createBatchOneLoopProposer(items, sessionId, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage),
          flatOneLoop: () => this.agentLoop.createOneLoopProposer(
            sessionId, transcript, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, classification.riskLevel,
            takeProposerNotes, stepInstruction, shareAnswer,
          ),
          newControlState: () => this.agentLoop.createControlPlaneState(),
          runBatch: (items: string[], controlState) => this.agentLoop.runBatchToolLoop(items, sessionId, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, controlState),
          runFlat: (controlState) => this.agentLoop.runToolLoop(sessionId, transcript, userMessage, systemPrompt, options.onToken, options.onToolStep, accumulateUsage, classification.riskLevel, controlState),
        },
        plain: {
          askHypotheses: optInLayerEnabled('semantic_hypotheses', semanticHypothesesEnabled(), optInPlan) && classification.isUnderdetermined === true && !classification.isTrivial,
          proposeHypotheses: () => proposeCompetingExplanations({ request: userMessage, observations: [], beliefs: [] }, this.llmClient, this.model, accumulateUsage),
          hypothesisContext: (hypotheses) => hypothesisContextMessage(renderHypothesisNote(hypotheses).slice(HYPOTHESIS_NOTE_PREFIX.length)),
          // Read via callChat (not callChatSync) so a caller-supplied onToken sees each chunk as it arrives.
          stream: async (system) => {
            let reply = ''
            for await (const token of this.llmClient.callChat([{ role: 'system', content: system }, ...transcript, { role: 'user', content: userMessage }], { model: this.model, onUsage: accumulateUsage })) {
              reply += token
              options.onToken?.(token)
            }
            return reply
          },
        },
        pauseResult: (loopResult) => this.loopPause.buildPauseResult(sessionId, transcriptKey, userMessage, loopResult, classification, undefined, undefined, { onToken: options.onToken, onToolStep: options.onToolStep }),
      })
      if (drafted.done) return finishTurn(drafted.result)
      ctx.askModeEnabled = askModeEnabled
      ctx.draftReply = drafted.state.draftReply
      ctx.sources = drafted.state.sources
      ctx.batchBudgetTrace = drafted.state.batchBudgetTrace
      ctx.steeringAdapter = steeringAdapter
      ctx.oneLoopProposer = drafted.state.oneLoopProposer
      ctx.oneLoopSources = drafted.state.oneLoopSources
      ctx.oneLoopBatchBudget = drafted.state.oneLoopBatchBudget
      if (drafted.state.precomputedHypotheses !== undefined) ctx.precomputedHypotheses = drafted.state.precomputedHypotheses
      return proceedTurn()
    },
    trivial: async (ctx) => {
      const { sessionId, transcriptKey, userMessage, accumulateUsage, classification, draftReply, sources, batchBudgetTrace } = ctx

      // Self-contained factual questions ("what timezone is Tokyo in") skip the harness run entirely — no verification/reviewer pass/checkpoint
      // for this turn. Deliberately conservative: see turn-intent-classifier.ts's isTrivial contract for what disqualifies a turn from this path.
      // Phase D3: requiresApproval is recomputed via turn-policy.ts rather than read directly off classification.requiresApproval.
      return runTrivialStage({
        isTrivial: classification.isTrivial,
        proposerKind: this.lastProposerKind,
        isBatchResearch: batchBudgetTrace !== undefined,
        requiresApproval: evaluateTurnPolicy({ riskHint: classification.riskLevel, isBulkReminderRequest: classification.isBulkReminderRequest }).decision === 'REQUIRE_APPROVAL',
        trace: (event) => this.onTrace?.(event),
        buildTrivial: () => this.responseService.buildTrivialResult({ sessionId, transcriptKey, userMessage, draftReply, classification, sources, batchBudgetTrace, usageTotal: ctx.usage.total(), onUsage: accumulateUsage }),
      })
    },
    tasks: async (ctx) => {
      const { options, sessionId, userMessage, accumulateUsage, classification, planForCancelCheck, planQuestionPlan, setAsidePlan } = ctx

      // Cross-turn goal identity (goal-thread-identity.ts): which goal thread does this full turn belong to? A continuation of an earlier goal
      // brings that thread back into focus; anything else starts its own. Same gate as the Scheduler pass above (the caller passed
      // `steeringChannel`, i.e. goalGraphMode is on), and never for a resumed turn — a staged-action approval, clarification answer or plan
      // decision continues the thread the previous turn already resolved. (`approved` alone is not a resume marker: front ends pass
      // `approved: false` on every ordinary turn, and a message-level approval re-runs a message that never got a thread.) Trivial one-liners
      // returned just above, so they never create a thread or make this call. The automatic audit nudge is not something the user asked: it
      // continues the flagged turn's thread (it used to mint a goal thread named "[automatic reply check] ...").
      const injected = options.__benchmarkInjectedFailure
      const tasks = await runTasksStage({
        isContinuation: options.pendingActionId !== undefined || options.pendingClarificationId !== undefined || options.planApprovalId !== undefined || options.auditRetry === true,
        goalTreeOn: Boolean(options.steeringChannel && this.memory),
        resolveGoalThread: () => resolveTurnGoalThread({
          userMessage,
          sessionId,
          memory: this.memory,
          llmClient: this.llmClient,
          model: this.model,
          onUsage: accumulateUsage,
          fsPersistence: this.session.undoWorkspace(),
        }),
        currentGoalThreadId: ctx.goalThreadId,
        // A compound-looking request decomposes into multiple tasks, and/or an active/matched durable plan drives this turn's task graph
        // instead — see TurnInterpreter.resolveTasks.
        resolveTasks: () => this.turnInterpreter.resolveTasks({ userMessage, sessionId, classification, planForCancelCheck, onUsage: accumulateUsage, planQuestion: planQuestionPlan !== null || setAsidePlan !== null }),
        trace: (event) => this.onTrace?.(event),
        planSetAside: planQuestionPlan !== null || setAsidePlan !== null,
        proposer: ctx.oneLoopProposer,
        // Eval harness only — see benchmark-injected-failure.ts. Wraps the one-loop proposer to force a stall so the Trajectory Supervisor's
        // stall edge is exercised in one turn.
        wrapProposer: injected ? (proposer) => wrapProposerWithInjectedFailure(proposer, injected) : undefined,
      })
      ctx.goalThreadId = tasks.goalThreadId
      if (tasks.planStepDescriptions) ctx.planStepDescriptions = tasks.planStepDescriptions
      ctx.shareAnswerAcrossTasks = tasks.shareAnswerAcrossTasks
      ctx.initialTasks = tasks.initialTasks
      ctx.activePlan = tasks.activePlan
      ctx.oneLoopProposer = tasks.oneLoopProposer
      return proceedTurn()
    },
    harness: async (ctx) => {
      const { options, sessionId, transcriptKey, userMessage, accumulateUsage, goalThreadId, facts, classification, initialTasks, activePlan, planQuestionPlan, setAsidePlan, draftReply, askModeEnabled, optInPlan, oneLoopSources, oneLoopBatchBudget, steeringAdapter, notes } = ctx
      // Shared `harness_stage_ports` part over the turn's reads: what the harness-driven proposer gathered (sources: R3, batch budget: R4) is read
      // back after the run, and each result builder is given those reads, the usage so far and its sink. The fields below are what every result shares.
      const built = { sessionId, transcriptKey, userMessage, draftReply, classification, activePlan, goalThreadId }
      const result = await runHarnessStageWithPorts({
        reads: { sources: ctx.sources, batchBudgetTrace: ctx.batchBudgetTrace, proposedSources: oneLoopSources, proposedBatchBudget: oneLoopBatchBudget },
        run: async (sources) => {
          this.agentLoop.takeModelFailure()
          const outcome = await this.harnessBridge.run({
          sessionId,
          userMessage,
          facts,
          // Phase 4 of the internal plan: the same list recordFacts() (called later, in responseService's build*Result)
          // derives its writes from — computed independently here (both calls are pure given the same sessionId/userMessage/statedFacts) so
          // the harness's World Model sees a same-turn LLM-caught fact immediately instead of only after this turn's post-hoc recordFacts call.
          currentTurnFacts: buildTurnFacts(sessionId, userMessage, classification.statesDurableFacts),
          draftReply,
          classification,
          initialTasks,
          // Null for a plan question: the harness must not execute, pace or check the plan's tasks.
          activePlan: planQuestionPlan || setAsidePlan ? null : activePlan,
          sources,
          onProgress: options.onProgress,
          onUsage: accumulateUsage,
          oneLoopProposer: ctx.oneLoopProposer,
          askModeEnabled,
          // Trajectory Supervisor GATHER_EVIDENCE host (S5). Bound to this turn's read-only tools + risk hint; inert unless
          // resolveSupervisorEnabled() also wires a supervisorDecider (harness-bridge.ts), and then only reached on a real stall edge.
          runInvestigation: resolveSupervisorEnabled()
            ? (req) => this.agentLoop.runSupervisorInvestigation(req, { riskHint: classification.riskLevel })
            : undefined,
          updateChannel: steeringAdapter?.channel,
          precomputedHypotheses: ctx.precomputedHypotheses,
          optInPlan,
          tokensUsed: () => {
            const usageTotal = ctx.usage.total()
            return (usageTotal?.inputTokens ?? 0) + (usageTotal?.outputTokens ?? 0)
          },
          ...notes.callbacks(),
          })
          // A run that gave up because the model service failed is that failure, not a reply: the surface shows it, with Retry.
          const failure = this.agentLoop.takeModelFailure()
          if (failure !== undefined && outcome.status === 'completed' && outcome.layerActivity.some((a) => a.layer === 'recovery' && a.reason === STALLED_RUN_REASON)) throw failure
          return outcome
        },
        usageTotal: () => ctx.usage.total(),
        onUsage: accumulateUsage,
        buildPaused: async (base, outcome) => this.responseService.buildPausedResult({
          ...built, ...base, checkpoint: outcome.checkpoint, lastVerification: outcome.lastVerification, layerActivity: outcome.layerActivity, taskNotes: outcome.taskNotes,
        }),
        buildSuccess: async (base, outcome) => this.responseService.buildSuccessResult({
          ...built, ...base, result: outcome.result, lastVerification: outcome.lastVerification, layerActivity: outcome.layerActivity, taskNotes: outcome.taskNotes,
        }),
        // Only a note no proposer drained needs to reach the user directly.
        undrainedReview: () => (notes.hasUndrainedReview() ? reviewNoticeText(notes.reviewReasons) : undefined),
        withReviewNotice: (built, reviewNotice) => ({ ...built, reviewNotice }),
        askModeEnabled,
        // Q2 — a populated `blocker.questions` (Q0) with the effective askMode enabled promotes to needs_clarification instead of the terminal
        // escalated/reply:null path; flag-off or no `questions` at all falls straight through to buildEscalatedResult, byte-identical to pre-Q2.
        stageQuestions: (err) => this.askClarification.stageAndRespond({
          sessionId, transcriptKey, userMessage, questions: err.blocker.questions ?? [], classification, activePlan, facts, draftReply,
        }),
        escalated: (err) => this.responseService.buildEscalatedResult({ sessionId, transcriptKey, userMessage, err, classification }),
        // R3 of the internal plan: the harness-driven proposer's counterpart to the flag-OFF needs_approval/escalated branches of the draft
        // stage — execute.ts rethrows a HarnessPauseSignal (which OneLoopPause implements) unexamined, so it propagates out of
        // harnessBridge.run() as a thrown error rather than a `{ status: 'paused' }` outcome.
        asLoopStop: (err) => (err instanceof OneLoopPause ? err : undefined),
        // The turn stops here for a staged write/command: put the request's tasks on its goal thread now, or Goals says "no tasks yet".
        beforeStopResult: () => this.responseService.syncGoalThread(sessionId, goalThreadId, initialTasks, accumulateUsage),
        // P10: activePlan/err.currentTaskId give buildToolLoopPauseResult what it needs for the INV-36 trust check — this is the only call
        // site with a real answer for "which task was RUNNING".
        stopResult: (err) => this.loopPause.buildPauseResult(sessionId, transcriptKey, userMessage, err.result, classification, activePlan, err.currentTaskId, { onToken: options.onToken, onToolStep: options.onToolStep }),
        // R4: whatever the steering channel never got around to classifying this turn goes back onto the caller's own channel, never dropped.
        cleanup: () => returnUnconsumedSteering(steeringAdapter, options.steeringChannel),
      })
      return finishTurn(result)
    },
    }
  }
}
