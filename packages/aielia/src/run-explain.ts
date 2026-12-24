import type { AssistantTrace, AssistantSource, AssistantTurnResult } from './assistant.js'
import type { AnswerClaim } from './answer-claim.js'
import type { MemoryInjection } from './memory-service.js'
import type { AssistantToolStep } from './tool-step.js'
import { summarizeSettledToolStep } from './tool-step.js'
import type { GoalGraphState } from './goal-graph-service.js'
import { STALLED_RUN_REASON } from '@buildaharness/harness'
import { lowerConfidenceSourceLines } from './source-reliability.js'
import { createTurnExplainer, answerClaimLabel as answerClaimLabelOf, verificationHealthLabel as verificationHealthLabelOf, batchBudgetSummaryLine as batchBudgetSummaryLineOf } from '@buildaharness/runtime'

export {
  FAST_PATH_REASON, GENERIC_NO_TRACE_REASON, NO_SOURCES_TEXT, NO_STEPS_TEXT, NO_PLAN_TEXT, NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT, EXPLAIN_COMMANDS,
} from '@buildaharness/runtime'
export type { ExplainCommand } from '@buildaharness/runtime'

/**
 * The one place that explains a finished turn ("why", "layers", "sources", "steps", "plan"). The text is the shared `turn_explain` part
 * (@buildaharness/runtime); this file types it with Aielia's records and supplies Aielia's own tool-step wording and source-reliability rule.
 * The CLI prints these lines and chat-ui shows the same lines in a panel.
 */

/** What a surface remembers about the last turn. All fields are optional: a staged, declined or fast-path turn has no trace. */
export interface TurnExplainInput {
  trace?: AssistantTrace
  /** True when the turn skipped the harness entirely (a self-contained trivial question). */
  harnessSkipped?: boolean
  /** Why there is no trace, when the surface knows a more specific reason than the generic one. */
  noTraceReason?: string
  answerClaim?: AnswerClaim
  memoryInjection?: MemoryInjection
  sources?: AssistantSource[]
  toolSteps?: AssistantToolStep[]
  planStatus?: AssistantTurnResult['planStatus']
  /** The session's goal threads. When there is no drafted plan but threads have tasks, /plan says the request was worked as tracked goal tasks instead of "No active plan". */
  goalGraph?: GoalGraphState
}

const explainer = createTurnExplainer<AnswerClaim>({
  summarizeSettledToolStep,
  lowerConfidenceSourceLines,
  gaveUp: (trace) => trace.layerActivity.some((e) => e.layer === 'recovery' && e.reason === STALLED_RUN_REASON),
})

// Buckets the harness's 0–1 verification scores into plain language rather than surfacing raw floats — this is a confidence readout, not a debug metric.
export const verificationHealthLabel: (health: AssistantTrace['verificationHealth']) => string = verificationHealthLabelOf
export const answerClaimLabel: (claim: AnswerClaim) => string = answerClaimLabelOf
/** One-line found / not found / truncated tally for a batch-research turn (absent on every other turn). */
export const batchBudgetSummaryLine: (batchBudget: NonNullable<AssistantTrace['batchBudget']>) => string = batchBudgetSummaryLineOf

/** `/why` — confidence, whether the reply was checked against what was read, the layers that fired (in order), and what memory the prompt held. */
export const explainWhy: (input: TurnExplainInput) => string[] = explainer.explainWhy
/** `/layers` — every one of the 11 layers: fired or not, and why; plus the per-item batch breakdown on a batch turn. */
export const explainLayers: (input: TurnExplainInput) => string[] = explainer.explainLayers
/** `/sources` — the files and URLs the turn consulted, each once. */
export const explainSources: (input: TurnExplainInput) => string[] = explainer.explainSources
/** `/steps` — the tool calls the turn made, in order. */
export const explainSteps: (input: TurnExplainInput) => string[] = explainer.explainSteps
/** `/plan` — the active plan's task checklist. */
export const explainPlan: (input: TurnExplainInput) => string[] = explainer.explainPlan
/** Dispatches a bare slash command to its explainer; undefined for anything else (including `/plan graph` and other arguments, which are not explanations). */
export const explainCommand: (message: string, input: TurnExplainInput) => string[] | undefined = explainer.explainCommand
