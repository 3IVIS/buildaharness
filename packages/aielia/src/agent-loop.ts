import { WebGate, WEB_NEEDS_APPROVAL_REASON, webApprovalReason } from './web-gate.js'
import type { PendingActionRecord } from './file-tools.js'
import { parseAttachedMessage } from './attachments.js'
import { reminderApprovalReason } from './reminder-tools.js'
import { stagePendingAction } from './file-tools.js'
import { reminderFields, type FsBackend } from '@buildaharness/runtime'
import { deriveConsequentialTools } from '@buildaharness/harness'
import type { ReminderAllowance } from './planned-actions.js'
import { TOOL_EFFECT_CLASS } from './tool-effect-class.js'
import { callServer, externalApprovalReason, externalDefinition, offeredTools, stageExternalCall, type ExternalToolsContext, type OfferedTool } from './external-tools.js'
import { containsActionRecord, stripActionRecord } from './action-record.js'
import {
  type ToolExecutorContext,
  type HarnessPauseSignal,
  type InvestigationRequestData,
  type InvestigationFinding,
} from '@buildaharness/harness'
import type {
  MemoryAdapter,
  ILLMClient,
  ChatMessage,
  ToolCallResult,
  TokenUsage,
  ToolDefinition,
  ReminderStore,
} from '@buildaharness/runtime'
import { needsConnection } from '@buildaharness/runtime'
import {
  wrapUntrusted, withInjectionWarning, createToolRegistry, stageProposedCalls, adoptStagedCall, describeStagedResult, type StagedReasons,
  stepToolLoop, runToolIterations as runSharedToolIterations, withFallbackReply as withSharedFallbackReply, persistPausedLoop as persistSharedPausedLoop,
  EMPTY_REPLY_NUDGE, type ToolLoopStepPorts, type StageOutcome,
  resolveRemainingBatchItems as resolveRemainingItems, synthesizeBatchReply as synthesizeReply, runInvestigation,
  createFlatProposer, createBatchProposer, tracedToolPolicy,
  toolsFromGroups, startLoopMessages, recoveryIterationBudget, runFlatToolLoop, resumeFlatToolLoop, toolOutcomeRecord, createToolStepWiring, createBackendToolOptions,
  resolveBatchItemLoop, runBatchLoop, createSourceExcerpts, createSourceWeigher, createBatchConfirmation, createLoopNoteMessages,
  shellApprovalReason as sharedShellApprovalReason, unreadWriteRefusal,
  type GenericBatchItemResolution, type BatchBudgetTrace,
} from '@buildaharness/runtime'
import type { AssistantSource } from './assistant-source.js'
import type { DebugLogEntry } from './debug-log.js'
import type { TraceEvent } from './trace-events.js'
import type { TurnIntentClassification, RiskLevel } from './turn-intent-classifier.js'
import { evaluateToolPolicy, isDeclaredTool } from './tool-policy.js'
import { createTurnControlPlaneState, recordToolOutcome, controlStateToolPolicyEnabled, type TurnControlPlaneState } from './tool-control-plane.js'
import { classifyToolYield } from './tool-yield-classifier.js'
import { FILE_TOOLS, executeFileTool, readCurrentFileContent, workspaceRelative, ToolNotFoundError, type FileToolsContext } from './file-tools.js'
import { formatWriteDiff } from './diff-format.js'
import { WEB_TOOLS, executeWebTool, type WebToolsContext } from './web-tools.js'
import { SHELL_TOOLS, executeShellTool, commandMayLeaveWorkspace, type ShellToolsContext } from './shell-tools.js'
import { ACTION_TOOLS, executeActionTool, type ActionToolsContext } from './action-tools.js'
import { formatEmailApprovalReason } from './email.js'
import { reminderToolsWithClock } from '@buildaharness/runtime'
import { REMINDER_TOOLS, executeReminderTool } from './reminder-tools.js'
import { RECALL_TOOLS, executeRecallTool, recallToolEnabled, type DigestReader } from './recall-tool.js'

/** How much of each tool result is kept on its AssistantSource for the answer-claim grounding check. */
const GROUNDING_EXCERPT_CHARS = 6000

// Which tool results are sources and how each is quoted: Aielia's rules and source shape, the lookup is the shared source_weighing part.
const sourceExcerpts = createSourceExcerpts<AssistantSource>({
  rules: [
    { tools: ['read_file', 'list_directory'], key: (input) => String(input.path) },
    { tools: ['web_search', 'fetch_url'], key: (input) => String(input.query ?? input.url) },
  ],
  excerptChars: GROUNDING_EXCERPT_CHARS,
  make: (tool, path, excerpt) => ({ tool: tool as AssistantSource['tool'], path, excerpt }),
})

// The words of the notes put in front of the model; the layout under each header is the shared loop_notes part.
const noteMessages = createLoopNoteMessages({
  review: { header: '[a pre-check found the request above may conflict with something the user told you earlier — say so plainly in your answer (flag it, or ask how to proceed) rather than silently going along with it]' },
  recovery: { header: '[the previous attempt just failed]' },
  steering: { header: '[the user sent the following while you were working on the request above — apply it to your answer]' },
  investigation: { header: '[trajectory-supervisor investigation findings — read-only evidence gathered because the run had stalled]', layout: 'paragraphs' },
})
import { detectInjectionLikelyWithLLM } from './trust-tagging.js'
import { summarizeToolStep, type AssistantToolStep } from './tool-step.js'
import { REVIEW_NOTE_PREFIX } from './review-checker.js'
import { optInLayerEnabled, type EscalationPlan } from './layer-policy-wiring.js'
import { sourceReliabilityEnabled, assessSourceReliability, recordSourceAssessments, renderSourceNote, type SourceAssessment, type SourceWeighing } from './source-reliability.js'
import { RECOVERY_NOTE_PREFIX } from './recovery-note.js'
import { HYPOTHESIS_NOTE_PREFIX, hypothesisContextMessage } from './semantic-hypotheses.js'
import { REVISION_NOTE_PREFIX, revisionContextMessage } from './reviewer-revision.js'

export type ToolLoopResult =
  | { kind: 'final'; content: string; sources: AssistantSource[]; batchBudget?: BatchBudgetTrace }
  | { kind: 'needs_approval'; reason: string; pendingActionId: string; pendingActionKind: 'write' | 'shell' | 'email' | 'batch' | 'external' | 'reminder' | 'web'; resume?: StagedCallResume }
  | { kind: 'escalated'; reason: string }

/**
 * Set on a needs_approval result when the pause came from a tool call this loop dispatched itself
 * (a proxy-backend `write_file`/`run_shell_command`/`send_email` call): the exact call the model
 * made, so the loop can be continued once the staged action resolves instead of ending the turn.
 * Absent for a pause whose call lives inside a backend's own agentic loop (claude-cli's
 * `__staged_action`) — there is no message history to continue from.
 */
export interface StagedCallResume {
  toolCall: ToolCallResult
  assistantContent: string
}

/**
 * Persisted under `loop-pending:<pendingActionId>` while a flat tool loop waits on an approval, so
 * an approved action's result can be folded back into the same conversation (see
 * AgentLoop.resumeToolLoop). `messages` is everything sent to the model so far, system prompt
 * included, *excluding* the assistant message holding the staged call (rebuilt on resume).
 */
export interface ToolLoopPendingState {
  /** The turn had read outside content when it paused (see AgentLoop.outsideRead). */
  outsideRead?: boolean
  sessionId: string
  userMessage: string
  riskHint: TurnIntentClassification['riskLevel']
  messages: ChatMessage[]
  sources: AssistantSource[]
  iterationsUsed: number
  toolCall: ToolCallResult
  assistantContent: string
  /** Approved actions already carried out earlier in this same turn (see describeAppliedAction) — recorded in the transcript with the turn's final reply so later turns know what was done. */
  actions?: string[]
}

/** For a reply that held only a line shaped like the system's action record: the actions it listed were not run, so unlike the blank-reply nudge this one sends the model back to its tools. */
export const RECORD_ONLY_REPLY_NUDGE =
  'Your last reply held only a line shaped like the system\'s action record, no answer, and the system ran nothing it listed. Do what the user asked now with your tools if it is still wanted, then reply in plain text with what you did and found. Never write a "Recorded by the system" line yourself.'

// The generic nudges, the reply fallback and the leaked-tool-call guard live in the shared tool_loop part (runtime); re-exported so callers keep their import.
export { EMPTY_REPLY_NUDGE, OUT_OF_STEPS_NUDGE, withUserMessage, fallbackFinalReply, looksLikeUnparsedToolCall } from '@buildaharness/runtime'

export const toolLoopPendingKey = (pendingActionId: string): string => `loop-pending:${pendingActionId}`

/**
 * R2 of the internal plan: thrown by a harness-driven proposer
 * (createHarnessProposer, below) when runToolIterationStep produces a 'needs_approval' or
 * 'escalated' ToolLoopResult — the harness's own execute() rethrows anything satisfying
 * isHarnessPauseSignal unexamined (no SYSTEM_ERROR evidence, no task-FAILED transition), so this
 * is never misclassified as a tool failure. Carries the original ToolLoopResult so the eventual
 * catcher (assistant.ts's runTurn, alongside its existing `catch (err) { if (err instanceof
 * EscalationHalt) ... }` branch — see R3) can build the exact same needs_approval/escalated
 * AssistantTurnResult it already builds from a flag-OFF ToolLoopResult, without re-deriving it.
 */
