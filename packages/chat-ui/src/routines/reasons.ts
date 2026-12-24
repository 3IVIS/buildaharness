// A failed run's reason comes from the flow engine, which names a step by its id. Here it gets the name the person gave it.
// These are the engine's own fixed messages (runtime/src/errors.ts), not anything a person or a model wrote.
import { ROUTINE_STEP_LABELS, type Routine, type RoutineRun } from '@buildaharness/aielia'

export const stepName = (routine: Routine, stepId: string): string => {
  const step = routine.steps.find((s) => s.id === stepId)
  return step ? step.title || ROUTINE_STEP_LABELS[step.type] : 'A removed step'
}

/**
 * The engine's node `s<i>` (also `ask<i>`, `gate<i>`, `if<i>`) is the run's i-th step, counted from 0, whatever the step's own
 * id is (runtime/src/parts/step-run.ts). The run's own records give the order, so an edited routine cannot shift the names.
 */
export function plainReason(routine: Routine, run: RoutineRun, reason: string): string {
  const named = (node: string): string => {
    const i = /^(?:s|ask|gate|if)(\d+)$/.exec(node)?.[1]
    const step = i === undefined ? undefined : run.steps[Number(i)]
    return step ? `“${stepName(routine, step.stepId)}”` : 'a step'
  }
  return reason
    .replace(/Execution failed at node "([^"]+)"(: )?/g, (_, id: string, more?: string) => `${named(id)} did not work${more ?? ''}`)
    .replace(/Execution aborted at node "([^"]+)"/g, (_, id: string) => `${named(id)} was stopped`)
    .replace(/\bnode "([^"]+)"/g, (_, id: string) => `step ${named(id)}`)
}

export const readableRun = (routine: Routine, run: RoutineRun): RoutineRun =>
  run.reason ? { ...run, reason: plainReason(routine, run, run.reason) } : run
