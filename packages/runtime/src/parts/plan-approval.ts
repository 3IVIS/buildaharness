import type { PlanRecordBase } from './plans'

/**
 * The decision on a plan staged for approval: which answers resolve it, how edits are checked before any is written, and what is
 * left unchanged when something fails. The staged record is the plan store's (`stage` mints the approval id); this part moves it
 * through the app's own ports and says what happened. What to show for each outcome stays the app's.
 */

/** `approve_trusted` is its own decision: it activates the plan as staged with the app's trust mark set, and carries no edits. */
export type PlanDecision = 'approve' | 'approve_trusted' | 'approve_with_edits' | 'decline'

export interface PlanApprovalEdits {
  cancelTaskIds?: string[]
  editedTasks?: { id: string; description: string }[]
}

export interface PlanApprovalPorts<P extends PlanRecordBase> {
  /** The plan record of the session as stored now. */
  load: () => Promise<P | null>
  abandon: (plan: P) => Promise<unknown>
  cancelTask: (plan: P, taskId: string) => Promise<P>
  editTask: (plan: P, taskId: string, description: string) => Promise<P>
  activate: (plan: P) => Promise<unknown>
  /** Sets the app's trust mark on the plan; needed only when `approve_trusted` can occur. */
  trust?: (plan: P) => P
}

/**
 * What came of an answer. `stale`: no plan is awaiting approval under that id, nothing was touched. `no_decision` and
 * `unrecognised`: nothing was touched, the plan stays staged. `failed`: an edit or the activation threw; `plan` is the record as
 * stored now (still awaiting approval). `declined`: the plan was abandoned. `approved`: the plan is active.
 */
export type PlanApprovalResolution<P> =
  | { kind: 'stale' }
  | { kind: 'no_decision'; plan: P }
  | { kind: 'unrecognised'; decision: unknown; plan: P }
  | { kind: 'declined' }
  | { kind: 'approved' }
  | { kind: 'failed'; plan: P }

const DECISIONS: readonly string[] = ['approve', 'approve_trusted', 'approve_with_edits', 'decline']

/** Whether a value that arrived from outside the type system (CLI, IPC, JSON) is one of the four decisions. */
export function isPlanDecision(value: unknown): value is PlanDecision {
  return typeof value === 'string' && DECISIONS.includes(value)
}

/** Throws on the first edit that names an unknown task or an empty description; nothing is written. */
export function checkPlanEdits(plan: Pick<PlanRecordBase, 'tasks'>, edits: PlanApprovalEdits): void {
  for (const taskId of edits.cancelTaskIds ?? []) {
    if (!plan.tasks.some((t) => t.id === taskId)) throw new Error(`Unknown task id: ${taskId}`)
  }
  for (const edit of edits.editedTasks ?? []) {
    if (!plan.tasks.some((t) => t.id === edit.id)) throw new Error(`Unknown task id: ${edit.id}`)
    if (typeof edit.description !== 'string' || edit.description.trim() === '') throw new Error(`Empty description for task ${edit.id}`)
  }
}

/**
 * Resolves a staged plan by id. Fails closed: with no decision, an unknown one, or a throwing edit or activation, the plan is not
 * advanced and not discarded. Edits apply only with `approve_with_edits`, all checked first, cancels before rewordings.
 */
export async function resolvePlanApproval<P extends PlanRecordBase>(
  input: { planApprovalId: string; decision: unknown; edits?: PlanApprovalEdits },
  ports: PlanApprovalPorts<P>,
): Promise<PlanApprovalResolution<P>> {
  const staged = await ports.load()
  if (!staged || staged.mode !== 'awaiting_approval' || staged.planApprovalId !== input.planApprovalId) return { kind: 'stale' }
  const { decision, edits } = input
  if (!decision) return { kind: 'no_decision', plan: staged }
  if (!isPlanDecision(decision)) return { kind: 'unrecognised', decision, plan: staged }

  if (decision === 'decline') {
    await ports.abandon(staged)
    return { kind: 'declined' }
  }

  try {
    let working = staged
    if (decision === 'approve_with_edits' && edits) {
      checkPlanEdits(staged, edits)
      for (const taskId of edits.cancelTaskIds ?? []) {
        if (!working.tasks.some((t) => t.id === taskId)) throw new Error(`Unknown task id: ${taskId}`)
        working = await ports.cancelTask(working, taskId)
      }
      for (const edit of edits.editedTasks ?? []) {
        if (!working.tasks.some((t) => t.id === edit.id)) throw new Error(`Unknown task id: ${edit.id}`)
        working = await ports.editTask(working, edit.id, edit.description)
      }
    }
    if (decision === 'approve_trusted') {
      if (!ports.trust) throw new Error('approve_trusted needs a trust port')
      working = ports.trust(working)
    }
    await ports.activate(working)
  } catch {
    return { kind: 'failed', plan: (await ports.load()) ?? staged }
  }
  return { kind: 'approved' }
}
