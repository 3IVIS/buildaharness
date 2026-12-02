import { describe, it, expect } from 'vitest'
import { createTurnControlPlaneState, recordToolOutcome, moreRestrictiveControlState, toolAvailabilityManifest } from './tool-control-plane'
import { evaluateToolGate } from './tool-gate'

const manifest = { read_file: { effect: 'read' as const } }
const gate = (state: ReturnType<typeof createTurnControlPlaneState>) => evaluateToolGate({ tool: 'read_file', manifest, risk: 'LOW', controlState: state.controlState })

describe('parts.tool_control_plane', () => {
  it('lists every named tool as available', () => {
    expect(toolAvailabilityManifest(['a'])).toEqual({ a: { available: true, fallback_tool: null } })
  })

  it('the ninth identical failing call is denied (eight failures are counted first)', () => {
    const state = createTurnControlPlaneState(['read_file'])
    for (let i = 1; i <= 8; i++) {
      expect(gate(state).decision, `call ${i}`).toBe('allow')
      recordToolOutcome(state, { toolName: 'read_file', ok: false, callKey: 'read_file:a', summary: 'read_file failed: EIO' })
    }
    const ninth = gate(state)
    expect(ninth.decision).toBe('deny')
    expect(ninth.rule).toBe('control_deny')
  })

  it('a negative answer is free twice, then counts as a retry loop', () => {
    const state = createTurnControlPlaneState(['read_file'])
    for (let i = 0; i < 10; i++) recordToolOutcome(state, { toolName: 'read_file', ok: true, negative: true, callKey: 'read_file:x', summary: 'no such file' })
    expect(state.failureDiagnostics.failure_history).toHaveLength(8)
    expect(gate(state).decision).toBe('deny')
  })

  it('different negative probes never close the gate', () => {
    const state = createTurnControlPlaneState(['read_file'])
    for (let i = 0; i < 20; i++) recordToolOutcome(state, { toolName: 'read_file', ok: true, negative: true, callKey: `read_file:${i}`, summary: 'no such file' })
    expect(gate(state).decision).toBe('allow')
  })

  it('pinNormal records but never restricts', () => {
    const state = createTurnControlPlaneState(['read_file'], { pinNormal: true })
    for (let i = 0; i < 12; i++) recordToolOutcome(state, { toolName: 'read_file', ok: false, summary: 'boom' })
    expect(state.failureDiagnostics.failure_history).toHaveLength(12)
    expect(gate(state).decision).toBe('allow')
  })

  it('the more restrictive state wins, ties keep the first', () => {
    const denied = createTurnControlPlaneState(['read_file'])
    for (let i = 0; i < 8; i++) recordToolOutcome(denied, { toolName: 'read_file', ok: false, summary: 'boom' })
    const fresh = createTurnControlPlaneState(['read_file'])
    expect(moreRestrictiveControlState(fresh.controlState, denied.controlState)).toBe(denied.controlState)
    expect(moreRestrictiveControlState(denied.controlState, fresh.controlState)).toBe(denied.controlState)
    expect(moreRestrictiveControlState(fresh.controlState, createTurnControlPlaneState([]).controlState)).toBe(fresh.controlState)
  })
})
