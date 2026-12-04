import { planTasksForRun } from './plan-question.js'
import type { Task } from '@buildaharness/harness'
import { interpretIntentWithPorts, resolveTasksWithPorts, type InterpretParams, type TurnInterpretationOf, type ResolvedTasksOf, type ILLMClient, type TokenUsage, type ReminderStore, type ChatMessage } from '@buildaharness/runtime'
import { checkRequestAmbiguity } from './ambiguity-guard.js'
import type { AmbiguityGuardMode } from './ambiguity-guard-flag.js'
import { classifyTurnIntent, classificationForAuditRetry, type TurnIntentClassification } from './turn-intent-classifier.js'
import { evaluateTurnPolicy, evaluateAbandonPolicy } from './turn-policy.js'
import { looksLikeCodingFact } from './contradiction-checker.js'
import { reframeTaskDescriptionWithLLM } from './decomposition-classifier.js'
import type { PlanRecord } from './plan-store.js'
import { deriveConsequentialTools, type LayerPolicyMode } from '@buildaharness/harness'
import { TOOL_EFFECT_CLASS } from './tool-effect-class.js'
import { resolveEscalationPlan, decompositionReframeEnabled } from './layer-policy-wiring.js'
import { PlanService } from './plan-service.js'
import { toHarnessTasks, toTaskRiskLevel, planTaskRiskLevel } from './task-mapping.js'
import type { AssistantTrace, AssistantTurnResult } from './assistant-types.js'

