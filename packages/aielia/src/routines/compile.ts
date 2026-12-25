// A routine as a run of the shared step_run part (FlowRuntime): each step is the registered node `routine.<type>`,
// given its typed parameters and the outputs of the steps it names; only a send has targets, so only a send waits.
// A yes/no step's output is `{ yes: boolean }`. No field of a plan comes from a model or a page. Pure.
import { advanceStepRun, allAllowed, grantAllowance } from '@buildaharness/runtime'
import type { RunStep, StepRunPlan, StepRunPorts, WaitingStep } from '@buildaharness/runtime'
import { ROUTINE_VERSION, unattendedRecipients } from './model.js'
import type { Routine, RoutineRun, RoutineStep } from './model.js'

export const routineNodeId = (type: RoutineStep['type']): string => `routine.${type}`

// in a test run a send is told not to send, and so has nothing to wait for
function runStep(step: RoutineStep, test: boolean): RunStep {
  const { id, order: _order, title: _title, onlyIf, type, ...params } = step
  const config: Record<string, unknown> = { ...params }
  const inputs: NonNullable<RunStep['inputs']> = []
  if (step.type === 'changed_since_last') inputs.push({ name: 'input', from: step.input })
  if (step.type === 'send_email') inputs.push({ name: 'draft', from: step.draft })
  if ('inputs' in step) step.inputs.forEach((from, i) => inputs.push({ name: `input_${i}`, from }))
  for (const reference of ['input', 'draft', 'inputs']) delete config[reference]
  // what a step remembers or writes is kept apart by its id
  if (type === 'changed_since_last' || type === 'save_note') config.key = id
  if (step.type === 'send_email' && test) config.dryRun = true
  return {
    id,
    node: routineNodeId(type),
    config,
    inputs,
    ...(onlyIf !== undefined && { onlyIf }),
    ...(step.type === 'send_email' && !test && { targets: step.to }),
  }
}

export function routinePlan(routine: Routine, trigger?: RoutineRun['trigger']): StepRunPlan {
  return { id: routine.id, revision: routine.revision, steps: [...routine.steps].sort((a, b) => a.order - b.order).map((s) => runStep(s, trigger === 'test')) }
}

/** A run that has not started. */
export function createRoutineRun(routine: Routine, o: { id: string; trigger: RoutineRun['trigger']; now: number }): RoutineRun {
  const steps = routinePlan(routine, o.trigger).steps.map((s) => ({ stepId: s.id, state: 'pending' as const }))
  return { formatVersion: ROUTINE_VERSION, id: o.id, routineId: routine.id, revision: routine.revision, trigger: o.trigger, state: 'queued', startedAt: o.now, steps }
}

/** How much of a step's input and output a run record keeps: room for a whole email. */
const RECORD_CHARS = 8000

const ENDED: ReadonlySet<RoutineRun['state']> = new Set(['done', 'stopped', 'failed', 'skipped', 'missed'])

export interface RoutineRunPorts extends Omit<StepRunPorts, 'allowed'> {
  /** The routine as stored now, read again before a send, so that a withdrawn allowance or an edit holds at once. */
  current?: () => Routine
}

/**
 * Starts or carries on a run and returns its new record. An ended run is returned as it is (its stored flow may be
 * gone). `approve` is the person's own yes to what `waiting` showed; after any edit of the routine it is refused.
 */
export async function advanceRoutineRun(
  routine: Routine,
  run: RoutineRun,
  ports: RoutineRunPorts,
  options: { approve?: { stepId: string; fingerprint: string } } = {},
): Promise<{ run: RoutineRun; waiting?: WaitingStep; reason?: string }> {
  if (ENDED.has(run.state)) return { run }
  const now = ports.now ?? Date.now
  if (routine.id !== run.routineId || routine.revision !== run.revision) {
    const reason = 'the routine has changed since this run started'
    return { run: { ...run, state: 'stopped', reason, endedAt: now() }, reason }
  }
  const allowed = (step: RunStep) => {
    const latest = ports.current?.() ?? routine
    const named = grantAllowance(unattendedRecipients(latest), latest.revision)
    return allAllowed(named, run.revision, step.targets ?? [])
  }
  const outcome = await advanceStepRun(routinePlan(routine, run.trigger), run.id, { ...ports, allowed }, { ...options, previous: run.steps, clip: RECORD_CHARS })
  const { state, reason, maybeSent, waiting, steps } = outcome
  return {
    run: {
      ...run,
      state,
      steps,
      ...(reason !== undefined && state !== 'waiting_for_approval' && { reason }),
      ...(maybeSent && { maybeSent }),
      ...(ENDED.has(state) && { endedAt: now() }),
    },
    ...(waiting && { waiting }),
    ...(reason !== undefined && { reason }),
  }
}
