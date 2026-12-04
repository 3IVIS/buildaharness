import { describe, expect, it } from 'vitest'
import { canRememberUnlessUnknown, evaluateAbandonGate, evaluateRiskGate } from './approval-gate'

const W = { unknown: 'u', high: 'h', bulk: 'b', allow: 'a' }

describe('approval gate', () => {
  it('asks for UNKNOWN, HIGH and a bulk request, in that order', () => {
    expect(evaluateRiskGate({ riskHint: 'UNKNOWN', isBulkReminderRequest: true }, W)).toEqual({ decision: 'REQUIRE_APPROVAL', reason: 'u' })
    expect(evaluateRiskGate({ riskHint: 'HIGH', isBulkReminderRequest: true }, W)).toEqual({ decision: 'REQUIRE_APPROVAL', reason: 'h' })
    expect(evaluateRiskGate({ riskHint: 'LOW', isBulkReminderRequest: true }, W)).toEqual({ decision: 'REQUIRE_APPROVAL', reason: 'b' })
  })
  it('allows the rest', () => {
    expect(evaluateRiskGate({ riskHint: 'MEDIUM', isBulkReminderRequest: false }, W)).toEqual({ decision: 'ALLOW', reason: 'a' })
  })
  it('abandons only a plan that is active', () => {
    expect(evaluateAbandonGate({ hasActivePlan: false, abandonHint: true })).toBe(false)
    expect(evaluateAbandonGate({ hasActivePlan: true, abandonHint: false })).toBe(false)
    expect(evaluateAbandonGate({ hasActivePlan: true, abandonHint: true })).toBe(true)
  })
  it('never remembers an approval for a risk that could not be assessed', () => {
    expect(canRememberUnlessUnknown('UNKNOWN')).toBe(false)
    expect(canRememberUnlessUnknown(undefined)).toBe(true)
    expect(canRememberUnlessUnknown('HIGH')).toBe(true)
  })
})
