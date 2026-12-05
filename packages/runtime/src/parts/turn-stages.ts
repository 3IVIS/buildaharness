import { EscalationHalt } from '@buildaharness/harness'
import { classifyAndTraceExecutionMode, type ExecutionMode } from './execution-mode'
import { finishTurn, proceedTurn, type TurnStageOutcome } from './turn-sequencer'

/*
 * The stage bodies of one chat turn that need only ports: what a finished classification does to the transcript and the trace, the
 * triviality fast path, how the first draft is produced (a batch list, one flat tool loop, either of them driven by the harness, or one
 * streamed answer), what the goal thread and the task list of the turn are, how a harness outcome becomes the turn's result (paused, done,
 * a structured-question escalation, a tool loop that stopped for approval) and what is done with steering messages and notes. The model
 * client, the tool loop, the harness and the result builders are the app's, reached through the ports below; the part holds the order and
 * the conditions only.
 */

/** Which proposer drove the turn. */
export type ProposerKind = 'posthoc' | 'flat-oneloop' | 'batch-oneloop'

/** The trace events these stages emit. The app's own trace union must accept each of them. */
export type StageTraceEvent<Risk extends string = string> =
  | { kind: 'plan_updated'; templateName: string | null; completionPct: number }
  | { kind: 'risk_classified'; riskLevel: Risk; requiresApproval: boolean }
  | { kind: 'triviality_classified'; isTrivial: boolean }
  | { kind: 'plan_classified'; isCandidate: boolean; matchedTemplate: string | null }
  | { kind: 'proposer_selected'; proposerKind: ProposerKind }
  | { kind: 'execution_mode_classified'; mode: ExecutionMode }
  | { kind: 'escalation'; reason: string }
  | { kind: 'plan_trust_auto_applied'; pendingActionKind: 'write' | 'shell' | 'email'; taskId: string }

/** The trace events that do not carry the app's risk vocabulary. */
export type PlainStageTraceEvent = Exclude<StageTraceEvent, { kind: 'risk_classified' }>

/** The debug-log lines these stages write. */
export interface StageLog {
  note(content: string): void
  approvalRequest(content: string): void
  userMessage(content: string): void
}

// ---------------------------------------------------------------- classify

/** What reading a message gave: a plan cancel handled in place, a question first, an approval first, or an ordinary turn. */
export type Interpretation<C, R, Pl> =
  | { kind: 'bypass'; result: R; transcriptAppend: { user: string; assistant: string }; planUpdatedTrace: { templateName: string | null; completionPct: number } }
  | { kind: 'needs_approval'; classification: C; result: R }
  | { kind: 'needs_question'; classification: C; result: R }
  | { kind: 'proceed'; classification: C; planForCancelCheck: Pl }

export interface InterpretationPorts<C extends { riskLevel: string; requiresApproval: boolean }> {
  appendMessage(role: 'user' | 'assistant', content: string): Promise<unknown>
  trace(event: StageTraceEvent<C['riskLevel']>): void
  log: Pick<StageLog, 'note' | 'approvalRequest'>
  /** Called with a real (not fail-safe) classification of a user message, for the audit retry that may correct its reply. */
  rememberClassification(classification: C): void
  /** True when this turn is the audit's own correction (it is not remembered). */
  auditRetry: boolean
  userMessage: string
}

/** What the classify stage does with an interpretation: finish the turn, or hand the classification on. */
export type ClassifyOutcome<C, R, Pl> = { done: true; result: R } | { done: false; classification: C; planForCancelCheck: Pl }

/**
 * The classify stage after the message was read: a plan cancel and a clarifying question are recorded as an ordinary exchange, an approval
 * waits for a person, anything else carries on with its classification. Each way of finishing traces the execution mode it ran at.
 */
