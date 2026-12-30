import { z } from 'zod'

/**
 * Phase 7 of the internal plan: a generic,
 * reusable resource budget, mirroring adapter/harness/recovery.py's RecoveryBudget shape
 * (four max_* caps + four *_used counters, isExhausted() as OR-of-thresholds, immutable —
 * consume() returns a new instance rather than mutating in place, so a caller can't
 * accidentally share/alias a budget across two unrelated objectives). Unlike RecoveryBudget,
 * which is scoped to the recovery layer specifically (tool calls/cost/time/plan revisions),
 * this type is deliberately domain-neutral (calls/cost/time/parallelism) so any caller —
 * batch-research today, other future harness consumers — can reuse it instead of hand-rolling
 * its own ad-hoc counter-plus-constant pair. Domain-specific calibration knobs (e.g.
 * batch-research's slack factor or large-projection threshold) have no analog here by design;
 * they stay as separate config passed alongside a Budget, not squeezed into it.
 */
/** A limit: a non-negative number, or `Infinity` for none. `z.number()` alone refuses `Infinity`. */
const limit = z.union([z.number().nonnegative(), z.literal(Number.POSITIVE_INFINITY)])

export const BudgetSchema = z.object({
  maxCalls: limit,
  maxCost: limit,
  maxTime: limit,
  maxParallelism: limit,
  callsUsed: z.number().nonnegative(),
  costUsed: z.number().nonnegative(),
  timeUsed: z.number().nonnegative(),
  parallelismUsed: z.number().nonnegative(),
  /** Model tokens. Optional, and written only when it is limited or used, so budgets saved without it still load. */
  maxTokens: limit.optional(),
  tokensUsed: z.number().nonnegative().optional(),
})
export type BudgetData = z.infer<typeof BudgetSchema>

export interface BudgetConsumption {
  calls?: number
  cost?: number
  time?: number
  parallelism?: number
  tokens?: number
}

export class Budget {
  readonly maxCalls: number
  readonly maxCost: number
  readonly maxTime: number
  readonly maxParallelism: number
  readonly callsUsed: number
  readonly costUsed: number
  readonly timeUsed: number
  readonly parallelismUsed: number
  readonly maxTokens: number
  readonly tokensUsed: number

  constructor(data?: Partial<BudgetData>) {
    this.maxCalls = data?.maxCalls ?? Infinity
    this.maxCost = data?.maxCost ?? Infinity
    this.maxTime = data?.maxTime ?? Infinity
    this.maxParallelism = data?.maxParallelism ?? Infinity
    this.callsUsed = data?.callsUsed ?? 0
    this.costUsed = data?.costUsed ?? 0
    this.timeUsed = data?.timeUsed ?? 0
    this.parallelismUsed = data?.parallelismUsed ?? 0
    this.maxTokens = data?.maxTokens ?? Infinity
    this.tokensUsed = data?.tokensUsed ?? 0
  }

  /** Any single exhausted dimension exhausts the whole budget — same OR-of-thresholds rule
   * as RecoveryBudget.is_exhausted(), for the same reason: a budget generous on cost but out
   * of calls shouldn't be treated as still usable. */
  isExhausted(): boolean {
    return (
      this.callsUsed >= this.maxCalls ||
      this.costUsed >= this.maxCost ||
      this.timeUsed >= this.maxTime ||
      this.parallelismUsed >= this.maxParallelism ||
      this.tokensUsed >= this.maxTokens
    )
  }

  /** Remaining room on one dimension, floored at 0 (never negative). */
  remaining(dimension: 'calls' | 'cost' | 'time' | 'parallelism' | 'tokens'): number {
    switch (dimension) {
      case 'calls':
        return Math.max(0, this.maxCalls - this.callsUsed)
      case 'cost':
        return Math.max(0, this.maxCost - this.costUsed)
      case 'time':
        return Math.max(0, this.maxTime - this.timeUsed)
      case 'parallelism':
        return Math.max(0, this.maxParallelism - this.parallelismUsed)
      case 'tokens':
        return Math.max(0, this.maxTokens - this.tokensUsed)
    }
  }

  /** Returns a new Budget with the given deltas added to the used counters — immutable, like
   * RecoveryBudget.consume(). */
  consume(delta: BudgetConsumption): Budget {
    return new Budget({
      maxCalls: this.maxCalls,
      maxCost: this.maxCost,
      maxTime: this.maxTime,
      maxParallelism: this.maxParallelism,
      callsUsed: this.callsUsed + (delta.calls ?? 0),
      costUsed: this.costUsed + (delta.cost ?? 0),
      timeUsed: this.timeUsed + (delta.time ?? 0),
      parallelismUsed: this.parallelismUsed + (delta.parallelism ?? 0),
      maxTokens: this.maxTokens,
      tokensUsed: this.tokensUsed + (delta.tokens ?? 0),
    })
  }

  toJSON(): BudgetData {
    return {
      maxCalls: this.maxCalls,
      maxCost: this.maxCost,
      maxTime: this.maxTime,
      maxParallelism: this.maxParallelism,
      callsUsed: this.callsUsed,
      costUsed: this.costUsed,
      timeUsed: this.timeUsed,
      parallelismUsed: this.parallelismUsed,
      ...(this.maxTokens !== Infinity ? { maxTokens: this.maxTokens } : {}),
      ...(this.tokensUsed > 0 ? { tokensUsed: this.tokensUsed } : {}),
    }
  }

  static fromJSON(json: Partial<BudgetData>): Budget {
    return new Budget(json)
  }
}

/**
 * The recovery budget (`HarnessRunOptions.recoveryBudget`): how much re-planning one run may spend getting unstuck. On a
 * Budget, `calls` counts recovery plan revisions — the one thing the run itself consumes, as in the Python runtime. The
 * limits are RecoveryBudget's defaults (adapter/harness/recovery.py): 3 plan revisions, 2.0 cost, 300 seconds. Cost and
 * time are never consumed by the run; they only matter for a budget handed in already spent. (RecoveryBudget's
 * max_tool_calls has no counterpart: nothing in either runtime consumes it.)
 */
export function makeRecoveryBudget(limits?: Partial<BudgetData>): Budget {
  return new Budget({ maxCalls: 3, maxCost: 2, maxTime: 300, ...limits })
}
