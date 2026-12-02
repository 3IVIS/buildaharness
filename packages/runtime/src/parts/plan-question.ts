import type { PlanRecordBase, PlanTaskBase } from './plans'

/**
 * Questions about a plan, answered from what the plan recorded: pure functions over any plan record (the app's own type is the
 * parameter). Reading the setting (an environment variable, a config key) is the app's: these take the raw text.
 */

/**
 * How a message that only asks about the active plan is handled:
 * - `stuck` (default): answered from the recorded state only while the plan is stuck on a failed task.
 * - `always`: any plan question is answered from the recorded state.
 * - `off`: an active plan drives every non-trivial turn.
 */
export type PlanQuestionRouting = 'off' | 'stuck' | 'always'

const OFF_WORDS = ['0', 'false', 'off', 'no', 'disabled']

/** `always`/`on`/`1`/`true`/`enabled` give always; `0`/`false`/`off`/`no`/`disabled` give off; anything else (empty, `stuck`, text not known) gives stuck. */
export function parsePlanQuestionRouting(raw: string | undefined): PlanQuestionRouting {
  const text = String(raw ?? '').trim().toLowerCase()
  if (OFF_WORDS.includes(text)) return 'off'
  if (['always', 'on', '1', 'true', 'enabled'].includes(text)) return 'always'
  return 'stuck'
}

/** Whether a plan stuck on a failed step is resumed only by a message that continues it: on unless the text is an off word. */
export function parseStuckPlanResume(raw: string | undefined): boolean {
  return !OFF_WORDS.includes(String(raw ?? '').trim().toLowerCase())
}

/** A plan is stuck when a step failed and was not skipped: a run cannot advance past it on its own. */
export function isPlanStuck(plan: { tasks: PlanTaskBase[] }): boolean {
  return plan.tasks.some((t) => t.status === 'FAILED' && !t.cancelled)
}

export function shouldRoutePlanQuestion<P extends { tasks: PlanTaskBase[] }>(input: { mode: PlanQuestionRouting; plan: P | null; isPlanQuestion: boolean | undefined }): boolean {
  const { mode, plan, isPlanQuestion } = input
  if (!plan || isPlanQuestion !== true || mode === 'off') return false
  return mode === 'always' || isPlanStuck(plan)
}

/**
 * True when the turn should set a stuck plan aside: the plan is stuck, the message is not a question about it and the judgement
 * said explicitly that it does not continue it. A missing `continuesPlan` is not "no".
 */
export function shouldSetAsideStuckPlan<P extends { tasks: PlanTaskBase[] }>(input: { enabled: boolean; plan: P | null; isPlanQuestion: boolean | undefined; continuesPlan: boolean | undefined }): boolean {
  const { enabled, plan, isPlanQuestion, continuesPlan } = input
  return enabled && plan !== null && isPlanQuestion !== true && continuesPlan === false && isPlanStuck(plan)
}

/** Prompt addendum for a turn that set a stuck plan aside: answer the message, then ask about the failed step. */
export function renderStuckPlanNudge(plan: { tasks: PlanTaskBase[] }): string {
  const failed = plan.tasks.filter((t) => t.status === 'FAILED' && !t.cancelled)
  const lines = failed.map((t) => `- ${t.description}${t.statusNote ? ` — not accepted because: ${t.statusNote}` : ''}`)
  return (
    `\n\nThe user has an active plan that is stuck on a failed step:\n${lines.join('\n')}\n` +
    `Their message is about something else and does not ask to continue the plan, so do NOT run, retry or mention the plan ` +
    `while answering it. Answer their message fully, then end the reply with one short line asking whether they want you to ` +
    `retry the stuck step (they can also say skip it or abandon the plan).`
  )
}

/**
 * The plan's tasks as a run should see them when the plan moves forward: a failed step goes back to pending so it gets another
 * attempt, and its description carries why the last attempt was rejected. Only the run's copy changes.
 */
export function planTasksForRun<T extends PlanTaskBase>(tasks: T[]): T[] {
  return tasks.map((t) => {
    if (t.status !== 'FAILED' || t.cancelled) return t
    const why = t.statusNote ? ` (the previous attempt was not accepted: ${t.statusNote})` : ' (retrying a step that failed)'
    return { ...t, status: 'PENDING', description: `${t.description}${why}` }
  })
}

/** What to add to the reply of a turn that ran a plan and stopped because a step was not accepted as done. Empty when nothing was rejected. */
export function renderPlanStopNote(plan: { tasks: PlanTaskBase[] }, taskNotes: Record<string, string> | undefined): string {
  const lines = plan.tasks.filter((t) => !t.cancelled && taskNotes?.[t.id]).map((t) => `- ${t.description}: ${taskNotes![t.id]}`)
  if (lines.length === 0) return ''
  return (
    `\n\n---\nI stopped the plan here: ${lines.length === 1 ? 'this step was' : 'these steps were'} not accepted as done.\n` +
    `${lines.join('\n')}\n` +
    `You can tell me to retry ${lines.length === 1 ? 'it' : 'them'} (with more detail if you have it), skip ${lines.length === 1 ? 'that step' : 'those steps'}, or abandon the plan.`
  )
}

const STATUS_LABEL: Record<string, string> = {
  COMPLETE: 'done',
  RUNNING: 'in progress',
  PENDING: 'not started',
  FAILED: 'FAILED',
  BLOCKED: 'blocked',
}

/** The plan's recorded state for the prompt of a turn that only asks about it, so the answer cannot drift into describing the plan as drafted. */
export function renderPlanStateBlock(plan: Pick<PlanRecordBase, 'tasks' | 'successCriteria'>): string {
  const lines = plan.tasks.map((t) => {
    const status = t.cancelled ? 'cancelled' : (STATUS_LABEL[t.status] ?? String(t.status).toLowerCase())
    const why = t.statusNote ? ` — not accepted because: ${t.statusNote}` : ''
    return `- [${status}] ${t.description}${why}`
  })
  const done = plan.tasks.filter((t) => t.status === 'COMPLETE' && !t.cancelled).length
  const counted = plan.tasks.filter((t) => !t.cancelled).length
  const stuckHint = isPlanStuck(plan)
    ? `\nA step failed, so the plan is stuck there. Say so, and offer the user their options: retry it (optionally with more detail from them), skip that step, or abandon the plan.`
    : ''
  return (
    `\n\nThe user has an active plan and is only asking about it — do not run or continue it, and do not ` +
    `claim any step is finished unless it is marked done below. Answer from this recorded state.\n` +
    `Plan goal (success criteria): ${plan.successCriteria}\n` +
    `Progress: ${done} of ${counted} steps done.\n` +
    `Steps:\n${lines.join('\n')}${stuckHint}\n` +
    `Nothing runs until the user tells you to continue.`
  )
}