export class OneLoopPause extends Error implements HarnessPauseSignal {
  readonly __harnessPause = true as const
  constructor(
    readonly result: Extract<ToolLoopResult, { kind: 'needs_approval' | 'escalated' }>,
    /**
     * P10 of the internal plan: the plan task (if any) that was RUNNING
     * — i.e. whichever task `execute()` was calling this proposer for — when `result` was
     * produced, threaded from `ToolExecutorContext.currentTaskId`. Lets the catcher
     * (assistant.ts's `buildToolLoopPauseResult`) check INV-36's trust condition without
     * re-deriving "which task was this" from anything else. `undefined` for the batch proposer's
     * own confirmation-gate throw (not a write/shell/email action, so trust mode never applies to
     * it) and for any pre-P10 construction.
     */
    readonly currentTaskId?: string,
  ) {
    super(result.reason)
    this.name = 'OneLoopPause'
  }
}

// Batch-research budget arithmetic, the trace and the investigation walk live in the shared tool_batch part (runtime); re-exported so callers keep their import.
export { trimmedAverage, nextItemBudget, buildBatchBudgetTrace, type BatchBudgetState, type BatchBudgetTrace } from '@buildaharness/runtime'

/** One batch item's outcome from its own per-item sub-loop (see resolveBatchItem), with this app's source type. */
export type BatchItemResolution = GenericBatchItemResolution<AssistantSource>

/**
 * Persisted across the confirmation round trip (see runBatchToolLoop's confirmation gate and
 * ActionApprovalService.resolvePendingBatchConfirmation) so approving resumes with the probe
 * items' real results intact instead of re-probing them, and declining can still return those
 * real results instead of discarding them.
 */
export interface BatchPendingState {
  userMessage: string
  systemPrompt: string
  sessionId: string
  probedResults: BatchItemResolution[]
  remainingItems: string[]
  /** The projection computed at the confirmation gate — carried across the round trip so the
   * resume/decline paths can report the same number in the batch trace instead of re-deriving
   * it (or leaving it absent) after the fact. */
  projectedTotal: number
}

/**
 * Builds the shell approval prompt text shared by both the claude-cli backend's `__staged_action`
 * path and the proxy backend's direct executeShellTool path — one function, so the
 * commandMayLeaveWorkspace heads-up applies identically regardless of backend. See
 * commandMayLeaveWorkspace's doc comment (shell-tools.ts) for exactly what it does and doesn't
 * catch.
 */
export function shellApprovalReason(command: string, cwd: string): string {
  return sharedShellApprovalReason(command, cwd, commandMayLeaveWorkspace(command))
}

/**
 * Bounded ReAct loop plus the batch-research sub-loop — the "actually call the model and its
 * tools" half of PersonalAssistant, split out in Phase 4d of the architecture remediation plan.
 * Owns tool-control-plane enforcement (checkToolPolicy, below) as part of the same loop it gates,
 * per Phase 4's design: a deterministic, harness-state-informed check before each call executes,
 * not just advisory classification checked after the fact.
 */
/** See createOneLoopProposer's maxIterations doc comment. */
const RECOVERY_HEADROOM = 4

/** A search or fetch waiting for a yes, kept under `web-pending:<id>`. */
export type PendingWebRecord = Extract<PendingActionRecord, { kind: 'web' }>
export const webPendingKey = (id: string): string => `web-pending:${id}`

const OUTSIDE_TOOLS: ReadonlySet<string> = new Set(['read_file', 'list_directory', 'web_search', 'fetch_url', 'run_shell_command', 'recall_memory'])
/** Whether what a tool hands back is private material a web request could carry out: file contents, command, outside tool and mail output. */
const bringsPrivateContent = (tool: string): boolean => tool === 'read_file' || tool === 'run_shell_command' || tool.startsWith('ext_') || tool.startsWith('mail_')
/** Whether what a tool hands back can hold text somebody else wrote (files, pages, command output, outside servers, mail). */
const bringsOutsideContent = (tool: string): boolean => OUTSIDE_TOOLS.has(tool) || tool.startsWith('ext_') || tool.startsWith('mail_')

const REMINDER_AFTER_OUTSIDE_REASON =
  'This turn read content from outside, so a reminder needs the person\'s yes. Call create_reminder again on its own so they can be asked; ' +
  'if it is refused again, tell them it was not set and that they can ask for it in a new message.'

/** The model service refusing or not answering (a key, a limit, a server, the network), not something a step of the run did. */
const isModelServiceError = (err: unknown): boolean => typeof (err as { cause?: { status?: unknown } } | null)?.cause?.status === 'number' || needsConnection(err)

export class AgentLoop {
  private modelFailure: unknown

  /** The error of the harness-driven proposer's last model call, when the service itself failed and no later call got through; read once. */
  takeModelFailure(): unknown {
    const failure = this.modelFailure
    this.modelFailure = undefined
    return failure
  }

  constructor(
    private readonly memory: MemoryAdapter,
    private readonly llmClient: ILLMClient,
    private readonly model: () => string | undefined,
    private readonly fileTools: FileToolsContext | undefined,
    private readonly webTools: WebToolsContext | undefined,
    private readonly shellTools: ShellToolsContext | undefined,
    private readonly actionTools: ActionToolsContext | undefined,
    private readonly reminderStore: ReminderStore,
    private readonly maxSteps: number,
    private readonly onTrace: ((event: TraceEvent) => void) | undefined,
    private readonly onDebugLog: ((entry: DebugLogEntry) => void) | undefined,
  ) {}

  /**
   * Phase 4c: builds one fresh, turn-scoped live ControlState (tool-control-plane.ts), seeded
   * with the same tool-name list runToolLoop/resolveBatchItem already build internally — kept
   * here rather than in the sequencer (assistant.ts) so the caller never needs to re-import
   * FILE_TOOLS/WEB_TOOLS/SHELL_TOOLS/REMINDER_TOOLS just to construct this; AgentLoop already
   * privately owns which tools are configured. Call once per turn (when a tool loop will run)
   * and thread the result through runToolLoop/runBatchToolLoop so it's shared across every tool
   * call the turn makes, including across batch items.
   */
  createControlPlaneState(): TurnControlPlaneState {
    const toolNames = this.configuredTools().map((tool) => tool.name)
    // AUDIT_CONTROL_STATE_TOOL_POLICY (feature-value audit, eval-only): the one read site.
    return createTurnControlPlaneState(toolNames, { pinNormal: !controlStateToolPolicyEnabled() })
  }

