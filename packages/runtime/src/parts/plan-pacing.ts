// Pacing a durable plan across turns. Without it a plan's whole unblocked frontier would run in one turn; with it the run stops right
// after a MEDIUM/HIGH-risk step resolves (before the next is picked), unless the plan was already approved as a whole, in which case
// that per-step pause is dropped and a task-count ceiling (a hard stop, whatever the risk) bounds how many resolved tasks one turn may
// chain. A pause is kept only when something is left to run: pausing on the last step would leave a finished run's checkpoint behind,
// and the next turn would resume it and answer with that run's stale result. Shared part (parts.plan_pacing).
import { Budget, type HarnessCheckpoint } from '@buildaharness/harness'

export interface PacedTask {
  id: string
  risk_level: string
  status: string
}

export interface PlanPacingOptions {
  /** The plan's tasks as the turn starts. */
  tasks: readonly PacedTask[]
  /** Read at each check: the plan went through its mandatory approval, so the per-step risk pause is off and the ceiling applies. */
  executing: () => boolean
  /** Resolved tasks one turn may chain while the plan executes. */
  ceiling: number
  /** The node after which a resolution can be seen. Default `update_task_state`. */
  node?: string
}

/** The `shouldPause` hook of the harness for a durable plan. */
export function createPlanPacing(opts: PlanPacingOptions): (checkpoint: HarnessCheckpoint) => boolean {
  const riskById = new Map(opts.tasks.map((t) => [t.id, t.risk_level] as const))
  const lastStatusById = new Map(opts.tasks.map((t) => [t.id, t.status] as const))
  // Immutable Budget, so the binding is reassigned rather than mutated in place.
  let budget = new Budget({ maxCalls: opts.ceiling })
  const node = opts.node ?? 'update_task_state'
  return (cp) => {
    if (cp.progress.nodeExecutionOrder.at(-1) !== node) return false
    let pause = false
    let resolved = 0
    const executing = opts.executing()
    for (const t of cp.runState.taskGraph.tasks) {
      const prev = lastStatusById.get(t.id)
      if (prev !== t.status && (t.status === 'COMPLETE' || t.status === 'FAILED')) {
        resolved++
        if (!executing) {
          const risk = riskById.get(t.id)
          if (risk === 'MEDIUM' || risk === 'HIGH') pause = true
        }
      }
      lastStatusById.set(t.id, t.status)
    }
    if (executing) {
      budget = budget.consume({ calls: resolved })
      if (budget.isExhausted()) pause = true
    }
    if (pause && !cp.runState.taskGraph.tasks.some((t) => t.status === 'PENDING' || t.status === 'RUNNING')) pause = false
    return pause
  }
}
