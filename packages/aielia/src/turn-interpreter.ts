import { planTasksForRun } from './plan-question.js'
import { quotableRequest } from './attachments.js'
import type { Task } from '@buildaharness/harness'
import { interpretIntentWithPorts, resolveTasksWithPorts, type InterpretParams, type TurnInterpretationOf, type ResolvedTasksOf, type ILLMClient, type TokenUsage, type ReminderStore, type ChatMessage } from '@buildaharness/runtime'
import { checkRequestAmbiguity } from './ambiguity-guard.js'
import type { AmbiguityGuardMode } from './ambiguity-guard-flag.js'
import { classifyTurnIntent, classificationForAuditRetry, type TurnIntentClassification } from './turn-intent-classifier.js'
import { evaluateTurnPolicy, evaluateAbandonPolicy } from './turn-policy.js'
import type { PlanRecord } from './plan-store.js'
import { PlanService } from './plan-service.js'
import { toHarnessTasks, toTaskRiskLevel, planTaskRiskLevel } from './task-mapping.js'
import type { AssistantTurnResult } from './assistant-types.js'

/**
 * `AUDIT_DECOMPOSITION` gate — feature-value audit (Phase C4 of the internal plan). Default
 * **OFF** since H1 (2026-11-20; no positive regime found, hook never fired in the cost slice): unset / empty / falsy
 * takes the single-task path. A truthy value (`1` / `true` / `on` / `yes` / `enabled`) restores the classifier's
 * `decomposedTasks` graph. The single-task path is: the raw user message as one `respond` task, no decomposition. The classifier call itself is untouched (it also produces the intent/risk fields
 * every arm needs). Read at exactly one call site — the top of `resolveTasks()` below. An active
 * plan's own tasks are not decomposition and are unaffected. Same shape as
 * `semanticContradictionEnabled()` (contradiction-checker.ts).
 */
export function decompositionEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_DECOMPOSITION ?? '').trim().toLowerCase()
  // Default OFF since H1 (2026-11-20): no positive regime was found; unset or empty means the single-task path.
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(raw)
}

/**
 * The front portion of runTurn (the classification, the risk gate, and decomposition/plan resolution) as a decision-maker.
 * The order and conditions are the shared `turn_interpretation` part's; this class gives it the app's model calls, plan service and wording.
 * Does NOT append to the transcript or call onTrace itself: every variant carries what the sequencer (assistant.ts) needs to do both.
 */
export type TurnInterpretation = TurnInterpretationOf<AssistantTurnResult, TurnIntentClassification, PlanRecord>

export type ResolvedTasks = ResolvedTasksOf<Task, PlanRecord>

export class TurnInterpreter {
  constructor(
    private readonly llmClient: ILLMClient,
    private readonly model: () => string | undefined,
    private readonly planService: PlanService,
    private readonly reminderStore: ReminderStore,
    private readonly ambiguityGuardMode: AmbiguityGuardMode = 'disabled',
  ) {}

  /** Set by the assistant each turn: "Just answer" stores no reminder. */
  answerOnly = false

  interpretIntent(params: InterpretParams<ChatMessage, TurnIntentClassification>): Promise<TurnInterpretation> {
    const ps = this.planService
    // Set when the model could not be called at all, so there is no judgment to ask the person about.
    let callFailure: { error: unknown } | undefined
    return interpretIntentWithPorts<AssistantTurnResult, TurnIntentClassification, PlanRecord, ChatMessage>(params, {
      loadActivePlan: (sessionId) => ps.loadActivePlan(sessionId),
      // The single consolidated classification call (turn-intent-classifier.ts).
      classify: (input) => classifyTurnIntent(input.userMessage, this.llmClient, { hasActivePlan: input.hasActivePlan, standingConstraints: input.standingConstraints, knownFactKeys: input.knownFactKeys }, this.model(), input.onUsage, (error) => { callFailure = { error } }),
      inherit: classificationForAuditRetry,
      // Phase D3: recomputed from the classification's own signals via turn-policy.ts, not trusted off classification.requiresApproval.
      approvalDecision: (c) => evaluateTurnPolicy({ riskHint: c.riskLevel, isBulkReminderRequest: c.isBulkReminderRequest }).decision,
      // v1 stores raw text with no time parsing (dueAt: null) — see ReminderStore's doc comment.
      createReminder: async (message) => (this.answerOnly ? undefined : this.reminderStore.create(message, null)),
      checkAmbiguity: (message, recent, onUsage) => checkRequestAmbiguity(message, this.llmClient, recent, this.model(), onUsage),
      ambiguityGuardEnabled: this.ambiguityGuardMode === 'enabled',
      questionResult: (c, question) => ({ status: 'ok', reply: question, riskLevel: c.riskLevel, stepsUsed: 0, harnessSkipped: true }),
      // Deliberately not persisted to the transcript: the outcome is not known yet (see the sequencer).
      // A model that cannot be reached is an error to say, not an action to approve: the turn fails here, before anything is run or staged.
      // A model that answered unusably is still the fail-safe UNKNOWN approval.
      approvalResult: (c) => {
        if (callFailure) throw callFailure.error
        return { status: 'needs_approval', reply: null, reason: c.riskReason, riskLevel: c.riskLevel, plannedActions: c.plannedActions ?? [] }
      },
    })
  }

  /** Decomposition/plan-template resolution: only called for a turn known NOT to be trivial, so a trivial turn never pays for it. */
  resolveTasks(params: { userMessage: string; sessionId: string; classification: TurnIntentClassification; planForCancelCheck: PlanRecord | null; onUsage: (usage: TokenUsage) => void; planQuestion?: boolean }): Promise<ResolvedTasks> {
    // The task is named by what was typed, not by the text of attached files: a turn that gives up quotes the task's name back.
    return resolveTasksWithPorts<Task, TurnIntentClassification, PlanRecord>({ ...params, userMessage: quotableRequest(params.userMessage) }, {
      decompositionOn: () => decompositionEnabled(),
      tasksFromItems: (items, c) => toHarnessTasks(items, toTaskRiskLevel(c.riskLevel)),
      decomposedItems: (c) => c.decomposedTasks,
      // A failed step gets another attempt (and the reason it was rejected) rather than stranding the run.
      planTasks: (plan) => toHarnessTasks(planTasksForRun(plan.tasks), planTaskRiskLevel),
      abandonRequested: (c) => evaluateAbandonPolicy({ hasActivePlan: true, abandonHint: c.isAbandonRequest }),
      abandonPlan: (sessionId, plan) => this.planService.abandonPlan(sessionId, plan),
    })
  }
}