  /**
   * R2 of the internal plan: builds the real toolExecutors['default']
   * entry HarnessBridge.run() swaps in when the one-loop flag is enabled — a proposer that calls
   * runToolIterationStep once per driveMainLoop iteration and translates its discriminated result
   * into the primitives D0/D1 already built: a plain return (status 'continue', no output yet) for
   * `{ done: false }`, the final answer text for a `{ done: true, result: { kind: 'final' } }`
   * step, or a thrown OneLoopPause for `needs_approval`/`escalated` — never a thrown plain Error,
   * so execute() never misclassifies this as a tool failure.
   *
   * Control-plane state: the proposer holds one real, turn-scoped `TurnControlPlaneState`
   * (`createControlPlaneState`, the exact object the flag-OFF flat path threads through
   * `runToolLoop`) for its whole lifetime — so `runToolIterationStep`'s `recordToolOutcome` has
   * real evidence/worldModel/diagnostics/failureDiagnostics stores to write each dispatched call's
   * outcome into, and same-turn tool-failure-pattern gating behaves identically to flag-OFF. On
   * top of that, the harness's own live per-iteration `toolCtx.controlState` is pinned onto that
   * state at the start of every iteration as the gate's floor (D2's "one composition, not two"
   * intent): a harness DENY / HUMAN_REQUIRED escalation is honored by `checkToolPolicy` before the
   * iteration's first call executes. `recordToolOutcome` re-resolves `.controlState` from the
   * turn-local stores after each recorded outcome — that only ever escalates further (8+ same-turn
   * failures) and `evaluateToolPolicy` ignores `execution_mode`, so it never downgrades a harness
   * escalation that would have mattered.
   */
  createHarnessProposer(input: {
    messages: ChatMessage[]
    tools: ToolDefinition[]
    sessionId: string
    userMessage: string
    maxIterations: number
    sources: AssistantSource[]
    onToken?: (token: string) => void
    onToolStep?: (step: AssistantToolStep) => void
    onUsage?: (usage: TokenUsage) => void
    riskHint?: TurnIntentClassification['riskLevel']
    /**
     * Mid-turn steering (goalGraphMode): messages the user sent while this turn runs that the
     * scope×urgency classifier judged apply to the answer being produced right now. Called once
     * per iteration, immediately before the LLM call; anything returned is spliced in as a user
     * turn so the model itself applies it — no lexical matching, unlike the harness's
     * caller-constraint output contract.
     */
    takeSteeringNotes?: () => string[]
    /**
     * Plan steps: the instruction to give the model when the harness starts working on `taskId`, or
     * undefined for a task that is just "answer the user's message" (every ordinary turn). Sent once per
     * task; the step's final answer is then kept in the conversation so a later step can build on it.
     */
    stepInstruction?: (taskId: string) => string | undefined
    /**
     * True while the harness is running several subtasks that all stand for ONE answer to the user's
     * message (an ordinary decomposed turn, not a plan). The first subtask to finish produces the answer;
     * the rest reuse it instead of asking the model the same question again. A task the harness runs a
     * second time (a retry after a rejection) gets a fresh call, never the answer that was rejected.
     */
    shareAnswer?: () => boolean
  }): (toolCtx: ToolExecutorContext) => Promise<unknown> {
    // One real, turn-scoped live ControlState for the whole proposer (= the whole turn) — see this
    // method's doc comment. recordToolOutcome dereferences state.evidenceStore, so this must be a
    // real createControlPlaneState() object, never a synthetic { controlState }-only wrapper.
    const controlPlaneState = this.createControlPlaneState()
    // AUDIT_SEMANTIC_SOURCE_RELIABILITY: the single read site. The sources are weighed at most once per
    // turn, and an answer that did not weigh them is revised at most once.
    const weighSources = optInLayerEnabled('source_reliability', sourceReliabilityEnabled(), this.optInPlan)
    // The loop of the proposer (iteration budget, shared answer, step instructions, notes, control-state fold, pause) is the
    // shared harness_proposer part; the tool step, the wording of every note, source weighing and the pause error stay here.
    return createFlatProposer<ToolLoopResult>({
      messages: input.messages,
      maxIterations: input.maxIterations,
      controlPlane: controlPlaneState,
      step: async (dispatched) => {
        try {
          const done = await this.runToolIterationStep(
            input.messages, input.tools, input.sessionId, input.userMessage, input.sources, dispatched,
            input.onToken, input.onToolStep, input.onUsage, undefined, input.riskHint ?? 'LOW', controlPlaneState,
          )
          this.modelFailure = undefined
          return done
        } catch (err) {
          this.modelFailure = isModelServiceError(err) ? err : undefined
          throw err
        }
      },
      fallback: (result) => this.withFallbackReply(result, undefined, input.onToken),
      notes: {
        review: { prefix: REVIEW_NOTE_PREFIX, message: noteMessages.review },
        recovery: { prefix: RECOVERY_NOTE_PREFIX, message: noteMessages.recovery },
        hypothesis: { prefix: HYPOTHESIS_NOTE_PREFIX, message: hypothesisContextMessage },
        revision: { prefix: REVISION_NOTE_PREFIX, message: revisionContextMessage },
        steering: noteMessages.steering,
        investigation: noteMessages.investigation,
      },
      takeSteeringNotes: input.takeSteeringNotes,
      stepInstruction: input.stepInstruction,
      shareAnswer: input.shareAnswer,
      // Under claude-cli the tool loop runs inside the subprocess, so no source note can be spliced in before the answer exists; the
      // sources are weighed after it instead (once per turn), and an answer that leaned on a less reliable one is asked for again once
      // with the assessment in front of the model. Both evidence stores carry the judgment: the harness's (what answerClaim reads) and
      // this turn's own (what the tool-control plane reasons over). The once-per-turn gate and the recording are the shared source_weighing part.
      weighAnswer: weighSources
        ? createSourceWeigher<SourceAssessment, SourceWeighing, ToolExecutorContext>({
            assess: (content) => assessSourceReliability(
              { question: input.userMessage, sources: input.sources, reply: content },
              this.llmClient, this.model(), input.onUsage,
            ),
            record: (store, assessments) => recordSourceAssessments(store as Parameters<typeof recordSourceAssessments>[0], assessments),
            turnStore: controlPlaneState.evidenceStore,
            harnessStore: (toolCtx: ToolExecutorContext) => (typeof toolCtx.evidenceStore?.addObservation === 'function' ? toolCtx.evidenceStore : undefined),
            render: renderSourceNote,
          })
        : undefined,
      // Same persistence the flat loop does (see persistPausedLoop).
      persistPause: (result, iteration) => this.persistPausedLoop(result, {
        sessionId: input.sessionId, userMessage: input.userMessage, riskHint: input.riskHint ?? 'LOW',
        messages: input.messages, sources: input.sources, iterationsUsed: iteration,
      }),
      pauseError: (paused, taskId) => new OneLoopPause(paused as Extract<ToolLoopResult, { kind: 'needs_approval' | 'escalated' }>, taskId),
    })
  }

  /**
   * R3 of the internal plan: the wiring-level counterpart to
   * `createHarnessProposer` above — builds the same `messages`/`tools` shape `runToolLoop` builds
   * (system prompt + transcript + user message; whichever of FILE_TOOLS/WEB_TOOLS/SHELL_TOOLS/
   * ACTION_TOOLS/REMINDER_TOOLS are configured) so `assistant.ts`'s `runTurn` doesn't need to
   * duplicate that list-building just to wire the flag-ON path, and caps iterations at
   * `this.maxSteps` — the same cap `runToolLoop` applies — rather than something the caller has to
   * choose. Returns the mutable `sources` array threaded into the proposer so the caller can read
   * back whatever got pushed to it once the harness run using this proposer has finished (mirrors
   * `ToolLoopResult`'s `sources` field on the flag-OFF path).
   */
  createOneLoopProposer(
    sessionId: string,
    transcript: ChatMessage[],
    userMessage: string,
    systemPrompt: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    riskHint: TurnIntentClassification['riskLevel'] = 'LOW',
    takeSteeringNotes?: () => string[],
    stepInstruction?: (taskId: string) => string | undefined,
    shareAnswer?: () => boolean,
  ): { proposer: (toolCtx: ToolExecutorContext) => Promise<unknown>; sources: AssistantSource[] } {
    const tools = this.configuredTools()
    const messages = startLoopMessages(systemPrompt, transcript, userMessage)
    const sources: AssistantSource[] = []
    const proposer = this.createHarnessProposer({
      messages, tools, sessionId, userMessage,
      // Per-attempt budget, smaller than the harness's own outer step ceiling
      // (harness-bridge.ts's max_steps) on purpose — see rollback-replan.ts's
      // requeueLeafOnLocal/failureModeSwitch. A normal turn (1-4 tool calls) never gets close,
      // so this changes nothing for the common case; it exists to give a genuinely stuck
      // attempt real headroom under the outer ceiling for one recovery-driven retry.
      //
      // Reserves a fixed RECOVERY_HEADROOM (not a fraction of this.maxSteps): tool-control-
      // plane.ts's own same-turn DENY (repeated same-tool failures within ~9-10 calls, an
      // independently-tuned fixed-count threshold, not scaled to maxSteps) must get a genuine
      // chance to fire first — a fractional split (half of maxSteps=15 -> 8) sat BELOW that
      // threshold and silently preempted it before it ever ran. A fixed, small reservation
      // stays out of that mechanism's way for any maxSteps large enough for it to matter, at
      // the cost of a genuinely small maxSteps (e.g. 6) leaving little room for either.
      maxIterations: recoveryIterationBudget(this.maxSteps, RECOVERY_HEADROOM),
      sources, onToken, onToolStep, onUsage, riskHint, takeSteeringNotes, stepInstruction, shareAnswer,
    })
    return { proposer, sources }
  }

