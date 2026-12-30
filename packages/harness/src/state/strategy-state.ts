import { z } from 'zod'

export const StrategyTypeSchema = z.enum([
  'DIRECT_EDIT', 'TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'ESCALATE',
])
export type StrategyType = z.infer<typeof StrategyTypeSchema>

export const DEFAULT_STRATEGY_ORDER: StrategyType[] = [
  'DIRECT_EDIT', 'TRACE_EXEC', 'BROADER_SEARCH', 'REIMPLEMENT', 'MINIMAL_FIX', 'ESCALATE',
]

function makeFlatWeights(): Record<string, number> {
  const w = 1 / DEFAULT_STRATEGY_ORDER.length
  return Object.fromEntries(DEFAULT_STRATEGY_ORDER.map(s => [s, w]))
}

export const StrategyStateSchema = z.object({
  current_strategy: StrategyTypeSchema,
  switch_triggers: z.array(z.string()),
  prior_strategy_weights: z.record(z.string(), z.number()),
  recovery_strategy_order: z.array(StrategyTypeSchema).default(() => [...DEFAULT_STRATEGY_ORDER]),
  switch_count: z.number().int().nonnegative(),
  stall_reason: z.string(),
  completion_history: z.array(z.number().int().nonnegative()),
  risk_state_history: z.array(z.string()),
  recovery_was_used: z.boolean(),
  last_failure_class: z.string(),
})
export type StrategyStateData = z.infer<typeof StrategyStateSchema>

/**
 * The same shape with strategy names as free strings. A recovery node's `strategy_order_override` may name strategies
 * outside the six in `StrategyTypeSchema`, so a state that went through such a node cannot be read back by the strict
 * schema; this is the schema for loading it (run state held by a service between calls).
 */
export const LenientStrategyStateSchema = StrategyStateSchema.extend({
  current_strategy: z.string(),
  recovery_strategy_order: z.array(z.string()).default(() => [...DEFAULT_STRATEGY_ORDER]),
})

export class StrategyState {
  current_strategy: StrategyType
  switch_triggers: string[]
  prior_strategy_weights: Record<string, number>
  recovery_strategy_order: StrategyType[]
  switch_count: number
  stall_reason: string
  /** Running count of completed tasks recorded each iteration — used by cannot_make_progress() proxy 1. */
  completion_history: number[]
  /** Risk state string recorded each iteration — used by cannot_make_progress() proxy 4. */
  risk_state_history: string[]
  /** Whether a recovery strategy was used in the current run (P8). */
  recovery_was_used: boolean
  /** The failure class that triggered the most recent strategy switch (P8). */
  last_failure_class: string

  constructor(data?: Partial<StrategyStateData>) {
    this.current_strategy = data?.current_strategy ?? 'DIRECT_EDIT'
    this.switch_triggers = data?.switch_triggers ?? []
    this.prior_strategy_weights = data?.prior_strategy_weights ?? makeFlatWeights()
    this.recovery_strategy_order = data?.recovery_strategy_order ?? [...DEFAULT_STRATEGY_ORDER]
    this.switch_count = data?.switch_count ?? 0
    this.stall_reason = data?.stall_reason ?? ''
    this.completion_history = data?.completion_history ?? []
    this.risk_state_history = data?.risk_state_history ?? []
    this.recovery_was_used = data?.recovery_was_used ?? false
    this.last_failure_class = data?.last_failure_class ?? ''
  }

  toJSON(): StrategyStateData {
    return {
      current_strategy: this.current_strategy,
      switch_triggers: this.switch_triggers,
      prior_strategy_weights: this.prior_strategy_weights,
      recovery_strategy_order: this.recovery_strategy_order,
      switch_count: this.switch_count,
      stall_reason: this.stall_reason,
      completion_history: this.completion_history,
      risk_state_history: this.risk_state_history,
      recovery_was_used: this.recovery_was_used,
      last_failure_class: this.last_failure_class,
    }
  }

  static fromJSON(json: StrategyStateData): StrategyState {
    const parsed = StrategyStateSchema.parse(json)
    return new StrategyState(parsed)
  }

  /** Reads a state whose strategy names may be custom (see `LenientStrategyStateSchema`); every other field is checked as in `fromJSON`. */
  static fromJSONLenient(json: unknown): StrategyState {
    return new StrategyState(LenientStrategyStateSchema.parse(json) as unknown as StrategyStateData)
  }
}
