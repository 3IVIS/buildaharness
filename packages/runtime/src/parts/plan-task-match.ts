// Plan helpers an app's plan service needs beyond the store: making a plan that
// is active from the start, and folding a run into a plan with the summary a turn result carries. Shared part (parts.plan_task_match).
import { planCompletionPct, type PlanRecordBase, type PlanStore, type PlanTaskBase, type PlanTaskStatus } from './plans'
import { summarisePlanTasks } from './plan-support'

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
