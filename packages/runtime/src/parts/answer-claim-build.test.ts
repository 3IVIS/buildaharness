import { describe, expect, it } from 'vitest'
import type { Evidence, VerificationResult } from '@buildaharness/harness'
import { assembleAnswerClaim } from './answer-claim-build'

const ev = (freshness: string): Evidence => ({ freshness }) as unknown as Evidence
const ver = (status: string, critical = false): VerificationResult => ({ has_critical_failure: critical, layer_results: [{ status }] }) as unknown as VerificationResult
const HEALTH = { strength: 0.8, feasibility: 0.6 }

describe('answer claim', () => {
  it('is contradicted before anything else', () => {
    expect(assembleAnswerClaim({ evidence: [], verification: null, contradicted: true, verificationHealth: HEALTH }).verification_status).toBe('contradicted')
  })
  it('has no evidence without observations', () => {
    const c = assembleAnswerClaim({ evidence: [], verification: ver('PASS'), contradicted: false, verificationHealth: HEALTH })
    expect(c).toMatchObject({ verification_status: 'no_evidence', freshness: null, source_type: 'model_reasoning', confidence: 0.6 })
  })
  it('is verified on a pass, and needs grounded when the check is on', () => {
    const base = { evidence: [ev('2026-02'), ev('2026-01')], verification: ver('PASS'), contradicted: false, verificationHealth: HEALTH }
    expect(assembleAnswerClaim(base)).toMatchObject({ verification_status: 'verified', freshness: '2026-01', source_type: 'tool_evidence' })
    expect(assembleAnswerClaim({ ...base, grounding: { verdict: 'not_checked' } }).verification_status).toBe('unverified_attempted')
    const bad = assembleAnswerClaim({ ...base, grounding: { verdict: 'ungrounded', discrepancy: 'total differs' } })
    expect(bad).toMatchObject({ verification_status: 'unverified_attempted', grounding_note: 'total differs' })
    expect(assembleAnswerClaim({ ...base, verification: ver('SKIPPED') }).verification_status).toBe('unverified_attempted')
    expect(assembleAnswerClaim({ ...base, verification: ver('PASS', true) }).verification_status).toBe('unverified_attempted')
  })
})
