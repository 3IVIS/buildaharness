/**
 * `AUDIT_HARNESS_TOKEN_BUDGET` gate. Default **OFF**: the harness's memory layer keeps its `token_budget` at 0 used of 200,000,
 * so its context-compression pressure test (90%) can never trip, exactly as before. A positive integer turns it on and IS the
 * budget (`AUDIT_HARNESS_TOKEN_BUDGET=30000`): the turn's real model usage (input + output tokens, every call the turn made) is
 * reported to the harness each iteration, and compression runs once usage passes 90% of the total. What it trims is the harness's
 * own bookkeeping (compressed-structure and pruned-region records), never the model's conversation context — that is
 * `semantic-compaction.ts`. Read at one site: harness-bridge.ts.
 */
import { featureBudget, resolveFeatures, type FeatureDef } from '@buildaharness/runtime'

/** The budget as data for the shared `features` part: a positive whole number is the budget; 0 (the default) is off. */
const TOKEN_BUDGET_FEATURE: FeatureDef = {
  id: 'harnessTokenBudget',
  description: 'Token budget the harness compresses its own bookkeeping against; 0 is off',
  kind: 'budget',
  default: 0,
  min: 0,
  minExclusive: true,
  max: Number.MAX_SAFE_INTEGER,
  integer: true,
  who: 'operator',
  env: 'AUDIT_HARNESS_TOKEN_BUDGET',
}

export function harnessTokenBudgetTotal(env?: Record<string, string | undefined>): number | undefined {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_HARNESS_TOKEN_BUDGET ?? '').trim()
  // Digits only, as before: the part would also read "1e3" or "0x10" as numbers.
  if (!/^\d+$/.test(raw)) return undefined
  const total = featureBudget(resolveFeatures([TOKEN_BUDGET_FEATURE], {}, { AUDIT_HARNESS_TOKEN_BUDGET: raw }), TOKEN_BUDGET_FEATURE.id)
  return total > 0 ? total : undefined
}