  /**
   * R4 of the internal plan: the batch-research counterpart to
   * `createOneLoopProposer` above — routes `runBatchToolLoop`'s probe → calibrate → confirm-gate
   * → resolve-remaining → synthesize sequence through the same harness-driven proposer mechanism,
   * instead of batch research remaining a second code path that (per R3) never reached the
   * harness regardless of the flag. Reuses `resolveBatchItem`/`resolveRemainingBatchItems`/
   * `synthesizeBatchReply` verbatim — the exact same methods the flag-OFF path calls — so the
   * dead-end window (local `toolYields`, scoped inside `resolveBatchItem`) and the calibrated
   * per-item budget (`resolveRemainingBatchItems`'s own `Budget`/`nextItemBudget` logic) keep
   * bounding a hard item's spend identically; nothing here reimplements that math.
   *
   * The closure advances through three phases, one per `driveMainLoop` iteration (i.e. one
   * `__harnessExecutionStatus: 'continue'` per phase transition) rather than one per underlying
   * tool call the way the flat proposer does: 'probe' (resolve every probe item, calibrate, and
   * either throw a `needs_approval` OneLoopPause — mirroring `runBatchToolLoop`'s own confirmation
   * gate, including persisting the same `BatchPendingState` so the existing, flag-independent
   * `resolvePendingBatchConfirmation` resume path needs no changes — or fall through), 'resolve'
   * (resolve every remaining item in one `resolveRemainingBatchItems` call), and 'synthesize'
   * (stream the final reply via `synthesizeBatchReply`, preserving its existing token-by-token
   * `onToken` semantics, then return `'complete'`). This is coarser-grained resumability than the
   * flat proposer's per-tool-call steps — a deliberate scope decision (see this phase's
   * implementation note) rather than reimplementing `resolveRemainingBatchItems`'s calibration
   * loop one item at a time just to get finer-grained checkpoints.
   */
  createBatchOneLoopProposer(
    items: string[],
    sessionId: string,
    userMessage: string,
    systemPrompt: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
  ): {
    proposer: (toolCtx: ToolExecutorContext) => Promise<unknown>
    sources: AssistantSource[]
    getBatchBudget: () => BatchBudgetTrace | undefined
  } {
    // One real, turn-scoped live ControlState shared across every batch item — the same object the
    // flag-OFF runBatchToolLoop path threads through resolveBatchItem / resolveRemainingBatchItems
    // (createControlPlaneState). It must be a real createControlPlaneState() object, not a
    // synthetic { controlState } wrapper: resolveBatchItem's shared runToolIterationStep calls
    // recordToolOutcome unconditionally when a controlPlaneState is passed, and recordToolOutcome
    // dereferences state.evidenceStore. Batch items don't pin toolCtx.controlState in the way the
    // flat proposer does — they already cleared the message-level approval gate, and the flag-OFF
    // batch path gates on this turn-scoped state alone too.
    const controlPlaneState = this.createControlPlaneState()
    // The phases (probe, calibrate, confirm, resolve, synthesize) are the shared harness_proposer part; the sub-loops, the
    // reply and the stored confirmation (read by the flag-independent resolvePendingBatchConfirmation) stay here.
    return createBatchProposer<AssistantSource, BatchItemResolution>({
      items,
      userMessage,
      resolveItem: (item, budget, allItems) => this.resolveBatchItem(item, budget, allItems, systemPrompt, sessionId, onToolStep, onUsage, controlPlaneState),
      resolveRemaining: (probed, remaining) => this.resolveRemainingBatchItems(probed, remaining, systemPrompt, sessionId, onToolStep, onUsage, controlPlaneState),
      synthesize: (resolutions, notAttempted) => this.synthesizeBatchReply(userMessage, systemPrompt, resolutions, notAttempted, onToken, onUsage),
      storeConfirmation: (gate) => this.batchConfirmation().save({ userMessage, systemPrompt, sessionId }, gate),
      confirmationError: ({ reason, pendingActionId }) => new OneLoopPause({ kind: 'needs_approval', reason, pendingActionId, pendingActionKind: 'batch' }),
    })
  }

  /**
   * Phase 4/4c: the deterministic, harness-state-informed authority for whether `toolName` may
   * proceed — see tool-policy.ts. `controlState` is the live, per-turn ControlState built by
   * tool-control-plane.ts and threaded down from runTurn (see createTurnControlPlaneState);
   * `undefined` at the very first tool call of a turn (nothing recorded yet — the pre-evidence
   * baseline tool-policy.ts's own doc comment describes) or for a caller that never wired one in.
   */
  private checkToolPolicy(
    toolName: string,
    riskHint: TurnIntentClassification['riskLevel'],
    controlState?: TurnControlPlaneState['controlState'],
    sessionId?: string,
    input?: Record<string, unknown>,
  ): ReturnType<typeof evaluateToolPolicy> {
    const asked = toolName
    if (this.changesInAnswerOnly(toolName)) return { decision: 'DENY', reason: 'The person chose "Just answer", so nothing is changed now.' }
    // A tool the person marked as only reading is judged as fetching a page is: outbound, reads only, and still refused when the turn denies actions.
    if (this.external(toolName)?.tool.auto) toolName = 'fetch_url'
    const policy = tracedToolPolicy<ReturnType<typeof evaluateToolPolicy>, TraceEvent>(
      evaluateToolPolicy as (i: { toolName: string; riskHint: string; controlState?: TurnControlPlaneState['controlState'] }) => ReturnType<typeof evaluateToolPolicy>,
      this.onTrace,
      (tool, r) => ({ kind: 'tool_policy_decision', tool, decision: r.decision, reason: r.reason }),
    )(toolName, riskHint, controlState)
    if (policy.decision === 'ALLOW' && sessionId !== undefined && input !== undefined && this.webNeedsApproval(sessionId, asked, input)) {
      // As with a reminder: normally staged before it gets here (stageCalls).
      this.onTrace?.({ kind: 'tool_policy_decision', tool: asked, decision: 'DENY', reason: WEB_NEEDS_APPROVAL_REASON })
      return { decision: 'DENY', reason: WEB_NEEDS_APPROVAL_REASON }
    }
    if (policy.decision === 'ALLOW' && toolName === 'create_reminder' && sessionId !== undefined && this.outsideRead.has(sessionId)) {
      // Normally staged for a yes before it gets here (stageCalls); this covers a backend that runs tools itself, no workspace to
      // stage in, and a reminder proposed in the same reply as the read.
      this.onTrace?.({ kind: 'tool_policy_decision', tool: toolName, decision: 'DENY', reason: REMINDER_AFTER_OUTSIDE_REASON })
      return { decision: 'DENY', reason: REMINDER_AFTER_OUTSIDE_REASON }
    }
    const allowance = this.reminderAllowance
    if (policy.decision !== 'ALLOW' || toolName !== 'create_reminder' || !allowance) return policy
    // Taken before the call runs (claude-cli runs it out of sight); a failed call gives it back in noteToolAction.
    if (allowance.left > 0) {
      allowance.left--
      return policy
    }
    allowance.exceeded = true
    const reason = 'This reminder is not on the list the person approved. Do not try again: tell them it was not set and ask whether they want it.'
    this.onTrace?.({ kind: 'tool_policy_decision', tool: toolName, decision: 'DENY', reason })
    return { decision: 'DENY', reason }
  }

  /**
   * Bounded ReAct loop: calls callChatStructured with whichever of file/web/shell/reminder
   * tools are configured, executing real (non-mutating) tool calls and looping, until
   * either a final text reply comes back, a write_file/run_shell_command call needs
   * staging + approval, or the iteration cap is hit. Only ever invoked when `fileTools`,
   * `webTools`, or `shellTools` is configured (reminder tools ride along whenever any of
   * those does, since `reminderStore` always exists).
   */
  async runToolLoop(
    sessionId: string,
    transcript: ChatMessage[],
    userMessage: string,
    systemPrompt: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    riskHint: TurnIntentClassification['riskLevel'] = 'LOW',
    controlPlaneState?: TurnControlPlaneState,
  ): Promise<ToolLoopResult> {
    const tools = this.configuredTools()
    // The shape (build the conversation, iterate, keep a pause) is the shared tool_loop part.
    return runFlatToolLoop<AssistantSource, Extract<ToolLoopResult, { kind: 'needs_approval' }>, ToolLoopResult>({
      systemPrompt, transcript, userMessage, maxSteps: this.maxSteps,
      iterate: (messages, maxIterations) => this.runToolIterations(messages, maxIterations, tools, sessionId, userMessage, onToken, onToolStep, onUsage, undefined, riskHint, controlPlaneState),
      persist: ({ result, messages, sources, iterationsUsed }) => this.persistPausedLoop(result as ToolLoopResult, { sessionId, userMessage, riskHint, messages, sources, iterationsUsed }),
    })
  }

  /** Replaces an empty final answer (the model returned nothing twice) with fallbackFinalReply, shown through onToken like any answer. */
  private withFallbackReply(result: ToolLoopResult, actions: string[] | undefined, onToken?: (token: string) => void): ToolLoopResult {
    return withSharedFallbackReply(result, actions, onToken)
  }

  /** Set by a host that shows due reminders: the reminder tool then takes a time (see `reminderToolsWithClock`). */
  reminderClock?: () => Date

  /** The tools offered to the model: each group of tools when its context is configured (reminders always), the recall tool when enabled. */
  private configuredTools(): ToolDefinition[] {
    const tools = toolsFromGroups<ToolDefinition>([
      [!!this.fileTools, FILE_TOOLS],
      [!!this.webTools, WEB_TOOLS],
      [!!this.shellTools, SHELL_TOOLS],
      [!!this.actionTools, ACTION_TOOLS],
      [true, this.reminderClock ? reminderToolsWithClock(this.reminderClock()) : REMINDER_TOOLS],
      [true, this.recallTools()],
      [!!this.externalTools, offeredTools(this.externalTools).map(externalDefinition)],
    ])
    return tools.filter((t) => (!this.toolAllowList || this.toolAllowList.includes(t.name)) && !this.changesInAnswerOnly(t.name))
  }

  /**
   * When the flat loop pauses on a staged call it dispatched itself, saves what is needed to keep
   * going after the approval (see ToolLoopPendingState) and strips the in-memory `resume` handle
   * from the result the caller sees. Any other result is returned untouched.
   */
  private async persistPausedLoop(
    result: ToolLoopResult,
    ctx: { sessionId: string; userMessage: string; riskHint: TurnIntentClassification['riskLevel']; messages: ChatMessage[]; sources: AssistantSource[]; iterationsUsed: number; actions?: string[] },
  ): Promise<ToolLoopResult> {
    return persistSharedPausedLoop(result as Extract<ToolLoopResult, { kind: 'needs_approval' }>, {
      store: this.memory,
      key: toolLoopPendingKey,
      state: (resume: StagedCallResume): ToolLoopPendingState => ({
        sessionId: ctx.sessionId,
        userMessage: ctx.userMessage,
        riskHint: ctx.riskHint,
        messages: [...ctx.messages],
        sources: ctx.sources,
        iterationsUsed: ctx.iterationsUsed,
        toolCall: resume.toolCall,
        assistantContent: resume.assistantContent,
        actions: ctx.actions,
        ...(this.outsideRead.has(ctx.sessionId) ? { outsideRead: true } : {}),
      }),
    }) as Promise<ToolLoopResult>
  }

