import { describe, expect, it } from 'vitest'
import { startTurn, correctionOptions, isAcceptedCorrection, turnSignal, type StartTurnPorts } from './turn-entry'

function ports(options: StartTurnPorts<string>['options'], admission = { allowed: true } as { allowed: boolean; reason?: string }) {
  const log: string[] = []
  const p: StartTurnPorts<string> = {
    options,
    start: () => log.push('start'),
    traceStart: () => log.push('trace start'),
    startMessage: () => log.push('start message'),
    logUserMessage: () => log.push('log user'),
    logGateRetry: () => log.push('log gate'),
    checkSpend: async () => { log.push('check'); return admission },
    traceRefused: () => log.push('trace refused'),
    refused: (reason) => `refused: ${reason}`,
  }
  return { p, log }
}

describe('startTurn', () => {
  it('runs reset, trace, message bookkeeping, log and the ceiling check in that order for a new message', async () => {
    const { p, log } = ports({})
    expect(await startTurn(p)).toEqual({ admitted: true })
    expect(log).toEqual(['start', 'trace start', 'start message', 'log user', 'check'])
  })
  it('logs a message-level approval as a gate retry, not as a new message', async () => {
    const { p, log } = ports({ approved: true })
    await startTurn(p)
    expect(log).toEqual(['start', 'trace start', 'log gate', 'check'])
  })
  it('does not check the ceiling for a resume or a correction, and logs no message for them', async () => {
    for (const options of [{ pendingActionId: 'a1' }, { auditRetry: true }]) {
      const { p, log } = ports(options, { allowed: false, reason: 'cap' })
      expect(await startTurn(p)).toEqual({ admitted: true })
      expect(log).not.toContain('check')
      expect(log).not.toContain('log user')
    }
  })
  it('refuses a turn over the ceiling with its reason and a closing trace', async () => {
    const { p, log } = ports({}, { allowed: false, reason: 'cap crossed' })
    expect(await startTurn(p)).toEqual({ admitted: false, result: 'refused: cap crossed' })
    expect(log.slice(-2)).toEqual(['check', 'trace refused'])
  })
})

describe('turn helpers', () => {
  it('a resume by id is not stopped by the call signal', () => {
    const signal = new AbortController().signal
    expect(turnSignal({ signal })).toBe(signal)
    expect(turnSignal({ signal, pendingActionId: 'x' })).toBeUndefined()
  })
  it('a correction keeps the call and clears every resume id', () => {
    expect(correctionOptions({ onToken: 1, approved: true, pendingActionId: 'a', pendingClarificationId: 'c', planApprovalId: 'p' }, 's1')).toEqual({
      onToken: 1, sessionId: 's1', auditRetry: true, approved: undefined, pendingActionId: undefined, pendingClarificationId: undefined, planApprovalId: undefined,
    })
  })
  it('accepts a finished or paused correction only', () => {
    expect(['ok', 'needs_approval', 'needs_clarification', 'needs_plan_approval'].every(isAcceptedCorrection)).toBe(true)
    expect(['escalated', 'cancelled'].some(isAcceptedCorrection)).toBe(false)
  })
})