export async function routeInterpretation<C extends { riskLevel: string; requiresApproval: boolean }, R extends { reply?: string | null; reason?: string; riskLevel?: string }, Pl>(
  interpretation: Interpretation<C, R, Pl>,
  ports: InterpretationPorts<C>,
): Promise<ClassifyOutcome<C, R, Pl>> {
  const mode = (flags: { requiresApproval: boolean; isPlanCancelBypass: boolean }): void => {
    classifyAndTraceExecutionMode((e) => ports.trace(e), { isPlanCancelBypass: flags.isPlanCancelBypass, isBatchResearch: false, isTrivial: false, requiresApproval: flags.requiresApproval })
  }
  if (interpretation.kind === 'bypass') {
    await ports.appendMessage('user', interpretation.transcriptAppend.user)
    await ports.appendMessage('assistant', interpretation.transcriptAppend.assistant)
    ports.trace({ kind: 'plan_updated', templateName: interpretation.planUpdatedTrace.templateName, completionPct: interpretation.planUpdatedTrace.completionPct })
    mode({ isPlanCancelBypass: true, requiresApproval: false })
    return { done: true, result: interpretation.result }
  }
  const { classification } = interpretation
  ports.trace({ kind: 'risk_classified', riskLevel: classification.riskLevel, requiresApproval: classification.requiresApproval })
  // A failed classification is never passed on to a retry.
  if (!ports.auditRetry && classification.riskLevel !== 'UNKNOWN') ports.rememberClassification(classification)
  // UNKNOWN is only ever the fail-safe: say so in the log, or the approval it forces looks unexplained.
  if (classification.riskLevel === 'UNKNOWN') ports.log.note('risk classification failed or timed out; asking for approval')
  if (interpretation.kind === 'needs_question') {
    // The question is an ordinary assistant reply: record it so the answer next turn is read against it. Nothing was staged.
    await ports.appendMessage('user', ports.userMessage)
    await ports.appendMessage('assistant', interpretation.result.reply ?? '')
    mode({ isPlanCancelBypass: false, requiresApproval: false })
    return { done: true, result: interpretation.result }
  }
  if (interpretation.kind === 'needs_approval') {
    ports.log.approvalRequest(`message-level gate (${interpretation.result.riskLevel ?? 'HIGH'}): ${interpretation.result.reason ?? ''}`)
    mode({ isPlanCancelBypass: false, requiresApproval: true })
    return { done: true, result: interpretation.result }
  }
  return { done: false, classification, planForCancelCheck: interpretation.planForCancelCheck }
}

// ---------------------------------------------------------------- trivial

/**
 * The triviality fast path: traces the proposer, the verdict and the execution mode, and for a trivial turn finishes with the app's result
 * (no harness run). `requiresApproval` is the turn policy's verdict, read by the app.
 */
export function runTrivialStage<R>(p: {
  isTrivial: boolean
  proposerKind: ProposerKind
  isBatchResearch: boolean
  requiresApproval: boolean
  trace(event: PlainStageTraceEvent): void
  buildTrivial(): R
}): TurnStageOutcome<R> {
  p.trace({ kind: 'proposer_selected', proposerKind: p.proposerKind })
  p.trace({ kind: 'triviality_classified', isTrivial: p.isTrivial })
  classifyAndTraceExecutionMode((e) => p.trace(e), { isPlanCancelBypass: false, isBatchResearch: p.isBatchResearch, isTrivial: p.isTrivial, requiresApproval: p.requiresApproval })
  return p.isTrivial ? finishTurn(p.buildTrivial()) : proceedTurn()
}

// ---------------------------------------------------------------- draft

/** What a tool loop gave: a final answer, or a stop (for approval, or because it gave up). */
export interface FinalLoopOutcome<S, B> {
  kind: 'final'
  content: string
  sources: S[]
  batchBudget?: B
}
export type LoopOutcome<S, B, Pause extends { kind: string }> = FinalLoopOutcome<S, B> | Pause

/** The tool loop the draft stage drives, with the turn's context already bound by the app. */
export interface DraftLoopPort<Item, S, B, Prop, Cs, Pause extends { kind: string }> {
  /** A batch research proposer the harness drives one iteration at a time. */
  batchOneLoop(items: Item[]): { proposer: Prop; sources: S[]; getBatchBudget: () => B | undefined }
  /** A flat tool loop proposer the harness drives one iteration at a time. */
  flatOneLoop(): { proposer: Prop; sources: S[] }
  /** One live control state for every tool call this turn makes. */
  newControlState(): Cs
  runBatch(items: Item[], controlState: Cs): Promise<LoopOutcome<S, B, Pause>>
  runFlat(controlState: Cs): Promise<LoopOutcome<S, B, Pause>>
}

