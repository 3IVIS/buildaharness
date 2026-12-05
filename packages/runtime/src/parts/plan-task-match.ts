// Plan helpers an app's plan service needs beyond the store: finding the one task a "cancel that step" message means, making a plan that
// is active from the start, and folding a run into a plan with the summary a turn result carries. Shared part (parts.plan_task_match).
// The word lists are parameters (an app keeps its own, per language); this file holds no pattern of its own.
import { containsCJK, tokenize } from '@buildaharness/harness'
import { planCompletionPct, type PlanRecordBase, type PlanStore, type PlanTaskBase, type PlanTaskStatus } from './plans'
import { summarisePlanTasks } from './plan-support'

/** What the match reads of a plan's tasks. */
export interface CancelMatchTask {
  id: string
  description: string
  status: string
  cancelled?: boolean
}

/** The app's word lists: a cancel-shaped verb, an explicit reference to the plan or one of its steps, and words too common to identify a task. */
export interface TaskCancelTables {
  verbs: readonly RegExp[]
  reference: readonly RegExp[]
  stopwords: ReadonlySet<string>
}

export interface TaskCancelMatch {
  taskId: string
  taskDescription: string
}

/**
 * The first not-yet-finished task of `plan` that `message` asks to cancel or skip, or null. A verb AND an explicit reference to the plan or
 * a step must both match, and then a distinctive word (4+ letters, or any non-stopword CJK token) of the task's id or description must
 * occur in the message, so "cancel my travel insurance policy" never hits a plan step that happens to share a word.
 */
export function matchTaskCancel(message: string, plan: { tasks: readonly CancelMatchTask[] }, tables: TaskCancelTables): TaskCancelMatch | null {
  if (!tables.verbs.some((p) => p.test(message))) return null
  if (!tables.reference.some((p) => p.test(message))) return null
  const lower = message.toLowerCase()
  for (const task of plan.tasks) {
    if (task.status === 'COMPLETE' || task.cancelled) continue
    // tokenize, not an ASCII split: a CJK description would give no words and the match would silently never fire. The length rule is an
    // English heuristic, so a CJK token only has to be no stopword.
    const words = tokenize(`${task.id} ${task.description}`.toLowerCase()).filter((w) => !tables.stopwords.has(w) && (containsCJK(w) || w.length >= 4))
    if (words.some((w) => lower.includes(w))) return { taskId: task.id, taskDescription: task.description }
  }
  return null
}

/** What `newActivePlanRecord` reads of a plan an app has built. */
export interface PlanToActivate {
  templateName: string | null
  successCriteria: string
  rationale?: string
  tasks: readonly { id: string; description: string; depends_on: string[]; riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' }[]
}

/** A plan that is `active` and executing at once, every task PENDING, with no drafting or approval step. The key order is the stored file's. */
export function newActivePlanRecord(plan: PlanToActivate, now: () => string = () => new Date().toISOString()): {
  templateName: string | null
  successCriteria: string
  rationale: string
  tasks: { id: string; description: string; depends_on: string[]; status: 'PENDING'; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | undefined }[]
  mode: 'active'
  executingOnPlan: true
  createdAt: string
  updatedAt: string
} {
  const at = now()
  return {
    templateName: plan.templateName,
    successCriteria: plan.successCriteria,
    rationale: plan.rationale ?? '',
    tasks: plan.tasks.map((t) => ({ id: t.id, description: t.description, depends_on: t.depends_on, status: 'PENDING' as const, riskLevel: t.riskLevel })),
    mode: 'active',
    executingOnPlan: true,
    createdAt: at,
    updatedAt: at,
  }
}

/** The plan status a turn result carries. */
export interface PlanStatusSummary {
  templateName: string | null
  successCriteria: string
  completionPct: number
  tasks: ReturnType<typeof summarisePlanTasks>
}

/** Saves the statuses a run ended with and says how the plan stands: the updated plan, its percent and the status block of the turn result. */
export async function recordRunAndSummarize<T extends PlanRecordBase<PlanTaskBase & { riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' }>>(
  store: Pick<PlanStore<T>, 'recordRun'>,
  sessionId: string,
  plan: T,
  taskStatuses: { id: string; status: PlanTaskStatus }[],
  taskNotes?: Record<string, string>,
): Promise<{ plan: T; completionPct: number; planStatus: PlanStatusSummary }> {
  const updated = await store.recordRun(sessionId, plan, taskStatuses, taskNotes)
  const completionPct = planCompletionPct(updated)
  return { plan: updated, completionPct, planStatus: { templateName: updated.templateName, successCriteria: updated.successCriteria, completionPct, tasks: summarisePlanTasks(updated.tasks) } }
}
