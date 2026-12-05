// Two decisions the front of a turn needs that carry no model call: what a per-task plan cancel returns (the reply, the result and what the plan trace
// says), and whether the single-task reframe call is allowed under the layer policy. Shared part (parts.turn_interpreter_support); the wording and the
// plan helpers are the app's, reached through ports.

export interface PlanCancelPlan {
  templateName: string | null
  successCriteria: unknown
  tasks: { id: string; description: string; status: string; cancelled?: boolean }[]
}

export interface PlanCancelPorts<Plan> {
  nextPendingTask(plan: Plan): { description: string } | undefined | null
  completionPct(plan: Plan): number
}

export interface PlanCancelWording {
  /** The reply when the plan goes on: the cancelled task and the next one. */
  next(cancelled: string, nextDescription: string): string
  /** The reply when the cancelled task was the last remaining one. */
  last(cancelled: string): string
}

/**
 * The outcome of a per-task plan cancel: the reply, a result that says the harness was skipped (an empty but present trace, so the Why view still
 * renders) with the plan's status as it now stands (a cancelled task shows as CANCELLED), and what the plan trace records.
 */
export function planCancelOutcome<Plan extends PlanCancelPlan>(updatedPlan: Plan, match: { taskDescription: string }, ports: PlanCancelPorts<Plan>, wording: PlanCancelWording) {
  const next = ports.nextPendingTask(updatedPlan)
  const reply = next ? wording.next(match.taskDescription, next.description) : wording.last(match.taskDescription)
  const completionPct = ports.completionPct(updatedPlan)
  const result = {
    status: 'ok' as const,
    reply,
    riskLevel: 'LOW' as const,
    stepsUsed: 0,
    harnessSkipped: true,
    trace: { nodeExecutionOrder: [] as string[], verificationHealth: { strength: 0, feasibility: 0 }, layerActivity: [] as never[] },
    planStatus: {
      templateName: updatedPlan.templateName,
      successCriteria: updatedPlan.successCriteria as Plan['successCriteria'],
      completionPct,
      tasks: updatedPlan.tasks.map((t) => ({ id: t.id, description: t.description, status: t.cancelled ? ('CANCELLED' as const) : t.status })),
    },
  }
  return { result, reply, planUpdated: { templateName: updatedPlan.templateName, completionPct } }
}

/**
 * Whether the single-task reframe call may run. Under a static policy it always may; under an adaptive one the resolved plan decides; any error in
 * resolving the plan means today's behaviour (allowed).
 */
export function reframePolicyAllows<Plan>(
  mode: string,
  ports: { resolvePlan(): Plan; reframeEnabled(plan: Plan): boolean },
): boolean {
  if (mode !== 'adaptive') return true
  try {
    return ports.reframeEnabled(ports.resolvePlan())
  } catch {
    return true
  }
}