/** The plain path: one streamed answer, after optional competing explanations for an underdetermined request. */
export interface DraftPlainPort<H> {
  /** True when competing explanations are asked for before the draft. */
  askHypotheses: boolean
  proposeHypotheses(): Promise<H | null | undefined>
  /** The system text added when explanations came back. */
  hypothesisContext(hypotheses: H): string
  /** Streams the answer for this system text and returns it whole. */
  stream(systemPrompt: string): Promise<string>
}

export interface DraftStageInputs<Item, S, B, Prop, Cs, Pause extends { kind: string }, H, R> {
  userMessage: string
  systemPrompt: string
  /** A tool loop runs for this turn (any file, web, shell or action tool is configured). */
  toolLoopWillRun: boolean
  /** A pointer to stored digests exists, so the recall tool still needs the loop. */
  recallPointer: string
  hasWebTools: boolean
  /** A plan is already active: no batch path inside a plan-driven run. */
  planActive: boolean
  oneLoopEnabled: boolean
  isTrivial: boolean
  /** The explicit homogeneous list in a message, or null. */
  detectBatch(message: string): { items: Item[] } | null
  setProposerKind(kind: ProposerKind): void
  loop: DraftLoopPort<Item, S, B, Prop, Cs, Pause>
  plain: DraftPlainPort<H>
  /** The turn's result for a loop that stopped (approval, escalation). */
  pauseResult(loopResult: Pause): R | Promise<R>
}

/** What the draft stage produced for the stages after it. */
export interface DraftState<S, B, Prop, H> {
  draftReply: string
  sources: S[] | undefined
  batchBudgetTrace: B | undefined
  oneLoopProposer: Prop | undefined
  oneLoopSources: S[] | undefined
  oneLoopBatchBudget: (() => B | undefined) | undefined
  precomputedHypotheses: H | null | undefined
}

/**
 * The draft stage. With a tool loop: a batch list goes to batch research, anything else to the flat loop; under the one-loop mode (and not a
 * trivial turn, which never reaches the harness) the loop is handed to the harness as a proposer and the draft stays empty, otherwise it runs
 * to completion here and a stop becomes the turn's result. Without one: a single streamed answer.
 */
export async function runDraftStage<Item, S, B, Prop, Cs, Pause extends { kind: string }, H, R>(
  inputs: DraftStageInputs<Item, S, B, Prop, Cs, Pause, H, R>,
): Promise<{ done: true; result: R } | { done: false; state: DraftState<S, B, Prop, H> }> {
  const state: DraftState<S, B, Prop, H> = {
    draftReply: '', sources: undefined, batchBudgetTrace: undefined, oneLoopProposer: undefined, oneLoopSources: undefined, oneLoopBatchBudget: undefined, precomputedHypotheses: undefined,
  }
  if (inputs.toolLoopWillRun || inputs.recallPointer !== '') {
    // Only an explicit list, only with web tools, and never inside a plan-driven run.
    const batch = inputs.hasWebTools && !inputs.planActive ? inputs.detectBatch(inputs.userMessage) : null
    const useOneLoop = inputs.oneLoopEnabled && !inputs.isTrivial
    if (useOneLoop && batch) {
      inputs.setProposerKind('batch-oneloop')
      const built = inputs.loop.batchOneLoop(batch.items)
      state.oneLoopProposer = built.proposer
      state.oneLoopSources = built.sources
      state.oneLoopBatchBudget = built.getBatchBudget
      state.draftReply = ''
    } else if (useOneLoop) {
      inputs.setProposerKind('flat-oneloop')
      const built = inputs.loop.flatOneLoop()
      state.oneLoopProposer = built.proposer
      state.oneLoopSources = built.sources
      state.draftReply = ''
    } else {
      // One live control state per turn, shared across every tool call this turn makes (also across batch items), so a failure pattern
      // found partway through can gate a later call.
      const controlState = inputs.loop.newControlState()
      const loopResult = batch ? await inputs.loop.runBatch(batch.items, controlState) : await inputs.loop.runFlat(controlState)
      if (loopResult.kind !== 'final') return { done: true, result: await inputs.pauseResult(loopResult as Pause) }
      const final = loopResult as FinalLoopOutcome<S, B>
      state.draftReply = final.content
      state.sources = final.sources.length > 0 ? final.sources : undefined
      state.batchBudgetTrace = final.batchBudget
    }
  } else {
    // The only real network call this turn makes: everything the harness does around it is local bookkeeping.
    let system = inputs.systemPrompt
    if (inputs.plain.askHypotheses) {
      state.precomputedHypotheses = await inputs.plain.proposeHypotheses()
      if (state.precomputedHypotheses) system = `${inputs.systemPrompt}\n\n${inputs.plain.hypothesisContext(state.precomputedHypotheses)}`
    }
    state.draftReply = await inputs.plain.stream(system)
  }
  return { done: false, state }
}

