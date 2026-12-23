/**
 * Part: references between the steps of an ordered list. A step may only use a step that comes before it, and only one that gives the kind
 * of output it needs. Generic over the step type: what a step refers to and what it gives come from the caller, as does the wording. Pure.
 */

export interface StepRef {
  /** Which reference this is, in the app's words (e.g. "onlyIf"). */
  name: string
  /** The id of the step referred to; empty or absent when none was chosen. */
  to: string | undefined
  /** The output kinds that will do; absent: any step that gives an output. */
  kinds?: readonly string[]
}

export interface StepRefRules<T> {
  refs(step: T): readonly StepRef[]
  /** The kind of output a step gives; undefined for none. */
  gives(step: T): string | undefined
}

export type StepRefCode = 'unset' | 'missing' | 'not_earlier' | 'wrong_kind'

export interface StepRefProblem {
  stepId: string
  name: string
  code: StepRefCode
  to?: string
}

/** Every broken reference, in step order. `steps` is in running order. */
export function stepRefProblems<T extends { id: string }>(steps: readonly T[], rules: StepRefRules<T>): StepRefProblem[] {
  const at = new Map(steps.map((s, i) => [s.id, i]))
  const problems: StepRefProblem[] = []
  steps.forEach((step, index) => {
    for (const { name, to, kinds } of rules.refs(step)) {
      const found = (code: StepRefCode) => problems.push({ stepId: step.id, name, code, ...(to ? { to } : {}) })
      if (!to) { found('unset'); continue }
      const target = at.get(to)
      if (target === undefined) found('missing')
      else if (target >= index) found('not_earlier')
      else {
        const kind = rules.gives(steps[target]!)
        if (kind === undefined || (kinds && !kinds.includes(kind))) found('wrong_kind')
      }
    }
  })
  return problems
}
