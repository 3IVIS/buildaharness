// Reading a message at the start of a turn: the per-task plan cancel that needs no classification, the classification, the reminder fallback,
// the question that asks before a consequential guess is staged, and the approval gate; then which tasks the turn runs (the single task, a
// decomposition, the active plan's steps, an optional reframe of the description). Shared part (parts.turn_interpretation); the model calls, the
// plan store and the wording of a result are the app's, reached through ports.
import type { TokenUsage } from '../llm-client'

/** The fields of a classification the reading looks at. */
export interface InterpretedClassification {
  riskLevel: string
  isReminderRequest?: boolean
  isAbandonRequest?: boolean
  matchedPlanTemplate?: string | null
}

export type TurnInterpretation<R, Cl, Plan> =
  | { kind: 'bypass'; result: R; transcriptAppend: { user: string; assistant: string }; planUpdatedTrace: { templateName: string | null; completionPct: number } }
  | { kind: 'needs_approval'; classification: Cl; result: R }
  | { kind: 'needs_question'; classification: Cl; result: R }
  | { kind: 'proceed'; classification: Cl; planForCancelCheck: Plan | null }

export interface InterpretParams<Msg, Cl> {
  userMessage: string
  sessionId: string
  toolLoopWillRun: boolean
  approved: boolean
  dangerouslySkipPermissions: boolean
  onUsage: (usage: TokenUsage) => void
  recentTranscript?: Msg[]
  standingConstraints?: string[]
  knownFactKeys?: { key: string; text: string }[]
  inheritedClassification?: Cl
}

export interface InterpretPorts<R, Cl extends InterpretedClassification, Plan, Msg, Match extends { taskId: string }> {
  loadActivePlan(sessionId: string): Promise<Plan | null>
  /** The plan task a message cancels, if it does. */
  matchTaskCancel(userMessage: string, plan: Plan): Match | null
  cancelTask(sessionId: string, plan: Plan, taskId: string): Promise<Plan>
  /** The result and reply of a cancel, and what the plan trace says (the app's wording and result shape). */
  cancelOutcome(updatedPlan: Plan, match: Match): { result: R; reply: string; planUpdated: { templateName: string | null; completionPct: number } }
  /** The one classification call, given whether a plan is active; an audit retry passes its inherited one through `inherit`. */
  classify(input: { userMessage: string; hasActivePlan: boolean; standingConstraints?: string[]; knownFactKeys?: { key: string; text: string }[]; onUsage: (usage: TokenUsage) => void }): Promise<Cl>
  inherit(classification: Cl): Cl
  /** The approval decision recomputed from the classification's own signals. */
  approvalDecision(classification: Cl): 'ALLOW' | 'REQUIRE_APPROVAL'
  createReminder(userMessage: string): Promise<unknown>
  /** Whether the request names no specific action; the question to ask when it does not. */
  checkAmbiguity(userMessage: string, recentTranscript: Msg[], onUsage: (usage: TokenUsage) => void): Promise<{ ambiguous: boolean; question?: string }>
  ambiguityGuardEnabled: boolean
  questionResult(classification: Cl, question: string): R
  approvalResult(classification: Cl): R
}

/** The front of a turn as a decision: a plan cancel, a question, an approval wait, or go on. It writes no transcript and traces nothing. */
export async function interpretIntentWithPorts<R, Cl extends InterpretedClassification, Plan, Msg, Match extends { taskId: string }>(
  params: InterpretParams<Msg, Cl>,
  ports: InterpretPorts<R, Cl, Plan, Msg, Match>,
): Promise<TurnInterpretation<R, Cl, Plan>> {
  const { userMessage, sessionId, toolLoopWillRun, approved, dangerouslySkipPermissions, onUsage, recentTranscript, standingConstraints, knownFactKeys, inheritedClassification } = params
  // A per-task plan cancel is internal bookkeeping, handled before the classification call so it spends nothing.
  const planForCancelCheck = await ports.loadActivePlan(sessionId)
  if (planForCancelCheck) {
    const match = ports.matchTaskCancel(userMessage, planForCancelCheck)
    if (match) {
      const updatedPlan = await ports.cancelTask(sessionId, planForCancelCheck, match.taskId)
      const outcome = ports.cancelOutcome(updatedPlan, match)
      return { kind: 'bypass', result: outcome.result, transcriptAppend: { user: userMessage, assistant: outcome.reply }, planUpdatedTrace: outcome.planUpdated }
    }
  }
  const classification = inheritedClassification
    ? ports.inherit(inheritedClassification)
    : await ports.classify({ userMessage, hasActivePlan: planForCancelCheck !== null, standingConstraints, knownFactKeys, onUsage })
  const decision = ports.approvalDecision(classification)
  // A reminder-shaped medium request stores a record at once (detection, not gating), only when no tool loop will offer the reminder tool itself.
  if (!toolLoopWillRun && classification.riskLevel === 'MEDIUM' && classification.isReminderRequest && decision === 'ALLOW') {
    await ports.createReminder(userMessage)
  }
  // Ask before staging: the message-level gate is always checked, the tool-loop case only when the guard is on. An unknown risk (the classifier
  // failed) stays on the approval gate, and an explicit go-ahead is never re-questioned.
  const messageGate = decision === 'REQUIRE_APPROVAL'
  if (
    (ports.ambiguityGuardEnabled || messageGate) &&
    !approved &&
    !dangerouslySkipPermissions &&
    classification.riskLevel !== 'UNKNOWN' &&
    (messageGate || (ports.ambiguityGuardEnabled && toolLoopWillRun && (classification.riskLevel === 'MEDIUM' || classification.riskLevel === 'HIGH')))
  ) {
    const check = await ports.checkAmbiguity(userMessage, recentTranscript ?? [], onUsage)
    if (check.ambiguous) return { kind: 'needs_question', classification, result: ports.questionResult(classification, check.question as string) }
  }
  if (decision === 'REQUIRE_APPROVAL' && !approved && !dangerouslySkipPermissions) {
    return { kind: 'needs_approval', classification, result: ports.approvalResult(classification) }
  }
  return { kind: 'proceed', classification, planForCancelCheck }
}