// ---------------------------------------------------------------- notes and steering

/** What the harness hands back for the proposer or the person during a run, and how each is worded. */
export interface TurnNoteWording {
  reviewPrefix: string
  revisionPrefix: string
  recoveryPrefix: string
  /** The note for a competing-explanations event. */
  hypothesisNote(hypotheses: unknown): string
  recoveryNote(failureClass: string, strategy: string): string
  learnedRecoveryNote(failureClass: string, strategy: string): string
}

/** The notes one turn collects from the harness's callbacks. A proposer drains them on its next call; a review note nobody drained reaches the person. */
export class TurnNotes {
  readonly reviewReasons: string[] = []
  readonly reviewNotes: string[] = []
  readonly recoveryNotes: string[] = []
  readonly hypothesisNotes: string[] = []
  readonly revisionNotes: string[] = []

  constructor(private readonly wording: TurnNoteWording) {}

  /** Steering first, then review, recovery, explanations, revision: each list is emptied. */
  takeProposerNotes(steering: readonly string[] = []): string[] {
    return [...steering, ...this.reviewNotes.splice(0), ...this.recoveryNotes.splice(0), ...this.hypothesisNotes.splice(0), ...this.revisionNotes.splice(0)]
  }

  /** True when a review note was never drained by a proposer: the person is told after the reply. */
  hasUndrainedReview(): boolean {
    return this.reviewNotes.length > 0
  }

  /** The callbacks to give the harness run. */
  callbacks(): {
    onReviewerRevision(e: { note: string }): void
    onConstraintRevision(e: { note: string }): void
    onSemanticHypothesis(e: { kind: string; hypotheses?: unknown }): void
    onReviewConflict(e: { reason: string }): void
    onFailureModeSwitch(e: { failure_class: string; strategy: string }): void
    onLearnedStrategySwitch(e: { failure_class: string; strategy: string }): void
  } {
    return {
      onReviewerRevision: (e) => { this.revisionNotes.push(e.note) },
      onConstraintRevision: (e) => { this.revisionNotes.push(`${this.wording.revisionPrefix}${e.note}`) },
      onSemanticHypothesis: (e) => { if (e.kind === 'generated') this.hypothesisNotes.push(this.wording.hypothesisNote(e.hypotheses)) },
      onReviewConflict: (e) => {
        this.reviewReasons.push(e.reason)
        this.reviewNotes.push(`${this.wording.reviewPrefix}${e.reason}`)
      },
      onFailureModeSwitch: (e) => { this.recoveryNotes.push(`${this.wording.recoveryPrefix}${this.wording.recoveryNote(e.failure_class, e.strategy)}`) },
      onLearnedStrategySwitch: (e) => { this.recoveryNotes.push(`${this.wording.recoveryPrefix}${this.wording.learnedRecoveryNote(e.failure_class, e.strategy)}`) },
    }
  }
}

/** A queue of messages the person sent while a turn ran, as the turn sees it. */
export interface LiveMessageChannel {
  enqueue(message: string): void
}

