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

export type ActRefusal = 'taken_over' | 'changed' | 'withdrawn'

export interface LastCheck {
  /** False when another process has taken the run over. */
  held(): Promise<boolean>
  /** Read now: the revision, and who may be acted on without asking at it. */
  current(): Promise<{ revision: number; allowed: readonly string[] }>
  /** The revision the run was made from. */
  revision: number
  /** Who could be acted on without asking when the run was taken up. */
  allowedAtStart: readonly string[]
  /** True when the person said yes to this very action, so no standing yes is needed. */
  approved: boolean
}

/** Asked at the last moment, before an act that cannot be taken back: why not to do it, or undefined. */
export async function lastMomentRefusal(check: LastCheck): Promise<ActRefusal | undefined> {
  if (!(await check.held())) return 'taken_over'
  const now = await check.current()
  if (now.revision !== check.revision) return 'changed'
  const still = new Set(now.allowed)
  return !check.approved && check.allowedAtStart.some((t) => !still.has(t)) ? 'withdrawn' : undefined
}
