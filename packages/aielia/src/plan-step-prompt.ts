import { buildStepInstruction as buildStepInstructionPart, defaultOnFlag } from '@buildaharness/runtime'

/**
 * `AUDIT_PLAN_STEP_PROMPT` gate. Default **ON**: while an approved plan runs, the model is told which
 * step it is carrying out. A falsy value (`0` / `false` / `off` / `no` / `disabled`) restores the
 * previous behaviour, where every step was run by re-sending the user's message alone. Read at exactly
 * one site: assistant.ts, where the proposer is wired.
 */
export function planStepPromptEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  return defaultOnFlag(source.AUDIT_PLAN_STEP_PROMPT)
}

/** The instruction that makes one step of a plan a distinct piece of work (shared `plans` part). `description` may carry why a previous attempt was rejected (plan-question.ts's planTasksForRun). */
export function buildStepInstruction(description: string): string {
  return buildStepInstructionPart(description)
}