/** The turn's view of mid-task steering: what it classified and absorbed, and what it did not get to. */
export interface SteeringPort {
  /** The messages absorbed since the last call (each is a user message in its own right). */
  takeNotes(): string[]
  /** What was drained but never classified this turn. */
  drainUnconsumed(): { message: string }[]
}

/** The steering notes to hand the model: each is logged once as a user message and recorded for the transcript. */
export function takeSteeringNotes(steering: SteeringPort | undefined, hooks: { log(note: string): void; record(note: string): void }): string[] {
  const taken = steering?.takeNotes() ?? []
  for (const note of taken) {
    hooks.log(note)
    hooks.record(note)
  }
  return taken
}

/** What the harness run never got around to classifying goes back on the caller's own channel, never dropped. */
export function returnUnconsumedSteering(steering: SteeringPort | undefined, channel: LiveMessageChannel | undefined): void {
  if (steering && channel) for (const event of steering.drainUnconsumed()) channel.enqueue(event.message)
}

// ---------------------------------------------------------------- tasks

/** The turn's task list and plan, and the order of the goal thread, the trace and the notes about them. */
export interface TasksStageInputs<T extends { id: string; description: string }, Pl, Prop> {
  /** True for a resumed turn (an approval, an answer, a plan decision) or the audit's own correction: it continues the thread the earlier turn resolved. */
  isContinuation: boolean
  /** The caller asked for steering (the goal tree is on). */
  goalTreeOn: boolean
  /** Which goal thread this turn belongs to (a model call); undefined keeps the current one. */
  resolveGoalThread(): Promise<string | undefined>
  currentGoalThreadId: string | undefined
  resolveTasks(): Promise<{ initialTasks: T[]; activePlan: Pl | null; planClassifiedTrace?: { isCandidate: boolean; matchedTemplate: string | null } }>
  trace(event: PlainStageTraceEvent): void
  /** The message only asks about the plan, or a stuck plan is set aside: the plan is not handed to the harness. */
  planSetAside: boolean
  proposer: Prop | undefined
  /** Wraps the proposer for the benchmark's injected failure. */
  wrapProposer?(proposer: Prop): Prop
}

export interface TasksStageResult<T, Pl, Prop> {
  goalThreadId: string | undefined
  initialTasks: T[]
  activePlan: Pl | null
  planStepDescriptions: Map<string, string> | undefined
  shareAnswerAcrossTasks: boolean
  oneLoopProposer: Prop | undefined
}

/** The tasks stage: goal thread identity, then decomposition or the active plan, then what the tool loop needs to know about the steps. */
export async function runTasksStage<T extends { id: string; description: string }, Pl, Prop>(p: TasksStageInputs<T, Pl, Prop>): Promise<TasksStageResult<T, Pl, Prop>> {
  let goalThreadId = p.currentGoalThreadId
  if (p.goalTreeOn && !p.isContinuation) goalThreadId = (await p.resolveGoalThread()) ?? goalThreadId
  const { initialTasks, activePlan, planClassifiedTrace } = await p.resolveTasks()
  if (planClassifiedTrace) p.trace({ kind: 'plan_classified', isCandidate: planClassifiedTrace.isCandidate, matchedTemplate: planClassifiedTrace.matchedTemplate })
  // An approved plan drives this turn: each of its steps is its own piece of work for the model.
  const planStepDescriptions = activePlan && !p.planSetAside ? new Map(initialTasks.map((t) => [t.id, t.description] as [string, string])) : undefined
  // A request split into subtasks without a plan is still ONE answer to the user.
  const shareAnswerAcrossTasks = !activePlan && initialTasks.length > 1
  const oneLoopProposer = p.wrapProposer && p.proposer ? p.wrapProposer(p.proposer) : p.proposer
  return { goalThreadId, initialTasks, activePlan, planStepDescriptions, shareAnswerAcrossTasks, oneLoopProposer }
}

// ---------------------------------------------------------------- harness

