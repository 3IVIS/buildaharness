import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { validateAskQuestion, type AskQuestion } from '@buildaharness/harness'
import type { DecomposedTaskSpec } from './decomposition-classifier.js'
import type { PlanTaskRecord } from './plan-store.js'
import { draftPlanRevision as draftRevision } from '@buildaharness/runtime'

/**
 * P1 of the internal plan — the "plan-drafting revision call" P1's
 * routing (assistant.ts's runTurn, PlanDraftingService) sends every message to while
 * `planMode.active`. Deliberately narrower than P3's eventual version: no tools at all (P3 adds
 * read_file/list_directory grounding for a from-scratch draft — see Section &amp; non-goals),
 * only revises the running draft from conversation text. Kept in its own module, same reasoning
 * plan-builder.ts documents for buildPlanFromTemplate: a single-purpose LLM call, unit-testable
 * without the rest of the drafting plumbing.
 */
export interface PlanDraftTurn {
  /** A short, human-readable summary of the current draft, shown back to the user as the turn's reply. */
  reply: string
  tasks: DecomposedTaskSpec[]
  successCriteria: string
  rationale: string
  /**
   * P2 of the internal plan — true only once the model judges the user
   * has clearly signaled they're satisfied with the current draft and want to proceed, at which
   * point PlanDraftingService hands off to PlanApprovalService instead of returning another plain
   * drafting reply. Defaults false on any malformed/missing value (see parsing below) — a
   * misparsed response must never accidentally fast-track a plan into the approval gate.
   */
  readyForApproval: boolean
  /**
   * P8 of the internal plan — set only when this revision hit a genuine
   * ambiguity worth pausing on instead of guessing (an ambiguous scope boundary, or a
   * MEDIUM/HIGH-risk branch point with more than one viable approach) — e.g. "which of these two
   * frameworks should the plan target?" A drafting call that sets this always also leaves
   * `readyForApproval` false; `PlanDraftingService.draftTurn` stages it as a nested
   * `needs_clarification` exchange (reusing Q0's `AskQuestion` shape and Q2/Q5/Q6's existing
   * rendering) instead of treating `reply`/`tasks` as an ordinary revision, and the user's answer
   * folds into the *next* drafting call as its `userMessage` rather than resuming a harness run
   * (there is no harness run mid-draft to resume — see plan-drafting-service.ts's doc comment).
   * Absent on every ordinary revision, same "absent when unused" convention the rest of this
   * module follows.
   */
  question?: AskQuestion
}

/**
 * The prompt, schema, tolerant read and retry are the shared `plan_drafting` part (runtime/parts/plan-drafting.ts); this file keeps
 * the app's types (PlanTaskRecord, AskQuestion) and the question range check (Q0's validator, INV-34, 2-4 options).
 *
 * Spends one real LLM call revising the draft given `userMessage` — malformed/incomplete JSON is the expected failure mode: any
 * parse failure, or a response with zero usable tasks, returns null (caller keeps the draft unchanged and reports a generic
 * "couldn't update the draft" reply rather than staging garbage).
 */
export async function draftPlanRevision(
  llmClient: ILLMClient,
  userMessage: string,
  currentTasks: PlanTaskRecord[],
  currentSuccessCriteria: string,
  currentRationale: string,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
  /** P3 — grounding text for a from-scratch (no template match) draft; absent for every other call. */
  groundingContext?: string,
): Promise<PlanDraftTurn | null> {
  return draftRevision<AskQuestion>({
    client: llmClient,
    userMessage,
    draft: { tasks: currentTasks, successCriteria: currentSuccessCriteria, rationale: currentRationale },
    model,
    onUsage,
    groundingContext,
    checkQuestion: (q) => validateAskQuestion({ id: q.id, question: q.question, options: q.options.map((o) => ({ label: o.label })) }),
  })
}