/**
 * `AUDIT_DECOMPOSITION` gate — feature-value audit (Phase C4 of the internal plan). Default
 * **OFF** since H1 (2026-11-20; no positive regime found, hook never fired in the cost slice): unset / empty / falsy
 * takes the single-task path. A truthy value (`1` / `true` / `on` / `yes` / `enabled`) restores the classifier's
 * `decomposedTasks` graph and the single-task `reframeTaskDescriptionWithLLM` call. The single-task path is: the raw user message as one `respond` task, no decomposition, no
 * reframe call. The classifier call itself is untouched (it also produces the intent/risk fields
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
 * The front portion of runTurn (plan-cancel bypass, the classification, the risk gate, and decomposition/plan resolution) as a decision-maker.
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
    // AL8b: routes the single-task reframe LLM call through the layer policy (static => today's behaviour).
    private readonly layerPolicyMode: LayerPolicyMode = 'static',
  ) {}

  /** AL8b: decomposition-reframe policy decision; any error => today's behaviour (allowed). */
  private reframePolicyAllows(classification: { riskLevel: string; isTrivial?: boolean }, taskCount: number): boolean {
    if (this.layerPolicyMode !== 'adaptive') return true
    try {
      const plan = resolveEscalationPlan(
        this.layerPolicyMode,
        { riskLevel: toTaskRiskLevel(classification.riskLevel as never), taskCount, hasDurablePlan: false, consequentialTools: deriveConsequentialTools(Object.keys(TOOL_EFFECT_CLASS), TOOL_EFFECT_CLASS), isTrivial: classification.isTrivial },
        undefined,
      )
      return decompositionReframeEnabled(plan)
    } catch {
      return true
    }
  }

  interpretIntent(params: InterpretParams<ChatMessage, TurnIntentClassification>): Promise<TurnInterpretation> {
    const ps = this.planService
    return interpretIntentWithPorts<AssistantTurnResult, TurnIntentClassification, PlanRecord, ChatMessage, { taskId: string; taskDescription: string }>(params, {
      loadActivePlan: (sessionId) => ps.loadActivePlan(sessionId),
      matchTaskCancel: (message, plan) => ps.matchTaskCancelAttempt(message, plan),
      cancelTask: (sessionId, plan, taskId) => ps.cancelPlanTask(sessionId, plan, taskId),
      cancelOutcome: (updatedPlan, match) => {
        const next = ps.nextPendingTask(updatedPlan)
        const reply = next
          ? `Cancelled "${match.taskDescription}". Continuing with the rest of the plan — next up: ${next.description}`
          : `Cancelled "${match.taskDescription}". That was the last remaining task, so the plan is complete.`
        const completionPct = ps.planCompletionPct(updatedPlan)
        const skippedTrace: AssistantTrace = { nodeExecutionOrder: [], verificationHealth: { strength: 0, feasibility: 0 }, layerActivity: [] }
        const result: AssistantTurnResult = {
          status: 'ok',
          reply,
          riskLevel: 'LOW',
          stepsUsed: 0,
          harnessSkipped: true,
          trace: skippedTrace,
          planStatus: {
            templateName: updatedPlan.templateName,
            successCriteria: updatedPlan.successCriteria,
            completionPct,
            tasks: updatedPlan.tasks.map((t) => ({ id: t.id, description: t.description, status: t.cancelled ? 'CANCELLED' : t.status })),
          },
        }
        return { result, reply, planUpdated: { templateName: updatedPlan.templateName, completionPct } }
      },
      // The single consolidated classification call (turn-intent-classifier.ts).
      classify: (input) => classifyTurnIntent(input.userMessage, this.llmClient, { hasActivePlan: input.hasActivePlan, standingConstraints: input.standingConstraints, knownFactKeys: input.knownFactKeys }, this.model(), input.onUsage),
      inherit: classificationForAuditRetry,
      // Phase D3: recomputed from the classification's own signals via turn-policy.ts, not trusted off classification.requiresApproval.
      approvalDecision: (c) => evaluateTurnPolicy({ riskHint: c.riskLevel, isBulkReminderRequest: c.isBulkReminderRequest }).decision,
      // v1 stores raw text with no time parsing (dueAt: null) — see ReminderStore's doc comment.
      createReminder: (message) => this.reminderStore.create(message, null),
      checkAmbiguity: (message, recent, onUsage) => checkRequestAmbiguity(message, this.llmClient, recent, this.model(), onUsage),
      ambiguityGuardEnabled: this.ambiguityGuardMode === 'enabled',
      questionResult: (c, question) => ({ status: 'ok', reply: question, riskLevel: c.riskLevel, stepsUsed: 0, harnessSkipped: true }),
      // Deliberately not persisted to the transcript: the outcome is not known yet (see the sequencer).
      approvalResult: (c) => ({ status: 'needs_approval', reply: null, reason: c.riskReason, riskLevel: c.riskLevel }),
    })
  }

  /** Decomposition/plan-template resolution: only called for a turn known NOT to be trivial, so a trivial turn never pays for it. */
  resolveTasks(params: { userMessage: string; sessionId: string; classification: TurnIntentClassification; planForCancelCheck: PlanRecord | null; onUsage: (usage: TokenUsage) => void; planQuestion?: boolean }): Promise<ResolvedTasks> {
    return resolveTasksWithPorts<Task, TurnIntentClassification, PlanRecord>(params, {
      decompositionOn: () => decompositionEnabled(),
      tasksFromItems: (items, c) => toHarnessTasks(items, toTaskRiskLevel(c.riskLevel)),
      decomposedItems: (c) => c.decomposedTasks,
      // A failed step gets another attempt (and the reason it was rejected) rather than stranding the run.
      planTasks: (plan) => toHarnessTasks(planTasksForRun(plan.tasks), planTaskRiskLevel),
      abandonRequested: (c) => evaluateAbandonPolicy({ hasActivePlan: true, abandonHint: c.isAbandonRequest }),
      abandonPlan: (sessionId, plan) => this.planService.abandonPlan(sessionId, plan),
      looksLikeCodingFact,
      reframeAllowed: (c, n) => this.reframePolicyAllows(c, n),
      reframe: (message, onUsage) => reframeTaskDescriptionWithLLM(message, this.llmClient, this.model(), onUsage),
      taskId: (task) => task.id,
    })
  }
}