/** What a harness run gave and how each way it can end becomes the turn's result. */
export interface HarnessStageInputs<Out extends { status: string }, R> {
  /** Runs the harness (the app builds its options, including the notes' callbacks). */
  run(): Promise<Out>
  /** Reads back what the run filled in (the sources and batch budget a proposer gathered), before a result is built. */
  afterRun(): void
  buildPaused(outcome: Extract<Out, { status: 'paused' }>): Promise<R>
  buildSuccess(outcome: Exclude<Out, { status: 'paused' }>): Promise<R>
  /** Adds the review notice a proposer never drained. */
  decorate(result: R): R
  askModeEnabled: boolean
  /** A structured-question escalation (the harness's blocker carries questions) staged for the person. */
  stageQuestions(err: EscalationHalt): R | Promise<R>
  /** Any other escalation. */
  escalated(err: EscalationHalt): R | Promise<R>
  /**
   * An error that is the harness-driven tool loop stopping for approval: does what must happen first (awaited here, before the cleanup) and
   * gives the function that builds the result. Resolves to undefined for any other error.
   */
  stoppedLoop(err: unknown): Promise<(() => R | Promise<R>) | undefined>
  /** Runs however the stage ends. */
  cleanup(): void
}

/**
 * The harness stage: one run, and the result for each way it ends. A paused run and a finished one become results (with the review notice if a
 * note was never drained); an escalation with questions is staged when asking is on, else it is the terminal escalation; the tool loop's stop
 * for approval is a result of its own; any other error goes out unchanged. The cleanup runs last in every case.
 */
export async function runHarnessStage<Out extends { status: string }, R>(p: HarnessStageInputs<Out, R>): Promise<R> {
  try {
    const outcome = await p.run()
    p.afterRun()
    if (outcome.status === 'paused') return p.decorate(await p.buildPaused(outcome as Extract<Out, { status: 'paused' }>))
    return p.decorate(await p.buildSuccess(outcome as Exclude<Out, { status: 'paused' }>))
  } catch (err) {
    if (err instanceof EscalationHalt) {
      if (p.askModeEnabled && err.blocker.questions && err.blocker.questions.length > 0) return p.stageQuestions(err)
      return p.escalated(err)
    }
    const stopped = await p.stoppedLoop(err)
    if (stopped) return stopped()
    throw err
  } finally {
    p.cleanup()
  }
}

// ---------------------------------------------------------------- delivery

/** What delivery reads of a finished turn result and may change. */
export interface DeliverableResult {
  status: string
  reply?: string | null
  sources?: { excerpt?: string }[]
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number; cachedInputTokens?: number }
  auditNotice?: string
  proposerKind?: ProposerKind
  harnessSkipped?: boolean
  nextSteps?: unknown[]
}

/** The outcome of the audit stage the app runs (the shared reply-audit stage fits). */
export type DeliveryAuditOutcome<R> = { kind: 'retried'; result: R } | { kind: 'kept' } | { kind: 'continue' }

export interface DeliveryPorts<R extends DeliverableResult> {
  /** What earlier turns of the session read, as the audit must see it; taken before this turn's own reads join the record. */
  earlierSourcesRead(): string[]
  /** Adds what this turn read to the session's record. */
  noteSourcesRead(sources: DeliverableResult['sources']): void
  /** The system's own action record in a reply is the model imitating it. */
  forgedRecord: { contains(reply: string): boolean; strip(reply: string): string; notice: string }
  /** True when the reply was already logged by the reply-ready hook (an ok turn only). */
  replyLoggedEarly(): boolean
  /** The log lines. */
  log: { note(content: string): void; reply(line: string): void; nextSteps(content: string): void }
  /** The line to log for a delivered turn. */
  replyLine(result: R): string
  /** True when the reply audit runs at all. */
  auditEnabled: boolean
  /** Runs the audit stage for a result (an ok turn with a reply). */
  audit(result: R, extra: { forgedRecord: boolean; earlierSourcesRead: string[] }): Promise<DeliveryAuditOutcome<R>>
  /** Which proposer drove the turn. */
  proposerKind(): ProposerKind
  /** True when next steps are proposed after a full turn. */
  nextStepsEnabled: boolean
  /** One bounded model call; never throws. Its usage is folded into the turn's. */
  proposeNextSteps(result: R): Promise<{ steps: { description: string; confidence: string }[]; usage: { inputTokens: number; outputTokens: number; costUsd?: number; cachedInputTokens?: number }[] }>
  /** Folds extra calls into a turn's usage. */
  foldUsage(base: R['usage'], extra: NonNullable<R['usage']>[]): R['usage']
  recordSpend(usage: R['usage']): Promise<unknown>
  /** The background memory review after a delivered turn. */
  afterDelivered(result: R): void
  traceEnd(status: string): void
}

