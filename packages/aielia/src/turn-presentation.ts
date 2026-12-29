import type { AskQuestion } from '@buildaharness/harness'
import { presentResult, type PresentationOf, type PresentationWording, type TurnHintsOf } from '@buildaharness/runtime'
import type { AssistantTurnResult } from './assistant-types.js'
import type { NextStepSuggestion } from './next-step-proposer.js'
import { FAST_PATH_REASON } from './run-explain.js'

/**
 * What to show for a finished turn, decided once for every surface. The CLI prints it and chat-ui renders it as
 * cards; neither re-reads the status branches of AssistantTurnResult. Hints are data, not formatted strings,
 * because the CLI prints them inline and the apps render them as elements.
 */

export const DEFAULT_APPROVAL_REASON = 'This action needs approval.'
export const DEFAULT_ESCALATION_REASON = 'Aielia halted and needs more information.'
export const DEFAULT_CLARIFICATION_REASON = 'This request needs clarification.'
export const MISSING_PLAN_APPROVAL_ID_REASON = 'A plan is awaiting approval, but its approval id is missing.'

type PendingActionKind = NonNullable<AssistantTurnResult['pendingActionKind']>

const ACTION_LABELS: Record<PendingActionKind, { kindLabel: string; promptText: string }> = {
  write: { kindLabel: 'write', promptText: 'Apply this write?' },
  shell: { kindLabel: 'shell command', promptText: 'Run this command?' },
  email: { kindLabel: 'send email', promptText: 'Send this email?' },
  batch: { kindLabel: 'batch research', promptText: 'Continue?' },
  revert: { kindLabel: 'revert', promptText: 'Apply this revert?' },
  external: { kindLabel: 'tool call', promptText: 'Send this to the tool server?' },
  reminder: { kindLabel: 'reminder', promptText: 'Save this reminder?' },
  web: { kindLabel: 'web request', promptText: 'Send this to the web?' },
}

/** Label and question for a staged action's approval. No kind means a plain write (the original, default pause). */
export function approvalLabels(kind: PendingActionKind | undefined): { kindLabel: string; promptText: string } {
  return ACTION_LABELS[kind ?? 'write']
}

/** The "No harness trace" explanations for /why and /layers, one place so every surface words each case the same. */
export const NO_TRACE = {
  fastPath: FAST_PATH_REASON,
  stagedAction: (kindLabel: string, resolution?: 'approved' | 'declined'): string =>
    resolution
      ? `No harness trace — the last turn was a staged ${kindLabel} that was ${resolution} before the harness ran.`
      : 'No harness trace — the last turn is waiting for your approval before the harness runs.',
  messageApproval: (resolution?: 'approved' | 'declined'): string =>
    resolution === 'declined'
      ? 'No harness trace — the last turn was blocked on an approval gate and declined before the harness ran.'
      : resolution === 'approved'
        ? 'No harness trace — the last turn was approved at the approval gate and has not finished yet.'
        : 'No harness trace — the last turn is waiting for your approval before the harness runs.',
  planApproval: (resolution?: 'approved' | 'declined', pendingHint?: string): string =>
    resolution
      ? `No harness trace — the last turn staged a plan that was ${resolution} before the harness ran.`
      : `No harness trace — the last turn staged a plan for approval${pendingHint ?? ''}.`,
  clarification: (unanswerableReason?: string): string =>
    unanswerableReason !== undefined
      ? `No harness trace — the last turn needed clarification (${unanswerableReason}) but had no answerable questions.`
      : 'No harness trace — the last turn needed clarification before the harness could run.',
  escalated: (reason: string | undefined): string => `No harness trace — the last turn escalated (${reason}) before completing.`,
  restored: 'No harness trace — this reply was read back from the kept conversation, without the record of its run.',
  stopped: 'No harness trace — the last turn was stopped before it finished.',
  failed: 'No harness trace — the last turn failed with an error.',
} as const

export type TurnHints = TurnHintsOf<NextStepSuggestion>

/** The turn's presentation; a surface that needs an escalation for a plan approval without its tasks may treat the absent `planApproval` as one. */
export type TurnPresentation = PresentationOf<AssistantTurnResult['riskLevel'], PendingActionKind, AskQuestion, AssistantTurnResult['planApproval'], NextStepSuggestion>

const WORDING: PresentationWording<PendingActionKind> = {
  defaults: { approval: DEFAULT_APPROVAL_REASON, escalation: DEFAULT_ESCALATION_REASON, clarification: DEFAULT_CLARIFICATION_REASON, missingPlanApprovalId: MISSING_PLAN_APPROVAL_ID_REASON },
  approvalLabels,
  noTrace: {
    fastPath: NO_TRACE.fastPath,
    stopped: NO_TRACE.stopped,
    stagedAction: (kindLabel) => NO_TRACE.stagedAction(kindLabel),
    messageApproval: () => NO_TRACE.messageApproval(),
    planApproval: () => NO_TRACE.planApproval(),
    clarification: (reason) => NO_TRACE.clarification(reason),
    escalated: (reason) => NO_TRACE.escalated(reason),
  },
}

/**
 * Maps a turn result to what every surface shows (the shared `turn_presentation` part, with this app's wording). `pendingActionId` on the *request*
 * (a resumed staged action) is the surface's business, not this function's: a resumed turn's result is still presented as a reply.
 */
export function presentTurnResult(result: AssistantTurnResult): TurnPresentation {
  return presentResult<AssistantTurnResult['riskLevel'], PendingActionKind, AskQuestion, AssistantTurnResult['planApproval'], NextStepSuggestion>(result, WORDING)
}