  /**
   * Continues a flat tool loop that paused on an approval-gated call, after that call's staged
   * action has been resolved: `toolResultText` (the command's output, a write confirmation, ...)
   * goes back to the model as the tool result for the exact call it made, and the loop runs on —
   * more reads, further approvals (which pause again and persist again), then a final answer —
   * within whatever iteration budget the turn had left.
   */
  async resumeToolLoop(
    state: ToolLoopPendingState,
    toolResultText: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    actions: string[] | undefined = state.actions,
  ): Promise<ToolLoopResult> {
    // What the loop had read before it paused still counts, and the approved call's own output is outside content too.
    if (state.outsideRead) this.outsideRead.add(state.sessionId)
    this.noteToolOutput(state.sessionId, state.toolCall.name)
    return resumeFlatToolLoop<AssistantSource, Extract<ToolLoopResult, { kind: 'needs_approval' }>, ToolLoopResult>({
      state, toolResultText, maxSteps: this.maxSteps,
      iterate: (messages, remaining) => this.runToolIterations(
        messages, remaining, this.configuredTools(), state.sessionId, state.userMessage, onToken, onToolStep, onUsage,
        undefined, state.riskHint, this.createControlPlaneState(), state.sources, true, actions,
      ),
      persist: ({ result, messages, sources, iterationsUsed }) => this.persistPausedLoop(result as ToolLoopResult, {
        sessionId: state.sessionId, userMessage: state.userMessage, riskHint: state.riskHint, messages, sources, iterationsUsed, actions,
      }),
    })
  }

  /**
   * The actual ReAct-style tool-calling loop, factored out of runToolLoop so a batch sub-loop
   * (resolveBatchItem, below) can run the exact same iteration logic — including the
   * looksLikeUnparsedToolCall retry guard and write/shell staging — scoped to its own message
   * history and its own (usually much smaller) iteration budget, instead of duplicating it.
   * `maxIterations` replaces runToolLoop's former direct use of `this.maxSteps`; passing
   * `this.maxSteps` here reproduces that method's exact prior behavior unchanged.
   *
   * `onToolResult`, when provided, is called after every tool result is folded into `messages`
   * and may return `'stop'` to end the loop immediately (see resolveBatchItem's item-scoped
   * dead-end window) — a caller that never passes it (runToolLoop, the flat non-batch path)
   * gets today's unmodified behavior: the loop only ever ends via a final answer, an
   * needs_approval bail-out, or maxIterations.
   *
   * Thin wrapper (R1 of the D2 one-loop-rewire follow-up plan) around
   * `runToolIterationStep`, which does one iteration's worth of work and returns a discriminated
   * `done`/`not done` result — the shape a harness-driven `driveMainLoop` can call once per its
   * own iteration (R2), instead of only ever being driven by this method's own `for` loop.
   */
  private async runToolIterations(
    messages: ChatMessage[],
    maxIterations: number,
    tools: ToolDefinition[],
    sessionId: string,
    userMessage: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    onToolResult?: (toolName: string, resultText: string) => 'continue' | 'stop',
    riskHint: TurnIntentClassification['riskLevel'] = 'LOW',
    controlPlaneState?: TurnControlPlaneState,
    initialSources: AssistantSource[] = [],
    initialDispatched = false,
    actions?: string[],
  ): Promise<{ result: ToolLoopResult; iterationsUsed: number; sources: AssistantSource[]; deadEndStopped?: boolean }> {
    const sources: AssistantSource[] = [...initialSources]
    // The loop shape, the fallback reply and the last tool-less summary are the shared tool_loop part; this class keeps what a tool is.
    return runSharedToolIterations<AssistantSource, Extract<ToolLoopResult, { kind: 'needs_approval' }>>({
      messages,
      maxIterations,
      sources,
      initialDispatched,
      onToken,
      actions,
      llm: this.llmClient,
      summaryOptions: { model: this.model(), onUsage },
      summarizeWhenOutOfSteps: !onToolResult,
      step: (dispatchedAnyToolCall) => this.runToolIterationStep(
        messages, tools, sessionId, userMessage, sources, dispatchedAnyToolCall,
        onToken, onToolStep, onUsage, onToolResult, riskHint, controlPlaneState,
      ),
    }) as Promise<{ result: ToolLoopResult; iterationsUsed: number; sources: AssistantSource[]; deadEndStopped?: boolean }>
  }

  /**
   * One iteration's worth of `runToolIterations`' ReAct loop, extracted (R1 of the D2
   * one-loop-rewire follow-up plan, the internal plan) so a
   * harness-driven proposer (R2) can call this directly, once per `driveMainLoop` iteration,
   * instead of only ever being driven by `runToolIterations`' own `for` loop. Preserves every
   * early-return branch of the original loop body exactly — the unparsed-tool-call retry,
   * `__staged_action` adoption, write/shell/email staging, cached-shell replay, per-call
   * `tool-policy.ts` DENY/REQUIRE_APPROVAL, and the `onToolResult` dead-end-window stop — as a
   * `{ done: true, result }` return; the two cases that used to `continue` the outer `for` loop
   * (the unparsed-tool-call retry and a cached-shell replay) become `{ done: false, ... }`
   * instead, with `dispatchedAnyToolCall` threaded back to the caller since it must persist
   * across iterations. `sources` is mutated in place (pushed to) rather than threaded through
   * the result, since it's a plain accumulator shared by reference across every step call for
   * the same loop.
   */
  /**
   * The tool error for a write_file over an existing file the session has not read, or undefined when the write may go ahead (a new
   * file, or one this session read or wrote). Benchmark scenario 13 turn 4: after a turn with no tool call at all, the model answered
   * "fix that too" with a write_file that replaced `calculate_priority` with an invented function of a different signature, never having
   * read the file. A write is a full replacement, so it has to be based on what the file really holds.
   */
  private async unreadExistingFile(sessionId: string, input: Record<string, unknown>, turnSources: AssistantSource[]): Promise<string | undefined> {
    const fileTools = this.fileTools
    if (!fileTools) return undefined
    return unreadWriteRefusal(input, {
      exists: async (path) => (await readCurrentFileContent(fileTools.backend, fileTools.workspaceRoot, path)) !== undefined,
      relative: (path) => workspaceRelative(fileTools.workspaceRoot, path),
      readThisTurn: (relative) => turnSources.some((src) => src.tool === 'read_file' && workspaceRelative(fileTools.workspaceRoot, src.path) === relative),
      knownToSession: (relative) => this.sessionKnowsFile?.(sessionId, relative) === true,
    })
  }