/**
 * What happens to a finished turn result before it is returned: the sources it read join the session's record and the raw tool text is
 * stripped, a forged action record is removed, the reply is logged, the audit may correct it (once, bounded), the next steps are proposed, the
 * spend is recorded and the turn is closed in the trace.
 */
export async function deliverTurnResult<R extends DeliverableResult>(result: R, ports: DeliveryPorts<R>): Promise<R> {
  const earlierSourcesRead = ports.earlierSourcesRead()
  ports.noteSourcesRead(result.sources)
  // `excerpt` is raw tool text kept only for the grounding check; some paths hand sources back unstripped.
  if (result.sources) result.sources = result.sources.map(({ excerpt: _excerpt, ...source }) => source)
  let forgedRecord = false
  if (result.reply && ports.forgedRecord.contains(result.reply)) {
    forgedRecord = true
    ports.log.note('the reply contained a forged "Recorded by the system" action list; removed')
    result.reply = ports.forgedRecord.strip(result.reply)
    result.auditNotice = ports.forgedRecord.notice
  }
  // Logged before the audit and the next steps (each an extra model call): a reply already on screen must not be missing from the log.
  if (!ports.replyLoggedEarly() || result.status !== 'ok') ports.log.reply(ports.replyLine(result))
  if (ports.auditEnabled && result.status === 'ok' && result.reply && result.reply.trim() !== '') {
    const outcome = await ports.audit(result, { forgedRecord, earlierSourcesRead })
    if (outcome.kind === 'retried') return outcome.result
    if (outcome.kind === 'kept') {
      result.proposerKind = ports.proposerKind()
      ports.traceEnd(result.status)
      return result
    }
  }
  result.proposerKind = ports.proposerKind()
  // After a full turn (ok, and not the triviality fast path), propose next steps; the call is folded into the turn's usage.
  if (result.status === 'ok' && !result.harnessSkipped && result.reply && ports.nextStepsEnabled) {
    const { steps, usage } = await ports.proposeNextSteps(result)
    if (steps.length > 0) {
      result.nextSteps = steps
      ports.log.nextSteps(steps.map((s, i) => `${i + 1}. ${s.description} [${s.confidence}]`).join('\n'))
    }
    if (usage.length > 0) result.usage = ports.foldUsage(result.usage, usage as NonNullable<R['usage']>[])
  }
  if (result.status === 'ok') await ports.recordSpend(result.usage)
  if (result.status === 'ok') ports.afterDelivered(result)
  ports.traceEnd(result.status)
  return result
}

// ---------------------------------------------------------------- a tool loop that stopped

/** What a tool loop that stopped says: it wants an approval (a staged write, command, email or batch confirmation), or it gave up. */
export type LoopStop =
  | { kind: 'needs_approval'; reason: string; pendingActionId: string; pendingActionKind: 'write' | 'shell' | 'email' | 'batch' }
  | { kind: 'escalated'; reason: string }

export interface LoopStopPorts<R> {
  /** True for a stop reached again while resuming an earlier one: its user message was already recorded. */
  resumed: boolean
  appendUserMessage(): Promise<unknown>
  trace(event: PlainStageTraceEvent): void
  approvalRequested(content: string): void
  /** The approval skip switch: approve at once. */
  skipPermissions: boolean
  /**
   * The plan this turn runs under and the step that was running, for the narrow per-plan trust exception: only an action proposed while the
   * trust-approved plan's own currently running step runs is applied without a prompt. Never for a batch confirmation (a cost pacing step).
   */
  trust: { plan: { trustApprovedSteps?: boolean; tasks: { id: string }[] } | null | undefined; currentTaskId: string | undefined }
  /** Applies the staged action as if the person had approved it. */
  approve(pendingActionId: string): Promise<R>
  needsApproval(stop: Extract<LoopStop, { kind: 'needs_approval' }>): R
  escalated(stop: Extract<LoopStop, { kind: 'escalated' }>): R
}

