/**
 * Part: the honesty signal attached to a reply that went through the harness: what the evidence was, how sure, how fresh, and whether the reply
 * was verified, built only from signals the layers already computed and never from the reply's wording. `contradicted` beats everything, no
 * evidence is `no_evidence`, `verified` needs a passed verification layer with no critical failure and, when the reply-vs-results check is on, a
 * `grounded` verdict; anything else is `unverified_attempted`. A discrepancy found by the check is kept as one sentence.
 */
import type { Evidence, VerificationResult } from '@buildaharness/harness'

export type ClaimSourceType = 'tool_evidence' | 'model_reasoning'
export type ClaimVerificationStatus = 'verified' | 'unverified_attempted' | 'contradicted' | 'no_evidence'

export interface ClaimResult {
  evidence: Evidence[]
  confidence: number
  freshness: string | null
  source_type: ClaimSourceType
  verification_status: ClaimVerificationStatus
  grounding_note?: string
}

/** The reply-vs-results check's verdict, as far as the claim reads it. */
export interface ClaimGrounding {
  verdict: string
  discrepancy?: string
}

export interface ClaimInput {
  evidence: Evidence[]
  verification: VerificationResult | null
  contradicted: boolean
  verificationHealth: { strength: number; feasibility: number }
  /** `undefined` means the check is switched off; any result, `not_checked` included, means it is on. */
  grounding?: ClaimGrounding
}

export function assembleAnswerClaim(input: ClaimInput): ClaimResult {
  const { evidence, verification, contradicted, verificationHealth, grounding } = input
  const mechanicallyVerified = !!verification && !verification.has_critical_failure && verification.layer_results.some((lr) => lr.status === 'PASS')

  const verification_status: ClaimVerificationStatus = contradicted
    ? 'contradicted'
    : evidence.length === 0
      ? 'no_evidence'
      : mechanicallyVerified && (grounding === undefined || grounding.verdict === 'grounded')
        ? 'verified'
        : 'unverified_attempted'

  const freshness = evidence.length === 0
    ? null
    : evidence.reduce((oldest, e) => (e.freshness < oldest ? e.freshness : oldest), evidence[0].freshness)

  return {
    evidence,
    confidence: Math.min(verificationHealth.strength, verificationHealth.feasibility),
    freshness,
    source_type: evidence.length > 0 ? 'tool_evidence' : 'model_reasoning',
    verification_status,
    ...(grounding?.verdict === 'ungrounded' && grounding.discrepancy ? { grounding_note: grounding.discrepancy } : {}),
  }
}