  private async runToolIterationStep(
    messages: ChatMessage[],
    tools: ToolDefinition[],
    sessionId: string,
    userMessage: string,
    sources: AssistantSource[],
    dispatchedAnyToolCall: boolean,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    onToolResult?: (toolName: string, resultText: string) => 'continue' | 'stop',
    // Phase 4: advisory input to ToolPolicy (tool-policy.ts) — never itself the gate. Defaults to
    // 'LOW' for callers that don't have a per-turn classification in scope (resolveBatchItem's
    // batch sub-loop below), which is conservative-neutral: it only affects ToolPolicy's
    // fail-safe 'UNKNOWN' branch, and a batch item's own turn already passed the message-level
    // requiresApproval gate before ever reaching here.
    riskHint: TurnIntentClassification['riskLevel'] = 'LOW',
    // Phase 4c: shared, turn-scoped live ControlState (tool-control-plane.ts), constructed once
    // by runTurn and threaded through every sub-loop that dispatches tool calls within the same
    // turn — including across batch items, so a failure pattern discovered in one item's sub-loop
    // is visible to the next item's, not reset per call. `undefined` for callers that never wire
    // one in (e.g. resolvePendingBatchConfirmation's resume path — see tool-control-plane.ts's own
    // doc comment on why that's a deliberate scope boundary, not an oversight).
    controlPlaneState?: TurnControlPlaneState,
  ): Promise<
    | { done: true; result: ToolLoopResult; deadEndStopped?: boolean }
    | { done: false; dispatchedAnyToolCall: boolean }
  > {
    // What the step reports (step lines, trace, debug log, sources, the fold into the turn's ControlState) is the shared tool_step_wiring
    // part; the trace/log sinks, the tool wording and the control-plane record are this app's.
    const wiring = createToolStepWiring<AssistantToolStep>({
      sessionId, onToolStep,
      summarize: summarizeToolStep,
      trace: (event) => this.onTrace?.(event),
      debugLog: (entry) => this.onDebugLog?.(entry),
      keepSource: (tool, input, text) => sourceExcerpts.push(sources, tool, input, text),
      // Phase 4c: this call's outcome feeds the same live ControlState checkToolPolicy reads at the next iteration: a short summary only,
      // never the full resultText (which can be large or come from untrusted web content).
      recordOutcome: ({ call, ok, negative, text }) => {
        this.noteToolOutput(sessionId, call.name, ok)
        this.noteToolAction(call, ok)
        if (controlPlaneState) recordToolOutcome(controlPlaneState, toolOutcomeRecord(call, { ok, negative, text }))
      },
    })
    const { reportStep } = wiring

    // The iteration itself (empty-reply nudge, leaked-tool-call guard, streamed final answer, gate, run, record) is the shared
    // tool_loop part; what is Chat's is passed in: the model options (claude-cli gate hooks), the gate, how a tool runs, and
    // which calls stage for approval.
    const ports: ToolLoopStepPorts<AssistantSource, Extract<ToolLoopResult, { kind: 'needs_approval' }>> = {
      llm: this.llmClient,
      tools,
      userMessage,
      sources,
      onToken,
      onToolResult,
      recordOnly: {
        is: (content) => containsActionRecord(content) && stripActionRecord(content).trim() === '',
        nudge: RECORD_ONLY_REPLY_NUDGE,
      },
      ownNudges: [EMPTY_REPLY_NUDGE, RECORD_ONLY_REPLY_NUDGE],
      streamOptions: { model: this.model(), onUsage },
      // For the claude-cli backend this one call may run several tool round trips internally: its steps show live, each read-only call is
      // gated by the same checkToolPolicy as the manual loop, fetch_url / web_search / recall_memory are served on this side (same SSRF guard,
      // injected fetch and injection check as the proxy backend; the MCP subprocess has no digest store), and each result is reported back.
      callOptions: createBackendToolOptions({
        model: this.model(), onUsage, showSteps: !!onToolStep, wiring,
        gate: (tool, input) => this.checkToolPolicy(tool, riskHint, controlPlaneState?.controlState, sessionId, input),
        allows: (decision) => decision === 'ALLOW',
        served: [
          { tools: ['recall_memory'], enabled: () => !!this.digestReader && recallToolEnabled(), asSource: false },
          { tools: ['fetch_url', 'web_search'], enabled: () => !!this.webTools, asSource: true },
        ],
        execute: (tool, input) => this.executeToolCall(tool, input, userMessage, onUsage, sessionId),
        keepSource: (tool, input, text) => sourceExcerpts.push(sources, tool, input, text),
        // A claude-cli turn's failures reach the state checkToolPolicy reads, exactly as the manual dispatch loop's do.
        recordOutcome: ({ call, ok, negative, text }) => {
        this.noteToolOutput(sessionId, call.name, ok)
        this.noteToolAction(call, ok)
        if (controlPlaneState) recordToolOutcome(controlPlaneState, toolOutcomeRecord(call, { ok, negative, text }))
      },
      }),
      isDeclared: isDeclaredTool,
      // Phase 4/4c: deterministic, harness-state-informed gate, checked before this call
      // executes rather than only classified in advance and never re-checked — see
      // tool-policy.ts. controlPlaneState?.controlState is the live ControlState built from
      // every earlier tool call this turn — undefined only for this turn's very first tool call,
      // or a caller that never wired one in.
      gate: (call) => {
        const policy = this.checkToolPolicy(call.name, riskHint, controlPlaneState?.controlState, sessionId, this.hasWebTools ? call.input : undefined)
        return { decision: policy.decision === 'ALLOW' ? 'allow' : policy.decision === 'DENY' ? 'deny' : 'require_approval', reason: policy.reason }
      },
      execute: (call) => this.executeToolCall(call.name, call.input, userMessage, onUsage, sessionId),
      // A missing file is the tool working and answering "no such file", not a fault (ToolOutcome.negative).
      isNotFound: (err) => err instanceof ToolNotFoundError,
      // A batch item has no place to show a question (it would be reported unresolved): there the gate refuses instead.
      stage: async (response) => (await this.stageCalls(response, sources, sessionId, reportStep))
        ?? (onToolResult ? undefined : this.stageWebCall(response, sessionId, riskHint, reportStep, controlPlaneState?.controlState)),
      hooks: wiring.hooks,
    }
    return stepToolLoop(messages, dispatchedAnyToolCall, ports)
  }

  /**
   * The calls that never run inline: write_file, run_shell_command and send_email are staged for approval (the loop pauses),
   * and a call the claude-cli backend's MCP server already staged (`__staged_action`) is adopted instead of staged twice.
   * undefined means none of the response's calls is one of these. A staging call refused before anything was staged
   * (a path or cwd outside the workspace, a malformed recipient) comes back as `rejected`.
   */
  private async stageCalls(
    response: { content: string; toolCalls: ToolCallResult[] },
    sources: AssistantSource[],
    sessionId: string,
    reportStep: (tool: string, input: Record<string, unknown>) => void,
  ): Promise<StageOutcome<Extract<ToolLoopResult, { kind: 'needs_approval' }>> | undefined> {
    type Paused = Extract<ToolLoopResult, { kind: 'needs_approval' }>
    const fileTools = this.fileTools
    // One reason per kind: a call a backend staged and a call this loop staged read the same way.
    const reasons: StagedReasons = {
      write: async (p) => `Proposes writing to "${p.path}":\n${formatWriteDiff(fileTools ? await readCurrentFileContent(fileTools.backend, fileTools.workspaceRoot, p.path as string) : undefined, p.content as string)}`,
      email: (p) => formatEmailApprovalReason(p as Parameters<typeof formatEmailApprovalReason>[0]),
      shell: (p) => shellApprovalReason(p.command as string, p.cwd as string),
      external: (p) => externalApprovalReason(p as Parameters<typeof externalApprovalReason>[0]),
      reminder: (p) => reminderApprovalReason(p as Parameters<typeof reminderApprovalReason>[0]),
    }
    const workspace = this.stagingWorkspace()
    return stageProposedCalls<Paused>(response, {
      adoptedCallName: '__staged_action',
      adoptStaged: (call) => adoptStagedCall(call, reasons, 'shell') as Promise<Paused>,
      reportStep,
      paused: (p, resume) => ({ kind: 'needs_approval', reason: p.reason, pendingActionId: p.id, pendingActionKind: p.kind as Paused['pendingActionKind'], resume }),
      // Stop at the first of these in the reply — don't execute any other tool calls from the same response — and stage the call
      // rather than ever touching real disk, running a command or delivering mail. Every run_shell_command call is gated, full stop:
      // no "safe subset" skips staging, including an identical repeat of an already-resolved (command, cwd) pair.
      tools: [
        {
          name: 'write_file', configured: !!fileTools, missingConfig: 'fileTools',
          preflight: (input) => this.unreadExistingFile(sessionId, input, sources),
          execute: (input) => executeFileTool(fileTools as FileToolsContext, 'write_file', input),
          describe: async (staged) => {
            const result = staged as Awaited<ReturnType<typeof executeFileTool>>
            if (result.kind !== 'staged_write') throw new Error('write_file executor returned an unexpected result kind')
            return describeStagedResult('write', result, reasons)
          },
        },
        {
          name: 'run_shell_command', configured: !!this.shellTools, missingConfig: 'shellTools',
          execute: (input) => executeShellTool(this.shellTools as ShellToolsContext, 'run_shell_command', input),
          describe: async (staged) => {
            const result = staged as Awaited<ReturnType<typeof executeShellTool>>
            return describeStagedResult('shell', result, reasons)
          },
        },
        {
          // executeActionTool throws InvalidEmailArgsError on a malformed recipient: handed back to the model as a tool error, not thrown out of the turn.
          name: 'send_email', configured: !!this.actionTools, missingConfig: 'actionTools',
          execute: (input) => executeActionTool(this.actionTools as ActionToolsContext, 'send_email', input),
          describe: async (staged) => {
            const result = staged as Awaited<ReturnType<typeof executeActionTool>>
            return describeStagedResult('email', result, reasons)
          },
        },
        // After outside content was read, a reminder (shown to the model again in later sessions) waits for a yes like any change.
        ...(this.outsideRead.has(sessionId) && workspace ? [{
          name: 'create_reminder', configured: true, missingConfig: 'reminderStore',
          preflight: async () => (this.changesInAnswerOnly('create_reminder') ? 'The person chose "Just answer", so nothing is changed now.'
            : this.toolAllowList && !this.toolAllowList.includes('create_reminder') ? 'Tool "create_reminder" is not available here' : undefined),
          execute: async (input: Record<string, unknown>) => {
            const { text, due } = reminderFields(input, this.reminderClock)
            const payload = { kind: 'reminder' as const, text, ...(due ? { due } : {}) }
            const { id } = await stagePendingAction(workspace.backend, workspace.root, payload)
            return { id, ...payload }
          },
          describe: (staged: unknown) => describeStagedResult('reminder', staged as { id: string } & Record<string, unknown>, reasons),
        }] : []),
        // Every outside tool the person has not marked as only reading.
        ...offeredTools(this.externalTools).filter((o) => !o.tool.auto).map((offered) => ({
          name: offered.name, configured: true, missingConfig: 'externalTools',
          preflight: async () => (this.changesInAnswerOnly(offered.name) ? 'The person chose "Just answer", so nothing is called now.' : undefined),
          execute: (input: Record<string, unknown>) => stageExternalCall(this.externalTools as ExternalToolsContext, offered, input),
          describe: (staged: unknown) => describeStagedResult('external', staged as Awaited<ReturnType<typeof stageExternalCall>>, reasons),
        })),
      ],
    })
  }

