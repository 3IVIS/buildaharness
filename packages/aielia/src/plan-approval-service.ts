import type { AssistantSession } from './assistant-session.js'
import type { PlanService } from './plan-service.js'
import type { PlanRecord } from './plan-store.js'
import type { AssistantTurnResult } from './assistant-types.js'
import type { TraceEvent } from './trace-events.js'
import { resolvePlanApproval } from '@buildaharness/runtime'

/**
 * `'approve_trusted'` (plan mode's P10) is structurally its own decision, not a modifier on
 * `'approve'`/`'approve_with_edits'` — it carries no `edits` of its own and, like plain
 * `'approve'`, activates the plan as staged, just with `PlanRecord.trustApprovedSteps` also set
 * (see resolvePendingPlanApproval below and INV-36).
 */
export type { PlanDecision, PlanApprovalEdits } from '@buildaharness/runtime'
import type { PlanDecision, PlanApprovalEdits } from '@buildaharness/runtime'

/**
 * `PlanApprovalService.resolvePendingPlanApproval`'s result: either a terminal
 * `AssistantTurnResult` (stale/missing staged plan, no decision supplied, or a failed
 * approve/approve-with-edits — fail closed, `mode` left exactly as staged) or `{ fallThrough:
 * true }`, meaning the plan record has already been updated (activated, or discarded) and
 * `assistant.ts`'s `runTurn` should keep going with the *same originating message* through the
 * ordinary pipeline below, per this phase's own scope: approve lets that pipeline pick up the
 * now-`active` plan exactly the way a freshly template-matched plan already does today
 * (`TurnInterpreter.resolveTasks` -> `loadActivePlan` -> `initialTasks`, regardless of what the
 * message itself says, short of a cancel/abandon match) — no new execution-driving code needed,
 * just reusing what already runs a plan's first task the moment it becomes `active`. Decline
 * falls through the same way, but with no plan active at all.
 */
export type PlanApprovalOutcome = { fallThrough: true } | AssistantTurnResult

/** A staged plan as a surface shows it again after the conversation was left or the app restarted. */
export interface PendingPlanView {
  planApprovalId: string
  planApproval: NonNullable<AssistantTurnResult['planApproval']>
  userMessage: string
}

function snapshotOf(plan: PlanRecord): NonNullable<AssistantTurnResult['planApproval']> {
  return {
    templateName: plan.templateName,
    successCriteria: plan.successCriteria,
    rationale: plan.rationale,
    tasks: plan.tasks.map((t) => ({ id: t.id, description: t.description, riskLevel: t.riskLevel })),
    reviewNotes: plan.reviewNotes,
  }
}

/**
 * Owns plan mode's P2 mandatory whole-plan approval gate — mirrors ActionApprovalService's
 * "resolved by ID, never re-derived" staging pattern (T4 of the file-tools plan), the same model
 * AskClarificationService (Q2) already follows. Every drafted plan passes through here exactly
 * once, regardless of risk (Section 5b-2: no risk-tiered skip) — `PlanDraftingService` calls
 * `stageAndRespond` the moment a revision's `readyForApproval` is true, and
 * `assistant.ts`'s `runTurn` calls `resolvePendingPlanApproval` whenever a turn carries a
 * `planApprovalId`, before `planMode.active` is even checked (mirrors where `pendingActionId`/
 * `pendingClarificationId` are checked).
 */
export class PlanApprovalService {
  constructor(
    private readonly planService: PlanService,
    private readonly session: AssistantSession,
    private readonly onTrace: ((event: TraceEvent) => void) | undefined,
  ) {}

  /** Stages `plan` for approval and returns the `needs_plan_approval` result — the PlanDraftingService counterpart to AskClarificationService.stageAndRespond. */
  async stageAndRespond(sessionId: string, transcriptKey: string, plan: PlanRecord, userMessage: string): Promise<AssistantTurnResult> {
    const staged = await this.planService.stagePlanForApproval(sessionId, plan)
    await this.session.appendTranscriptMessage(sessionId, transcriptKey, { role: 'user', content: userMessage })
    this.onTrace?.({ kind: 'escalation', reason: `needs_plan_approval: ${staged.tasks.length} task(s) staged for approval` })
    return {
      status: 'needs_plan_approval',
      reply: null,
      planApprovalId: staged.planApprovalId,
      planApproval: snapshotOf(staged),
    }
  }