/**
 * A tool loop that stopped, as the turn's result: a staged action waits for approval (unless the skip switch or the plan's trust applies,
 * which approve it at once), or the loop gave up and the turn is escalated.
 */
export async function resolveLoopStop<R>(stop: LoopStop, ports: LoopStopPorts<R>): Promise<R> {
  if (!ports.resumed) await ports.appendUserMessage()
  if (stop.kind === 'needs_approval') {
    ports.approvalRequested(`${stop.pendingActionKind} ${stop.pendingActionId}: ${stop.reason}`)
    // A tool-call-level gate: consequential whatever the classifier made of the message text.
    classifyAndTraceExecutionMode((e) => ports.trace(e), { isPlanCancelBypass: false, isBatchResearch: false, isTrivial: false, requiresApproval: true })
    if (ports.skipPermissions) return ports.approve(stop.pendingActionId)
    const { plan, currentTaskId } = ports.trust
    if (stop.pendingActionKind !== 'batch' && plan?.trustApprovedSteps === true && currentTaskId !== undefined && plan.tasks.some((t) => t.id === currentTaskId)) {
      ports.trace({ kind: 'plan_trust_auto_applied', pendingActionKind: stop.pendingActionKind, taskId: currentTaskId })
      return ports.approve(stop.pendingActionId)
    }
    return ports.needsApproval(stop)
  }
  ports.trace({ kind: 'escalation', reason: stop.reason })
  return ports.escalated(stop)
}

// ---------------------------------------------------------------- resumes

/** Resumes a staged action by id. A further pause is turned into a result by the app's resume options. */
export async function runResumeActionStage<R extends { status: string }>(p: {
  pendingActionId: string | undefined
  approved: boolean | undefined
  resolve(pendingActionId: string): Promise<R>
  completeGoalThread(): Promise<unknown>
}): Promise<TurnStageOutcome<R>> {
  if (!p.pendingActionId) return proceedTurn()
  const resumed = await p.resolve(p.pendingActionId)
  // The approvals the request was waiting on are all applied: its goal thread is finished, not "no tasks yet".
  if (p.approved && resumed.status === 'ok') await p.completeGoalThread()
  return finishTurn(resumed)
}

/**
 * Resolves a staged clarification. A question raised while a plan was being drafted is answered by the drafting call; any other is
 * validated and resumed (or handed to the ordinary turn: the answer then becomes the turn's message).
 */
export async function runResumeClarificationStage<R>(p: {
  pendingClarificationId: string | undefined
  isDraftingAsk(id: string): Promise<boolean>
  resolveDraftingAsk(id: string): R | Promise<R>
  resolveAsk(id: string): Promise<R | { fallThrough: true; answerText: string }>
}): Promise<{ done: true; result: R } | { done: false; userMessage?: string }> {
  if (!p.pendingClarificationId) return { done: false }
  if (await p.isDraftingAsk(p.pendingClarificationId)) return { done: true, result: await p.resolveDraftingAsk(p.pendingClarificationId) }
  const resolved = await p.resolveAsk(p.pendingClarificationId)
  if (!(typeof resolved === 'object' && resolved !== null && 'fallThrough' in resolved)) return { done: true, result: resolved as R }
  return { done: false, userMessage: (resolved as { answerText: string }).answerText }
}

/** Resolves a staged plan approval: a terminal result (stale id, no decision, a failed edit) or a fall-through to the ordinary pipeline. */
export async function runResumePlanApprovalStage<R>(p: {
  planApprovalId: string | undefined
  resolve(id: string): Promise<R | { fallThrough: true }>
}): Promise<TurnStageOutcome<R>> {
  if (!p.planApprovalId) return proceedTurn()
  const outcome = await p.resolve(p.planApprovalId)
  return typeof outcome === 'object' && outcome !== null && 'fallThrough' in outcome ? proceedTurn() : finishTurn(outcome as R)
}
