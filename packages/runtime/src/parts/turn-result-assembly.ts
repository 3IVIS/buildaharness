// The result of a turn that ends ok, assembled in one fixed order for the three ways it can end: the fast path of a trivial turn, a plan-pacing pause
// and a harness run that finished. Each path writes what it must persist (the exchange, the plan, the goal thread) through the ports of
// parts.turn_results and returns the result. Shared part (parts.turn_result_assembly); the stores, the wording of a note and the shape of the claim
// are the app's, reached through ports, and the run's checkpoint or result is reduced to a `RunView` by the app.
import type { TokenUsage } from '../llm-client'
import { escalationReason, pacingReply, recordExchange, savePlanProgress, syncGoalThreadEvidence, type ExchangePorts, type GoalSyncPorts, type PlanProgressPorts } from './turn-results'

/** What the result needs from a finished or paused harness run. */
export interface RunView<Tasks, GTask, Evidence, ControlRaw, Health, Reason> {
  /** The run's final result; a string replaces the draft reply. */
  finalResult: unknown
  /** The task graph's tasks, for the plan (`planTasks`) and for the goal thread (`goalTasks`). */
  planTasks: Tasks
  goalTasks: GTask[]
  nodeExecutionOrder: string[]
  verificationHealth: Health
  stepsUsed: number
  evidence: Evidence
  controlState: ControlRaw
  escalationReason: Reason
  /** Text appended to the reply of a finished run (the unresolved constraint note), already rendered. */
  replySuffix?: string
}

export interface ResultAssemblyPorts<Cl extends { riskLevel: unknown }, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground> {
  exchange: ExchangePorts<Cl, Layer, Contra>
  planProgress: PlanProgressPorts<Plan, PTasks, Status>
  goalSync: GoalSyncPorts<Rec, Thread, GTask, Sugg>
  /** The next unfinished task of a plan, for the pacing question. */
  nextPendingTask(plan: Plan): { description: string } | undefined | null
  /** The sources as the result shows them (without the raw excerpts). */
  publicSources(sources: Source[] | undefined): Source[] | undefined
  /** The one-line risk state of the run's control state. */
  riskState(raw: ControlRaw): RiskState
  /** The note a plan run adds when it stopped on a rejected step; empty when there is none. */
  planStopNote(plan: Plan, taskNotes: Record<string, string> | undefined): string
  /** True when the reply already says the task was not accomplished. */
  alreadyNotAccomplished(reply: string): boolean
  buildAnswerClaim(input: { evidence: Evidence; verification: Verif | null; contradicted: boolean; verificationHealth: Health; grounding: Ground | undefined }): Claim
  /** Absent when grounding is off. */
  grounding?(input: { question: string; reply: string; sources: Source[] | undefined }, onUsage: ((usage: TokenUsage) => void) | undefined): Promise<Ground>
  /** The budget trace of a batch turn is carried unchanged; this type exists for inference only. */
  _budget?: Budget
}

export interface AssembleBase<Cl, Source, Budget> {
  sessionId: string
  transcriptKey: string
  userMessage: string
  draftReply: string
  classification: Cl
  sources: Source[] | undefined
  batchBudgetTrace: Budget | undefined
  usageTotal: TokenUsage | undefined
  onUsage?: (usage: TokenUsage) => void
}

interface PathInput<Cl, Source, Budget, Plan, Layer, Verif> extends AssembleBase<Cl, Source, Budget> {
  activePlan: Plan | null
  lastVerification: Verif | null
  layerActivity: Layer[]
  goalThreadId?: string
  taskNotes?: Record<string, string>
}

type Ports<Cl extends { riskLevel: unknown }, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground> = ResultAssemblyPorts<Cl, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground>

/** A turn that skipped the harness: no layer fired, so the trace is empty but present and every cell of the "Why?" view still renders. */
export async function assembleTrivialResult<Cl extends { riskLevel: unknown }, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground>(
  ports: Ports<Cl, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground>,
  p: AssembleBase<Cl, Source, Budget>,
) {
  // The facts check runs, and its contradictions are folded into the notice, before returning: a plain fact-stating message is the likeliest to take this path.
  const contradictionNotice = await recordExchange(ports.exchange, { sessionId: p.sessionId, transcriptKey: p.transcriptKey, userMessage: p.userMessage, reply: p.draftReply, classification: p.classification, layerActivity: [], onUsage: p.onUsage })
  const trace = { nodeExecutionOrder: [] as string[], verificationHealth: { strength: 0, feasibility: 0 }, layerActivity: [] as Layer[], batchBudget: p.batchBudgetTrace }
  return { status: 'ok' as const, reply: p.draftReply, riskLevel: p.classification.riskLevel as Cl['riskLevel'], stepsUsed: 0, harnessSkipped: true, trace, sources: ports.publicSources(p.sources), usage: p.usageTotal, contradictionNotice }
}

