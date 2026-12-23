// A standing yes, beside approval.ts: these named targets may be acted on without asking, and only while the thing
// that was allowed is still at the revision it was allowed for. It grants nothing by itself; a host asks it before
// asking the person. Pure.

export interface Allowance {
  targets: string[]
  revision: number
}

export function grantAllowance(targets: readonly string[], revision: number): Allowance {
  return { targets: [...new Set(targets)], revision }
}

/** The targets that may be acted on without asking at this revision. */
export function allowedTargets(allowance: Allowance | undefined, revision: number): string[] {
  return allowance && allowance.revision === revision ? allowance.targets : []
}

/** True only when every target is named; no targets is not a yes. Targets are compared exactly. */
export function allAllowed(allowance: Allowance | undefined, revision: number, targets: readonly string[]): boolean {
  const allowed = new Set(allowedTargets(allowance, revision))
  return targets.length > 0 && targets.every((t) => allowed.has(t))
}

/**
 * For a change that did not touch what was allowed: an allowance that held before holds after. The caller withdraws
 * it (passes undefined) when the change did touch it.
 */
export function carryAllowance(allowance: Allowance | undefined, from: number, to: number): Allowance | undefined {
  return allowance && allowance.revision === from ? { ...allowance, revision: to } : undefined
}
