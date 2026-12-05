import { isPlanStuck, parsePlanQuestionRouting, parseStuckPlanResume, planTasksForRun, renderPlanStateBlock, renderPlanStopNote, renderStuckPlanNudge, shouldRoutePlanQuestion, shouldSetAsideStuckPlan } from '@buildaharness/runtime'
import type { PlanQuestionRouting } from '@buildaharness/runtime'

// The pure parts (routing, stuck test, nudge, stop note, state block, tasks for a run) are the shared `plan_question` part
// (runtime/parts/plan-question.ts); the environment reads stay here, in the one place each flag is read.
export { isPlanStuck, planTasksForRun, renderPlanStateBlock, renderPlanStopNote, renderStuckPlanNudge, shouldRoutePlanQuestion, shouldSetAsideStuckPlan }
export type { PlanQuestionRouting }

/**
 * How a message that only asks about the active plan (the classifier's `isPlanQuestion`) is handled:
 * - `stuck` (default): answered from the plan's recorded state ONLY while the plan is stuck on a failed
 *   task — exactly where re-driving the plan is known to go wrong. A healthy plan behaves as it always
 *   has, so this default changes nothing for it.
 * - `always`: any plan question is answered from the recorded state, healthy plan or not.
 * - `off`: an active plan drives every non-trivial turn (the pre-routing behaviour).
 * `AUDIT_PLAN_QUESTION_ROUTING`: `always`/`on`/`1`/`true` → always; `0`/`false`/`off`/`no`/`disabled` → off;
 * empty or `stuck` → stuck. Read at exactly one site: assistant.ts, where the turn is routed.
 */
export function planQuestionRoutingMode(env?: Record<string, string | undefined>): PlanQuestionRouting {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return parsePlanQuestionRouting(source.AUDIT_PLAN_QUESTION_ROUTING)
}


/**
 * `AUDIT_STUCK_PLAN_RESUME` (default ON): a plan stuck on a failed step is resumed only by a message that says to carry it
 * on (the classifier's `continuesPlan`). Any other message is answered on its own terms — the plan is not handed to the
 * harness, so the failed step is not silently retried — and the reply ends by asking whether to retry it. `0`/`false`/
 * `off`/`no`/`disabled` restores the old behaviour (any non-trivial message on a stuck plan retries the step).
 */
export function stuckPlanResumeEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return parseStuckPlanResume(source.AUDIT_STUCK_PLAN_RESUME)
}
