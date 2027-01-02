import type { AskQuestion } from '@buildaharness/harness'
import { messages } from '@buildaharness/runtime/i18n'
import { presentResult, type PresentationOf, type PresentationWording, type TurnHintsOf } from '@buildaharness/runtime'
import type { AssistantTurnResult } from './assistant-types.js'
import type { NextStepSuggestion } from './next-step-proposer.js'
import { FAST_PATH_REASON } from './run-explain.js'

/**
 * What to show for a finished turn, decided once for every surface. The CLI prints it and chat-ui renders it as
 * cards; neither re-reads the status branches of AssistantTurnResult. Hints are data, not formatted strings,
 * because the CLI prints them inline and the apps render them as elements.
 */

const english = {
  approvalReason: 'This action needs approval.',
  escalationReason: 'Aielia halted and needs more information.',
  clarificationReason: 'This request needs clarification.',
  missingPlanId: 'A plan is awaiting approval, but its approval id is missing.',
  writeKind: 'write', writePrompt: 'Apply this write?',
  shellKind: 'shell command', shellPrompt: 'Run this command?',
  emailKind: 'send email', emailPrompt: 'Send this email?',
  batchKind: 'batch research', batchPrompt: 'Continue?',
  revertKind: 'revert', revertPrompt: 'Apply this revert?',
  externalKind: 'tool call', externalPrompt: 'Send this to the tool server?',
  reminderKind: 'reminder', reminderPrompt: 'Save this reminder?',
  webKind: 'web request', webPrompt: 'Send this to the web?',
}
const t = messages('aielia.approval', english)

export const DEFAULT_APPROVAL_REASON = english.approvalReason
export const DEFAULT_ESCALATION_REASON = english.escalationReason
export const defaultEscalationReason = (): string => t('escalationReason')
export const DEFAULT_CLARIFICATION_REASON = english.clarificationReason
export const MISSING_PLAN_APPROVAL_ID_REASON = english.missingPlanId

type PendingActionKind = NonNullable<AssistantTurnResult['pendingActionKind']>

/** Label and question for a staged action's approval. No kind means a plain write (the original, default pause). */
export function approvalLabels(kind: PendingActionKind | undefined): { kindLabel: string; promptText: string } {
  const of = kind ?? 'write'
  return { kindLabel: t(`${of}Kind`), promptText: t(`${of}Prompt`) }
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
  // Read when a turn is presented, in the language then in use.
  defaults: {
    get approval() { return t('approvalReason') },
    get escalation() { return t('escalationReason') },
    get clarification() { return t('clarificationReason') },
    get missingPlanApprovalId() { return t('missingPlanId') },
  },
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
