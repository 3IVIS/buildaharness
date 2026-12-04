/**
 * Part: the deterministic gate that decides whether a turn's message-level risk needs a person's approval before it goes on. The decision is
 * always recomputed from the underlying signals (the risk level, the bulk-reminder verdict), never read from a boolean the model supplied,
 * so a model's output alone cannot lift the gate. A risk that could not be assessed asks (fail safe), HIGH asks, a bulk reminder asks.
 * The wording of each reason is the app's, passed in.
 */

export type RiskGateDecision = 'ALLOW' | 'REQUIRE_APPROVAL'

export interface RiskGateInput {
  /** The classifier's risk level: a signal, never itself the gate. `UNKNOWN` means the classification failed. */
  riskHint: string
  /** The classifier's bulk-reminder verdict. */
  isBulkReminderRequest: boolean
}

export interface RiskGateWords {
  unknown: string
  high: string
  bulk: string
  allow: string
}

export interface RiskGateResult {
  decision: RiskGateDecision
  reason: string
}

/** Ask for UNKNOWN, HIGH and a bulk reminder; allow otherwise. The reasons are the app's words. */
export function evaluateRiskGate(input: RiskGateInput, words: RiskGateWords): RiskGateResult {
  if (input.riskHint === 'UNKNOWN') return { decision: 'REQUIRE_APPROVAL', reason: words.unknown }
  if (input.riskHint === 'HIGH') return { decision: 'REQUIRE_APPROVAL', reason: words.high }
  if (input.isBulkReminderRequest) return { decision: 'REQUIRE_APPROVAL', reason: words.bulk }
  return { decision: 'ALLOW', reason: words.allow }
}

/** Abandoning a plan takes effect only when a plan really is active: the model's hint alone is never enough. */
export function evaluateAbandonGate(input: { hasActivePlan: boolean; abandonHint: boolean }): boolean {
  return input.hasActivePlan && input.abandonHint
}

/** Whether "do not ask again" may cover this gate: a request that could not be assessed at all is asked every time. */
export function canRememberUnlessUnknown(riskLevel: string | undefined): boolean {
  return riskLevel !== 'UNKNOWN'
}