export interface ResolvedTasks<T, Plan> {
  initialTasks: T[]
  activePlan: Plan | null
  planClassifiedTrace?: { isCandidate: boolean; matchedTemplate: string | null }
}

export interface ResolveTaskItem { id: string; description: string; depends_on: string[] }

export interface ResolveTasksPorts<T, Cl extends InterpretedClassification, Plan> {
  /** The AUDIT_DECOMPOSITION switch, read once per call. */
  decompositionOn(): boolean
  /** Tasks from plain items under the classification's risk. */
  tasksFromItems(items: ResolveTaskItem[], classification: Cl): T[]
  decomposedItems(classification: Cl): ResolveTaskItem[] | null | undefined
  /** The active plan's steps for a run (a failed step gets another attempt). */
  planTasks(plan: Plan): T[]
  abandonRequested(classification: Cl): boolean
  abandonPlan(sessionId: string, plan: Plan): Promise<unknown>
  looksLikeCodingFact(userMessage: string): boolean
  reframeAllowed(classification: Cl, taskCount: number): boolean
  reframe(userMessage: string, onUsage: (usage: TokenUsage) => void): Promise<string | null | undefined>
  taskId(task: T): string
}

/** Which tasks a (non-trivial) turn runs. */
export async function resolveTasksWithPorts<T, Cl extends InterpretedClassification, Plan>(
  params: { userMessage: string; sessionId: string; classification: Cl; planForCancelCheck: Plan | null; onUsage: (usage: TokenUsage) => void; planQuestion?: boolean },
  ports: ResolveTasksPorts<T, Cl, Plan>,
): Promise<ResolvedTasks<T, Plan>> {
  const { userMessage, sessionId, classification, planForCancelCheck, onUsage, planQuestion = false } = params
  const decompose = ports.decompositionOn()
  const single = (description: string): T[] => ports.tasksFromItems([{ id: 'respond', description, depends_on: [] }], classification)
  let initialTasks = single(userMessage)
  const decomposed = decompose ? ports.decomposedItems(classification) : null
  if (decomposed) initialTasks = ports.tasksFromItems(decomposed, classification)

  // An active plan takes precedence over re-classifying every turn; an abandon request is only ever true when a plan was active.
  let activePlan: Plan | null = planForCancelCheck
  if (activePlan && ports.abandonRequested(classification)) {
    await ports.abandonPlan(sessionId, activePlan)
    activePlan = null
  }
  let planClassifiedTrace: ResolvedTasks<T, Plan>['planClassifiedTrace']
  if (activePlan && planQuestion) {
    // A question about the plan is one ordinary turn: the plan stays (so the result reports its status) but its tasks are not re-run.
    initialTasks = single(userMessage)
  } else if (activePlan) {
    initialTasks = ports.planTasks(activePlan)
  } else {
    planClassifiedTrace = { isCandidate: (classification.matchedPlanTemplate ?? null) !== null, matchedTemplate: classification.matchedPlanTemplate ?? null }
  }
  // The reframe is a new model call, so it needs the keyword AND a non-low risk (the precondition for the trail belief that makes it matter).
  if (
    decompose &&
    ports.reframeAllowed(classification, initialTasks.length) &&
    initialTasks.length === 1 &&
    ports.taskId(initialTasks[0]) === 'respond' &&
    classification.riskLevel !== 'LOW' &&
    ports.looksLikeCodingFact(userMessage)
  ) {
    const reframed = await ports.reframe(userMessage, onUsage)
    if (reframed) initialTasks = single(reframed)
  }
  return { initialTasks, activePlan, planClassifiedTrace }
}