/** An intentional plan-pacing stop. The plan's statuses are saved first so the next turn starts from them, and the model's own answer stays in the reply. */
export async function assemblePausedResult<Cl extends { riskLevel: unknown }, Layer, Contra, Plan, PTasks, Status extends { completionPct: number }, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground, Reason>(
  ports: Ports<Cl, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground>,
  p: PathInput<Cl, Source, Budget, Plan, Layer, Verif>,
  run: RunView<PTasks, GTask, Evidence, ControlRaw, Health, Reason>,
) {
  // Under the one-loop flag the draft is deferred and stays '' unless a pause fires after the proposer has produced an answer, which the run holds as its final result.
  const reportedReply = typeof run.finalResult === 'string' ? run.finalResult : p.draftReply
  let planStatus: Status | undefined
  let reply = 'Paused.'
  let pausedNote: string | undefined
  if (p.activePlan) {
    const saved = await savePlanProgress(ports.planProgress, p.sessionId, p.activePlan, run.planTasks, p.taskNotes)
    planStatus = saved.planStatus
    // The model's own answer (already streamed) must not be dropped; persisting only the pacing note would record a reply the user never saw.
    ;({ reply, pausedNote } = pacingReply(reportedReply, ports.nextPendingTask(saved.plan)))
  }
  await syncGoalThreadEvidence(ports.goalSync, p.sessionId, p.goalThreadId, run.goalTasks, p.onUsage)
  const contradictionNotice = await recordExchange(ports.exchange, { sessionId: p.sessionId, transcriptKey: p.transcriptKey, userMessage: p.userMessage, reply, classification: p.classification, layerActivity: p.layerActivity, onUsage: p.onUsage })
  const trace = { nodeExecutionOrder: run.nodeExecutionOrder, verificationHealth: { ...run.verificationHealth }, layerActivity: p.layerActivity, batchBudget: p.batchBudgetTrace }
  const answerClaim = ports.buildAnswerClaim({
    evidence: run.evidence,
    verification: p.lastVerification,
    contradicted: contradictionNotice !== undefined,
    verificationHealth: trace.verificationHealth as Health,
    // The substantive answer, not the pacing note appended to it.
    grounding: await ports.grounding?.({ question: p.userMessage, reply: reportedReply, sources: p.sources }, p.onUsage),
  })
  return {
    status: 'ok' as const,
    reply,
    riskLevel: p.classification.riskLevel as Cl['riskLevel'],
    controlState: { riskState: ports.riskState(run.controlState), escalationReason: run.escalationReason },
    stepsUsed: run.stepsUsed,
    harnessSkipped: false,
    trace,
    sources: ports.publicSources(p.sources),
    planStatus,
    contradictionNotice,
    answerClaim,
    pausedNote,
    usage: p.usageTotal,
  }
}

/** A harness run that finished. The plan is written back only on this path, so a turn that aborted or errored leaves the stored plan as it was. */
export async function assembleSuccessResult<Cl extends { riskLevel: unknown }, Layer, Contra, Plan, PTasks, Status extends { completionPct: number }, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground, Reason>(
  ports: Ports<Cl, Layer, Contra, Plan, PTasks, Status, GTask, Rec, Thread, Sugg, Source, Verif, Claim, Health, ControlRaw, RiskState, Evidence, Budget, Ground>,
  p: PathInput<Cl, Source, Budget, Plan, Layer, Verif>,
  run: RunView<PTasks, GTask, Evidence, ControlRaw, Health, Reason>,
) {
  const controlState = { riskState: ports.riskState(run.controlState), escalationReason: run.escalationReason }
  const trace = { nodeExecutionOrder: run.nodeExecutionOrder, verificationHealth: { ...run.verificationHealth }, layerActivity: p.layerActivity, batchBudget: p.batchBudgetTrace }
  const baseReply = typeof run.finalResult === 'string' ? run.finalResult : p.draftReply
  // A plan run that stopped on a rejected step says so, unless the reply already is that news.
  const stopNote = p.activePlan && !ports.alreadyNotAccomplished(baseReply) ? ports.planStopNote(p.activePlan, p.taskNotes) : ''
  const reply = `${baseReply}${stopNote}${run.replySuffix ?? ''}`
  const contradictionNotice = await recordExchange(ports.exchange, { sessionId: p.sessionId, transcriptKey: p.transcriptKey, userMessage: p.userMessage, reply, classification: p.classification, layerActivity: p.layerActivity, onUsage: p.onUsage })
  let planStatus: Status | undefined
  if (p.activePlan) planStatus = (await savePlanProgress(ports.planProgress, p.sessionId, p.activePlan, run.planTasks, p.taskNotes)).planStatus
  await syncGoalThreadEvidence(ports.goalSync, p.sessionId, p.goalThreadId, run.goalTasks, p.onUsage)
  const answerClaim = ports.buildAnswerClaim({
    evidence: run.evidence,
    verification: p.lastVerification,
    contradicted: contradictionNotice !== undefined,
    verificationHealth: trace.verificationHealth as Health,
    grounding: await ports.grounding?.({ question: p.userMessage, reply, sources: p.sources }, p.onUsage),
  })
  return { status: 'ok' as const, reply, riskLevel: p.classification.riskLevel as Cl['riskLevel'], controlState, stepsUsed: run.stepsUsed, harnessSkipped: false, trace, sources: ports.publicSources(p.sources), planStatus, contradictionNotice, answerClaim, usage: p.usageTotal }
}

/** The result of an escalation: the reason (the supervisor's question with its choices, else the missing information), and the user message is recorded alone. */
export async function assembleEscalatedResult<Cl extends { riskLevel: unknown }>(
  ports: { appendUserMessage(sessionId: string, transcriptKey: string, userMessage: string): Promise<unknown>; traceEscalation(reason: string): void },
  p: { sessionId: string; transcriptKey: string; userMessage: string; blocker: { question?: string; options?: string[]; missing_info: string[]; reason: string }; classification: Cl },
) {
  await ports.appendUserMessage(p.sessionId, p.transcriptKey, p.userMessage)
  const reason = escalationReason(p.blocker)
  ports.traceEscalation(reason)
  // stepsUsed is 0: the only place it advances is the harness success path, which is fully inside the bridge's run.
  return { status: 'escalated' as const, reply: null, reason, riskLevel: p.classification.riskLevel as Cl['riskLevel'], stepsUsed: 0 }
}
