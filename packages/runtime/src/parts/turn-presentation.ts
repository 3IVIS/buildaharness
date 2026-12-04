// What to show for a finished turn, decided once for every surface: a reply with hints as data, an approval card, a clarification, a plan
// approval, an escalation or a cancel, each with the reason there is no harness trace. Shared part (parts.turn_presentation); the wording is the
// app's, given as `PresentationWording`, and the result shape is read structurally.

export interface PresentableResult<Risk, ActionKind extends string, Question, PlanApproval, NextStep> {
  status: 'ok' | 'cancelled' | 'needs_approval' | 'needs_clarification' | 'needs_plan_approval' | 'escalated'
  reply?: string | null
  reason?: string
  riskLevel?: Risk
  sources?: unknown[]
  planStatus?: { completionPct: number }
  contradictionNotice?: string
  reviewNotice?: string
  auditNotice?: string
  pausedNote?: string
  nextSteps?: NextStep[]
  harnessSkipped?: boolean
  pendingActionId?: string
  pendingActionKind?: ActionKind
  questions?: Question[]
  pendingClarificationId?: string
  planApprovalId?: string
  planApproval?: PlanApproval
}

export interface TurnHintsOf<NextStep> {
  sourcesCount?: number
  planCompletionPct?: number
  contradictionNotice?: string
  reviewNotice?: string
  auditNotice?: string
  pausedNote?: string
  nextSteps?: NextStep[]
}

export type PresentationOf<Risk, ActionKind extends string, Question, PlanApproval, NextStep> =
  | { kind: 'reply'; text: string; riskLevel?: Risk; hints: TurnHintsOf<NextStep>; noTraceReason?: string }
  | {
      kind: 'approval'
      scope: 'action' | 'message'
      reason: string
      riskLevel?: Risk
      pendingActionId?: string
      pendingActionKind?: ActionKind
      kindLabel?: string
      promptText?: string
      noTraceReason: string
    }
  | { kind: 'clarification'; questions: Question[]; pendingClarificationId: string; riskLevel?: Risk; noTraceReason: string }
  | { kind: 'plan_approval'; planApprovalId: string; planApproval?: PlanApproval; reason?: string; riskLevel?: Risk; noTraceReason: string }
  | { kind: 'escalation'; reason: string; noTraceReason: string }
  | { kind: 'cancelled'; noTraceReason: string }

export interface PresentationWording<ActionKind extends string> {
  defaults: { approval: string; escalation: string; clarification: string; missingPlanApprovalId: string }
  approvalLabels(kind: ActionKind | undefined): { kindLabel: string; promptText: string }
  noTrace: {
    fastPath: string
    stopped: string
    stagedAction(kindLabel: string): string
    messageApproval(): string
    planApproval(): string
    clarification(unanswerableReason?: string): string
    escalated(reason: string): string
  }
}

/** The presentation of a turn result. A resumed staged action's result is presented as a reply: the resume itself is the surface's business. */
export function presentResult<Risk, ActionKind extends string, Question, PlanApproval, NextStep>(
  result: PresentableResult<Risk, ActionKind, Question, PlanApproval, NextStep>,
  wording: PresentationWording<ActionKind>,
): PresentationOf<Risk, ActionKind, Question, PlanApproval, NextStep> {
  const { defaults, noTrace } = wording
  switch (result.status) {
    case 'ok':
      return {
        kind: 'reply',
        text: result.reply ?? '',
        riskLevel: result.riskLevel,
        hints: {
          sourcesCount: result.sources && result.sources.length > 0 ? result.sources.length : undefined,
          planCompletionPct: result.planStatus ? result.planStatus.completionPct : undefined,
          contradictionNotice: result.contradictionNotice,
          reviewNotice: result.reviewNotice,
          auditNotice: result.auditNotice,
          pausedNote: result.pausedNote,
          nextSteps: result.nextSteps && result.nextSteps.length > 0 ? result.nextSteps : undefined,
        },
        noTraceReason: result.harnessSkipped ? noTrace.fastPath : undefined,
      }
    case 'cancelled':
      return { kind: 'cancelled', noTraceReason: noTrace.stopped }
    case 'needs_approval': {
      const reason = result.reason ?? defaults.approval
      if (result.pendingActionId) {
        const labels = wording.approvalLabels(result.pendingActionKind)
        return { kind: 'approval', scope: 'action', reason, riskLevel: result.riskLevel, pendingActionId: result.pendingActionId, pendingActionKind: result.pendingActionKind, ...labels, noTraceReason: noTrace.stagedAction(labels.kindLabel) }
      }
      return { kind: 'approval', scope: 'message', reason, riskLevel: result.riskLevel, noTraceReason: noTrace.messageApproval() }
    }
    case 'needs_clarification': {
      const questions = result.questions ?? []
      if (questions.length === 0 || !result.pendingClarificationId) {
        // Both are always set together, so this fails safe to plain text rather than a card with nothing to ask.
        return { kind: 'escalation', reason: result.reason ?? defaults.clarification, noTraceReason: noTrace.clarification(result.reason ?? 'no further detail') }
      }
      return { kind: 'clarification', questions, pendingClarificationId: result.pendingClarificationId, riskLevel: result.riskLevel, noTraceReason: noTrace.clarification() }
    }
    case 'needs_plan_approval':
      if (!result.planApprovalId) return { kind: 'escalation', reason: result.reason ?? defaults.missingPlanApprovalId, noTraceReason: noTrace.planApproval() }
      return { kind: 'plan_approval', planApprovalId: result.planApprovalId, planApproval: result.planApproval, reason: result.reason, riskLevel: result.riskLevel, noTraceReason: noTrace.planApproval() }
    case 'escalated':
      return { kind: 'escalation', reason: result.reason ?? defaults.escalation, noTraceReason: noTrace.escalated(result.reason ?? defaults.escalation) }
  }
}