  /** The plan still waiting for a decision, read from the stored record; undefined when there is none. */
  async pending(sessionId: string): Promise<PendingPlanView | undefined> {
    const plan = await this.planService.loadPlanRecord(sessionId)
    if (plan?.mode !== 'awaiting_approval' || !plan.planApprovalId) return undefined
    // The message the plan answers, which an approval runs on with: the latest one without a reply (later ones are answered with "already staged").
    const said = (await this.session.getTranscript(sessionId)).filter((m, i, all) => m.role === 'user' && all[i + 1]?.role !== 'assistant')
    return { planApprovalId: plan.planApprovalId, planApproval: snapshotOf(plan), userMessage: said.at(-1)?.content ?? plan.successCriteria }
  }

  /**
   * Resolves a staged plan by ID — validates it's still exactly the plan that was staged (a
   * stale/unknown `planApprovalId` resolves to a no-op `ok`, same as
   * AskClarificationService.resolvePendingClarification's own stale-ID handling), then applies
   * the caller's decision. Fail-closed (Protected Invariants) on every failure path: no decision,
   * or a throwing edit/activation step, leaves `mode: 'awaiting_approval'` untouched and returns a
   * new `needs_plan_approval` result rather than silently advancing or discarding the plan.
   */
  async resolvePendingPlanApproval(
    sessionId: string,
    planApprovalId: string,
    decision: PlanDecision | undefined,
    edits: PlanApprovalEdits | undefined,
    // Phase 5 — the GoalThread this staged plan belongs to, when the caller (assistant.ts)
    // resolved one from an active goal graph; forwarded only to `exitPlanMode` below, mirroring
    // PlanDraftingService's own threadId forwarding. Undefined preserves the exact original
    // session-global key (INV-43).
    threadId?: string,
  ): Promise<PlanApprovalOutcome> {
    const resolution = await resolvePlanApproval<PlanRecord>(
      { planApprovalId, decision, edits },
      {
        load: () => this.planService.loadPlanRecord(sessionId),
        abandon: (plan) => this.planService.abandonPlan(sessionId, plan),
        cancelTask: (plan, taskId) => this.planService.cancelPlanTask(sessionId, plan, taskId),
        editTask: (plan, taskId, description) => this.planService.editPlanTask(sessionId, plan, taskId, description),
        activate: (plan) => this.planService.activatePlanRecord(sessionId, plan),
        // P10: the one narrow, explicit, per-plan opt-in exception to "write/shell stay gated by default" (Protected
        // Invariants) — see PlanRecord.trustApprovedSteps's doc comment and INV-36. Never set for plain
        // 'approve'/'approve_with_edits'.
        trust: (plan) => ({ ...plan, trustApprovedSteps: true }),
      },
    )
    // The decision logic (stale id, unknown decision, validate every edit before writing any, fail closed with the plan still
    // awaiting approval) is the shared `plan_approval` part; what each outcome shows is this service's.
    switch (resolution.kind) {
      case 'stale':
        return { status: 'ok', reply: 'That plan is no longer pending approval — nothing to resolve.' }
      case 'no_decision':
        return { status: 'needs_plan_approval', reply: null, reason: 'No decision was provided.', planApprovalId, planApproval: snapshotOf(resolution.plan) }
      case 'unrecognised':
        return {
          status: 'needs_plan_approval',
          reply: null,
          reason: `Unrecognised decision: ${String(resolution.decision).slice(0, 40)}.`,
          planApprovalId,
          planApproval: snapshotOf(resolution.plan),
        }
      case 'failed':
        return {
          status: 'needs_plan_approval',
          reply: null,
          reason: "Couldn't apply the approval — the plan is still awaiting approval.",
          planApprovalId,
          planApproval: snapshotOf(resolution.plan),
        }
      case 'declined':
      case 'approved':
        break
    }

    await this.session.exitPlanMode(sessionId, threadId)
    return { fallThrough: true }
  }
}