  private webNeedsApproval(sessionId: string, tool: string, input: Record<string, unknown>): boolean {
    return !this.skipWebApproval && this.webGate.needsApproval(sessionId, tool, input)
  }

  /** A search or fetch that needs a yes pauses the loop like any staged call; the request waits in memory, so no workspace is needed. */
  private async stageWebCall(
    response: { content: string; toolCalls: ToolCallResult[] },
    sessionId: string,
    riskHint: TurnIntentClassification['riskLevel'],
    reportStep: (tool: string, input: Record<string, unknown>) => void,
    controlState?: TurnControlPlaneState['controlState'],
  ): Promise<StageOutcome<Extract<ToolLoopResult, { kind: 'needs_approval' }>> | undefined> {
    if (!this.canAskAboutWeb || !this.webTools) return undefined
    const call = response.toolCalls.find((c) => this.webNeedsApproval(sessionId, c.name, c.input))
    // One the policy refuses anyway (control state, "Just answer", not offered here) is left to the gate.
    if (!call || (this.toolAllowList && !this.toolAllowList.includes(call.name)) || this.checkToolPolicy(call.name, riskHint, controlState).decision !== 'ALLOW') return undefined
    reportStep(call.name, call.input)
    const id = `web-${globalThis.crypto.randomUUID()}`
    const record: PendingWebRecord = { id, kind: 'web', tool: call.name, input: JSON.stringify(call.input), stagedAt: new Date().toISOString() }
    await this.memory.set(webPendingKey(id), record)
    return {
      kind: 'paused',
      result: { kind: 'needs_approval', reason: webApprovalReason(call.name, call.input), pendingActionId: id, pendingActionKind: 'web', resume: { toolCall: call, assistantContent: response.content } },
    }
  }

  /** Carries out an approved search or fetch: the same execution, wrapping and injection check as an unasked one. */
  async runApprovedWebCall(record: PendingWebRecord, sessionId: string, onUsage?: (usage: TokenUsage) => void): Promise<string> {
    const input = JSON.parse(record.input) as Record<string, unknown>
    try {
      return await this.executeToolCall(record.tool, input, '', onUsage, sessionId)
    } catch (error) {
      return `Error: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  /**
   * Resolves one batch item in its own bounded sub-loop — structurally the same
   * runToolIterations call the flat loop uses, just seeded with a single-item-focused user
   * message and a per-item budget instead of the whole conversation and `this.maxSteps`.
   *
   * The dead-end window (`toolYields`) is a local array, created fresh on every call to this
   * method — never shared across items: a hard item that trips BATCH_DEAD_END_WINDOW
   * consecutive dead_end results only stops *this* item's sub-loop early (rather than spending
   * the rest of its budget on a dead page) and can never poison an easier item queued behind it.
   */
  private async resolveBatchItem(
    item: string,
    budget: number,
    batchItems: string[],
    systemPrompt: string,
    sessionId: string,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    controlPlaneState?: TurnControlPlaneState,
  ): Promise<BatchItemResolution> {
    const tools = this.configuredTools()
    // The item prompt, the fresh dead-end window and the mapping of the sub-loop's result are the shared tool_batch part.
    return resolveBatchItemLoop<AssistantSource>({
      item, budget, allItems: batchItems, systemPrompt,
      deadEnd: {
        isTracked: (toolName) => toolName === 'web_search' || toolName === 'fetch_url',
        isDeadEnd: (toolName, resultText) => classifyToolYield(toolName as 'web_search' | 'fetch_url', resultText) === 'dead_end',
      },
      run: (messages, itemBudget, itemPrompt, trackYield) => this.runToolIterations(
        messages, itemBudget, tools, sessionId, itemPrompt, undefined, onToolStep, onUsage, trackYield, undefined, controlPlaneState,
      ),
    })
  }

  /**
   * Resolves every item in `remainingItems` in its own sub-loop, recalibrating the per-item
   * budget after each one via nextItemBudget instead of freezing it at the initial probe
   * average, and stopping once the running total hits BATCH_ABSOLUTE_TURN_CEILING regardless of
   * how favorable calibration still looks. Returns every resolution so far (probed + newly
   * resolved) plus the names of any items never attempted because the ceiling was hit first.
   * Public — also called by ActionApprovalService.resolvePendingBatchConfirmation on the
   * approved-continuation path.
   */
  async resolveRemainingBatchItems(
    probedResults: BatchItemResolution[],
    remainingItems: string[],
    systemPrompt: string,
    sessionId: string,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    controlPlaneState?: TurnControlPlaneState,
  ): Promise<{ resolutions: BatchItemResolution[]; notAttempted: string[] }> {
    return resolveRemainingItems<AssistantSource>(
      probedResults,
      remainingItems,
      (item, budget, allItems) => this.resolveBatchItem(item, budget, allItems, systemPrompt, sessionId, onToolStep, onUsage, controlPlaneState),
    )
  }

  /**
   * Synthesizes one final reply from every item's per-item findings — same shape as the flat
   * loop's own final-answer call, just seeded with structured per-item results instead of raw
   * tool-call history for every item at once.
   *
   * Any item in `notAttempted` (the absolute ceiling was hit before it was ever reached) is
   * appended as a deterministic, guaranteed-present list rather than left to the synthesis
   * call's prose — an LLM asked to "write one well-organized reply" over many items can drop one
   * from its summary the same way it can drop one from a longer todo list; the per-item
   * `resolutions` themselves stay inside the model's synthesis (their found/not_found/
   * truncated_while_productive wording is already baked into `content` by resolveBatchItem, so
   * the model has no need to invent that part), but which items were never even attempted this
   * turn is a plain fact, not something worth trusting to how well the model followed
   * instructions. Public — also called by ActionApprovalService.
   */
  async synthesizeBatchReply(
    userMessage: string,
    systemPrompt: string,
    resolutions: BatchItemResolution[],
    notAttempted: string[],
    onToken?: (token: string) => void,
    onUsage?: (usage: TokenUsage) => void,
  ): Promise<string> {
    return synthesizeReply(this.llmClient, { userMessage, systemPrompt, resolutions, notAttempted, options: { model: this.model(), onUsage }, onToken })
  }

  /**
   * Gated entry point for the batch-research path: probes the first 1-2 items (keeping at least
   * one item unprobed so a single sample can't swing the whole projection), calibrates a
   * per-item budget off their real cost, and either pauses for confirmation (a large projection)
   * or resolves every remaining item and synthesizes the final reply.
   */
  async runBatchToolLoop(
    items: string[],
    sessionId: string,
    userMessage: string,
    systemPrompt: string,
    onToken?: (token: string) => void,
    onToolStep?: (step: AssistantToolStep) => void,
    onUsage?: (usage: TokenUsage) => void,
    controlPlaneState?: TurnControlPlaneState,
  ): Promise<ToolLoopResult> {
    // Probe, calibrate, confirmation gate (a large projection pauses instead of silently spending it; the probed results are stored, not
    // discarded), remaining items, synthesis: the shared tool_batch part. The stored confirmation is the shared batch_confirmation part.
    return runBatchLoop<AssistantSource, BatchItemResolution>({
      items,
      resolveItem: (item, budget, allItems) => this.resolveBatchItem(item, budget, allItems, systemPrompt, sessionId, onToolStep, onUsage, controlPlaneState),
      resolveRemaining: (probed, remaining) => this.resolveRemainingBatchItems(probed, remaining, systemPrompt, sessionId, onToolStep, onUsage, controlPlaneState),
      synthesize: (resolutions, notAttempted) => this.synthesizeBatchReply(userMessage, systemPrompt, resolutions, notAttempted, onToken, onUsage),
      storeConfirmation: (gate) => this.batchConfirmation().save({ userMessage, systemPrompt, sessionId }, gate),
    })
  }

  /** Where the probed results wait while the person decides on a large batch (`batch-pending:<id>`, read by ActionApprovalService). */
  private batchConfirmation() {
    return createBatchConfirmation<BatchItemResolution>({ store: this.memory })
  }

  /**
   * Dispatches one tool call by name to its executor. web_search/fetch_url results
   * are wrapped as untrusted external content (and flagged if they look like an
   * injection attempt) before they ever reach the model — file and reminder results
   * are not, since they're the assistant's own workspace/state, not adversarial input.
   */
  /** AL8b: optional policy gate for LLM injection detection; `undefined` (default) ⇒ always detect. */
  injectionDetectionGate?: () => boolean
  /** Episodic digest source for `recall_memory` (M3); set by the assistant. The tool is offered only when this is set AND AUDIT_RECALL_TOOL is on. */
  digestReader?: DigestReader
  /**
   * Set by the assistant: whether this session has already read (or itself written) a workspace file. A write over an existing file
   * that the session never read is refused (see unreadExistingFile), so the model cannot replace a file with contents it guessed.
   */
  sessionKnowsFile?: (sessionId: string, workspaceRelativePath: string) => boolean
  /**
   * Set by the assistant: a change a tool made without approval (a reminder) goes into the record the reply audit reads. Without it a
   * true "reminder set" looks invented, and the audit's correction turn sets the same reminder a second time.
   */
  onToolAction?: (clause: string) => void
  private noteToolAction(call: { name: string; input: Record<string, unknown> }, ok: boolean): void {
    if (call.name !== 'create_reminder') return
    if (!ok) {
      if (this.reminderAllowance) this.reminderAllowance.left++
      return
    }
    const due = typeof call.input.due === 'string' && call.input.due ? `, due ${call.input.due}` : ''
    this.onToolAction?.(`created a reminder "${String(call.input.text ?? '')}"${due}`)
  }
  /** The sessions whose turn in flight has read content from outside: from then on a reminder needs the person's yes. */
  private readonly outsideRead = new Set<string>()
  /** Called as each turn starts; an attached file or picture is outside content from the start. */
  async beginTurn(sessionId: string, userMessage: string, about: { typed: boolean; hasHistory: boolean }): Promise<void> {
    this.turnSession = sessionId
    await this.webGate.begin(sessionId, about.typed ? userMessage : undefined, about.hasHistory)
    const { files, pictures = [] } = parseAttachedMessage(userMessage)
    if (files.length > 0 || pictures.length > 0) this.outsideRead.add(sessionId)
    else this.outsideRead.delete(sessionId)
  }
  private noteOutsideRead(sessionId: string, tool: string): void {
    if (bringsOutsideContent(tool)) this.outsideRead.add(sessionId)
  }
  /** A tool's output is in the conversation from here on. A file that could not be read handed back no contents. */
  noteToolOutput(sessionId: string, tool: string, ok = true): void {
    this.noteOutsideRead(sessionId, tool)
    if (bringsPrivateContent(tool) && (ok || tool !== 'read_file')) void this.webGate.notePrivate(sessionId)
  }
  private turnSession = ''
  /** When a search or fetch of this conversation needs a yes (web-gate.ts). */
  readonly webGate = new WebGate(() => this.memory)
  /** Whether this surface can ask about one: where it cannot, such a request is refused. */
  canAskAboutWeb = true
  /** The person turned every approval off (dangerouslySkipPermissions): web requests are not asked about either. */
  skipWebApproval = false
  get hasWebTools(): boolean {
    return !!this.webTools
  }
  saveReminder(text: string, due: string | null): Promise<unknown> {
    return this.reminderStore.create(text, due)
  }
  private stagingWorkspace(): { backend: FsBackend; root: string } | undefined {
    const context = this.fileTools ?? this.shellTools ?? this.actionTools ?? this.externalTools
    return context && { backend: context.backend, root: context.workspaceRoot }
  }
  /** Set by the assistant when the turn was approved on a list of actions: how many reminders that list still allows. */
  reminderAllowance?: ReminderAllowance
  /** Set by the assistant each turn: the person chose "Just answer", so no tool that changes anything is offered or run. */
  answerOnly = false
  /** Set by the assistant: tools of outside servers the person added. */
  externalTools?: ExternalToolsContext
  private external(name: string): OfferedTool | undefined {
    return name.startsWith('ext_') ? offeredTools(this.externalTools).find((o) => o.name === name) : undefined
  }
  private changesInAnswerOnly(name: string): boolean {
    if (this.external(name)?.tool.auto) return false
    return this.answerOnly && deriveConsequentialTools([name], TOOL_EFFECT_CLASS).has(name)
  }
  /** See PersonalAssistantOptions.toolAllowList. */
  toolAllowList?: readonly string[]
  private recallTools(): ToolDefinition[] {
    return this.digestReader && recallToolEnabled() ? RECALL_TOOLS : []
  }
  /** The opt-in layers' plan for the turn in flight (adaptive mode only), set by the assistant each turn; see resolveOptInPlan. */
  optInPlan?: EscalationPlan

  /** The read-only tools by name. Each handler reads the app's current tool contexts when it runs, so a late-set `fileTools` is seen. */
  private readonly toolRegistry = createToolRegistry<{ userMessage: string; onUsage?: (usage: TokenUsage) => void; sessionId?: string }>([
    [['read_file', 'list_directory'], async (input, _ctx, name) => {
      if (!this.fileTools) throw new Error(`Tool "${name}" called but fileTools is not configured`)
      const result = await executeFileTool(this.fileTools, name, input)
      return result.kind === 'text' ? result.text : ''
    }],
    [['web_search', 'fetch_url'], async (input, ctx, name) => {
      if (!this.webTools) throw new Error(`Tool "${name}" called but webTools is not configured`)
      const webTools = this.webTools
      // The addresses a search returns may then be fetched without asking.
      const result = await executeWebTool({
        ...webTools,
        search: async (query) => {
          const found = await webTools.search(query)
          if (ctx.sessionId !== undefined) await this.webGate.noteSearchResults(ctx.sessionId, found.map((r) => r.url))
          return found
        },
      }, name, input)
      const text = result.kind === 'text' ? result.text : ''
      // AL8b: the layer policy may skip the LLM check only on a non-linguistic proof of safety
      // (injectionDetectionEnabled); no gate installed ⇒ always run, exactly as before.
      const injection = this.injectionDetectionGate && !this.injectionDetectionGate()
        ? { flagged: false, reason: '' }
        : await detectInjectionLikelyWithLLM(text, this.llmClient, this.model(), ctx.onUsage)
      return wrapUntrusted(withInjectionWarning(text, injection))
    }],
    [['create_reminder', 'list_reminders'], (input, ctx, name) => executeReminderTool(this.reminderStore, name, input, this.reminderClock)],
    [['recall_memory'], (input) => {
      // Digest text is the assistant's own stored state; the tool wraps it as untrusted itself.
      if (!this.digestReader || !recallToolEnabled()) throw new Error('Tool "recall_memory" called but recall is not enabled')
      return executeRecallTool(this.digestReader, input)
    }],
  ])

  private async executeToolCall(name: string, input: Record<string, unknown>, userMessage: string, onUsage?: (usage: TokenUsage) => void, sessionId?: string): Promise<string> {
    if (this.changesInAnswerOnly(name)) throw new Error(`Tool "${name}" is not available: the person chose "Just answer"`)
    if (this.toolAllowList && !this.toolAllowList.includes(name)) throw new Error(`Tool "${name}" is not available here`)
    const external = this.external(name)
    if (external) {
      // Only a tool the person marked as only reading gets here; any other was staged for a yes before dispatch.
      if (!external.tool.auto || !this.externalTools) throw new Error(`Tool "${name}" needs the person's approval`)
      const text = await callServer(this.externalTools, external.server, external.tool.name, input)
      const injection = await detectInjectionLikelyWithLLM(text, this.llmClient, this.model(), onUsage)
      return wrapUntrusted(withInjectionWarning(text, injection))
    }
    return this.toolRegistry.execute(name, input, { userMessage, onUsage, sessionId })
  }

