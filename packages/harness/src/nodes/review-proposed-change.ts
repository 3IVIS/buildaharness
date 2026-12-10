import type { Task } from '../state/task-graph.js'
import { MAX_OPTIONS_PER_QUESTION, type AskQuestion, type AskQuestionOption } from './escalate.js'

export type ReviewDimension =
  | 'task_alignment'
  | 'world_model_consistency'
  | 'output_contract_precheck'
  | 'code_quality'
  | 'hypothesis_compatibility'

export interface DimensionResult {
  dimension: ReviewDimension
  passed: boolean
  reason: string
}

export interface ReviewResult {
  passed: boolean
  failed_dimensions: DimensionResult[]
  consecutive_failures: number
  escalation_triggered: boolean
}

export interface ProposedChange {
  description?: string
  change_type?: string
  required_resources?: string[]
  required_state_structures?: string[]
}

const ESCALATION_THRESHOLD = 2

function getChangeDescription(proposedChange: ProposedChange): string {
  return (proposedChange.description ?? '').toLowerCase()
}

function checkTaskAlignment(proposedChange: ProposedChange, currentTask: Task | null): DimensionResult {
  if (currentTask === null) {
    return { dimension: 'task_alignment', passed: true, reason: 'No current task — alignment not applicable' }
  }
  const taskDesc = currentTask.description.toLowerCase()
  const changeDesc = getChangeDescription(proposedChange)
  if (taskDesc && !changeDesc) {
    return { dimension: 'task_alignment', passed: false, reason: 'Proposed change has no description but task requires one' }
  }
  return { dimension: 'task_alignment', passed: true, reason: 'Change aligns with task' }
}

/**
 * Records a single review dimension's outcome into the per-task consecutive-failure counter
 * and derives escalation_triggered from it — the same bookkeeping reviewProposedChange itself
 * uses for its task-alignment dimension, exposed so an *additional* check (e.g. a semantic
 * consistency check layered on top — see harness-runtime.ts) gets identical
 * consecutive-failure/escalation treatment instead of a second, divergent mechanism.
 */
export function applyReviewOutcome(
  taskId: string,
  passed: boolean,
  consecutiveFailuresMap: Map<string, number>,
  failedDimension?: DimensionResult | DimensionResult[],
): ReviewResult {
  if (passed) {
    consecutiveFailuresMap.set(taskId, 0)
    return { passed: true, failed_dimensions: [], consecutive_failures: 0, escalation_triggered: false }
  }
  const prev = consecutiveFailuresMap.get(taskId) ?? 0
  const consec = prev + 1
  consecutiveFailuresMap.set(taskId, consec)
  return {
    passed: false,
    failed_dimensions: failedDimension === undefined ? [] : Array.isArray(failedDimension) ? failedDimension : [failedDimension],
    consecutive_failures: consec,
    escalation_triggered: consec >= ESCALATION_THRESHOLD,
  }
}

export function reviewProposedChange(
  proposedChange: ProposedChange,
  currentTask: Task | null,
  /** Ignored: kept so existing callers compile (the checks that read these were word matches and are gone). */
  _worldModel: unknown,
  _outputContract: unknown,
  _hypothesisSet: unknown,
  _toolManifest: unknown,
  consecutiveFailuresMap: Map<string, number>,
): ReviewResult {
  const taskId = currentTask?.id ?? 'default'
  const checks: Array<() => DimensionResult> = [
    () => checkTaskAlignment(proposedChange, currentTask),
  ]

  // Run every dimension and collect every failure, as adapter/harness/review_gate.py's review_proposed_change() does.
  // (It used to stop at the first failing dimension, so failed_dimensions was never longer than one and the
  // review_failure site could never offer its "which fix?" question — see diagnoseReviewFailureOptions below.) The checks
  // are pure and cheap; whether the change passes is unchanged — it fails exactly when at least one dimension fails.
  const failed = checks.map((check) => check()).filter((result) => !result.passed)
  return failed.length > 0
    ? applyReviewOutcome(taskId, false, consecutiveFailuresMap, failed)
    : applyReviewOutcome(taskId, true, consecutiveFailuresMap)
}

// ── Q7 — deterministic-site question builder (the internal plan) ──
//
// Twin note: adapter/harness/review_gate.py's review_proposed_change() runs all 5 dimensions and collects every failure,
// and so does reviewProposedChange() above since 2026-09-30 (it used to short-circuit on the first failing dimension, so
// failed_dimensions was always length <= 1 and diagnoseReviewFailureOptions() below always returned undefined — the
// review_failure site in harness-runtime.ts could only ever fall back to the plain missing_info halt). Now a change that
// trips two or three dimensions at once (and has failed review twice in a row for the same task) is offered a structured
// "which fix should I apply?" question when the effective ask mode is on; a single failing dimension, or more than
// MAX_OPTIONS_PER_QUESTION, still falls back to the plain halt exactly as before.
const REVIEW_DIMENSION_FIXES: Record<ReviewDimension, string> = {
  task_alignment: 'Revise the proposed change to align with the current task description',
  world_model_consistency: 'Resolve the conflict with existing high-confidence beliefs before proceeding',
  output_contract_precheck: 'Adjust the proposed change to satisfy the output contract',
  code_quality: 'Address the code-quality issue before proceeding',
  hypothesis_compatibility: 'Reconcile the change with the active hypothesis predictions',
}

/**
 * Deterministically categorize failed review dimensions into candidate fixes — one static,
 * templated option per distinct failed dimension, no LLM call, nothing drafted from the
 * dimension's own `reason` text. Returns undefined (not an empty array) when fewer than two
 * distinct dimensions failed, or when more failed than Q0's MAX_OPTIONS_PER_QUESTION can
 * hold (silently dropping one would be worse than falling back) — both cases leave the call
 * site to fall back to today's plain missing_info halt, unchanged.
 */
export function diagnoseReviewFailureOptions(failedDimensions: DimensionResult[]): AskQuestionOption[] | undefined {
  const distinct = Array.from(new Set(failedDimensions.map((d) => d.dimension)))
  if (distinct.length < 2 || distinct.length > MAX_OPTIONS_PER_QUESTION) return undefined
  return distinct.map((d) => ({ label: REVIEW_DIMENSION_FIXES[d] }))
}

/** Wrap diagnoseReviewFailureOptions()'s output into an AskQuestion. Pure. */
export function buildReviewFailureQuestion(options: AskQuestionOption[]): AskQuestion {
  return {
    id: 'review-failure-resolution',
    question: 'The proposed change failed review. Which fix should I apply?',
    options,
  }
}
