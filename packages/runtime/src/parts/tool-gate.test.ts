import { describe, it, expect } from 'vitest'
import { evaluateToolGate, toolPolicyFrom, type ToolGateInput, type ToolManifest } from './tool-gate'

const manifest: ToolManifest = {
  look: { effect: 'read' },
  note: { effect: 'local' },
  draft: { effect: 'review' },
  move: { effect: 'reversible' },
  send: { effect: 'outward' },
}
type State = NonNullable<ToolGateInput['controlState']>
const open: State = { permission: 'ALLOW', execution_mode: 'NORMAL', escalation: 'NONE' }
const denied: State = { ...open, permission: 'DENY' }
const gate = (tool: string, extra: Partial<ToolGateInput> = {}) => evaluateToolGate({ tool, manifest, ...extra })

describe('evaluateToolGate', () => {
  it('allows a declared tool that is not outward', () => {
    for (const tool of ['look', 'note', 'draft', 'move']) expect(gate(tool, { risk: 'HIGH', controlState: open }).decision, tool).toBe('allow')
  })

  it('always asks for an outward tool, even under a denying state', () => {
    for (const controlState of [open, denied]) expect(gate('send', { risk: 'LOW', controlState })).toMatchObject({ decision: 'require_approval', rule: 'outward' })
  })

  it('asks for review and reversible tools proposed from untrusted content, and echoes the origin', () => {
    for (const tool of ['draft', 'move']) {
      expect(gate(tool, { origin: 'untrusted', controlState: denied })).toMatchObject({ decision: 'require_approval', rule: 'untrusted_origin', origin: 'untrusted' })
    }
    expect(gate('look', { origin: 'untrusted' }).decision).toBe('allow')
    expect(gate('note', { origin: 'untrusted' }).decision).toBe('allow')
    expect(gate('move', { origin: 'user' }).decision).toBe('allow')
  })

  it('denies when the control state denies, before escalation and risk', () => {
    expect(gate('look', { risk: 'UNKNOWN', controlState: { ...denied, escalation: 'HUMAN_REQUIRED' } })).toMatchObject({ decision: 'deny', rule: 'control_deny' })
  })

  it('asks on escalation, then on unknown risk', () => {
    for (const escalation of ['HUMAN_REQUIRED', 'SYSTEM_BREAKING'] as const) {
      expect(gate('look', { risk: 'UNKNOWN', controlState: { ...open, escalation } }).rule).toBe('escalation')
    }
    expect(gate('look', { risk: 'UNKNOWN', controlState: open })).toMatchObject({ decision: 'require_approval', rule: 'unknown_risk' })
  })

  it.each(['other', 'constructor', 'toString', '__proto__', ''])('asks for the unlisted tool "%s", and a denying state still denies it', (tool) => {
    expect(gate(tool, { controlState: open })).toMatchObject({ decision: 'require_approval', rule: 'unlisted' })
    expect(gate(tool, { controlState: denied }).decision).toBe('deny')
  })

  it('counts an unreadable manifest entry as unlisted, without throwing', () => {
    const broken = [
      { x: undefined },
      { x: null },
      { x: {} },
      { x: { effect: 'harmless' } },
      { get x(): never { throw new Error('boom') } },
      null,
    ] as unknown as ToolManifest[]
    for (const bad of broken) expect(evaluateToolGate({ tool: 'x', manifest: bad }).rule).toBe('unlisted')
  })
})

describe('toolPolicyFrom', () => {
  const request = (tool: string) => ({ nodeId: 'n', tool, args: {} })

  it('answers a flow with the gate decision, reading the context at each call', () => {
    let controlState = open
    const policy = toolPolicyFrom(manifest, () => ({ controlState }))
    expect(policy.check!(request('look'))).toBe('allow')
    expect(policy.check!(request('send'))).toBe('require_approval')
    controlState = denied
    expect(policy.check!(request('look'))).toBe('deny')
    expect(policy.approve).toBeUndefined()
  })

  it('passes the approver through', () => {
    const approve = async () => true
    expect(toolPolicyFrom(manifest, undefined, approve).approve).toBe(approve)
  })
})