  /**
   * Trajectory Supervisor GATHER_EVIDENCE host (S5 of
   * the internal plan). A bounded, strictly read-only tool
   * loop the harness calls (via HarnessRunOptions.runInvestigation) when the supervisor
   * decides the run is stuck for lack of a fact.
   *
   * - Read-only only: suggested_tools is filtered through validateInvestigationTools()
   *   (INV-23) and then further to the subset this loop knows how to invoke from just a
   *   question string. write_file / run_shell_command / send_email are never in the
   *   allowlist and executeToolCall() has no branch for them here — no __staged_action
   *   path is reachable.
   * - Its own Budget (INV-25), independent of the turn's batch ceiling: maxCalls =
   *   min(req.budget, allowed tools). Exhaustion returns whatever was found.
   * - Every call is gated by the same evaluateToolPolicy() the manual dispatch loop uses;
   *   a DENY / REQUIRE_APPROVAL skips that tool (an investigation never prompts).
   * - Faults are isolated: a throwing / empty tool call is skipped, never propagated.
   */
  async runSupervisorInvestigation(
    req: InvestigationRequestData,
    opts: { riskHint: RiskLevel; controlState?: Parameters<typeof evaluateToolPolicy>[0]['controlState'] } = {
      riskHint: 'LOW',
    },
  ): Promise<InvestigationFinding[]> {
    return runInvestigation(req, {
      call: async (tool, input, question) => {
        const text = await this.executeToolCall(tool, input, question)
        this.noteToolOutput(this.turnSession, tool)
        return text
      },
      has: (tool) => (tool === 'web_search' ? !!this.webTools : tool === 'file' ? !!this.fileTools : true),
      allowed: (tool) => {
        // The question searched for is the model's own words: never sent unasked once the conversation holds outside content.
        if (tool === 'web_search' && this.webNeedsApproval(this.turnSession, tool, {})) return false
        const policy = evaluateToolPolicy({ toolName: tool, riskHint: opts.riskHint, controlState: opts.controlState })
        if (policy.decision !== 'ALLOW') {
          this.onTrace?.({ kind: 'layer_activity', layer: 'recovery', fired: false, reason: `investigation: ${tool} skipped — ${policy.reason}` })
          return false
        }
        return true
      },
      onError: (tool, message) => this.onTrace?.({ kind: 'layer_activity', layer: 'recovery', fired: false, reason: `investigation: ${tool} errored — ${message}` }),
    })
  }
}

