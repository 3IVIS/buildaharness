// State foundations: staleness stamps, caller updates, output contract defaults and checkpoint round trips.
import { describe, it, expect } from 'vitest'
import { WorldModel } from './world-model.js'
import { CallerState } from './caller-state.js'
import { ControlState } from './control-state.js'
import { OutputContract } from './output-contract.js'
import { _maybeResolve, StalenessError } from '../generation-id.js'
import { contractShadowCheck } from '../nodes/policy-gates.js'
import { outputValidation } from '../nodes/output-validation.js'

const observation = (id: string) => ({ id, content: `content ${id}`, source: 'test', recorded_at: '2026-01-01T00:00:00Z' })
const belief = (id: string, derived_from: string[]) => ({
  id, statement: `statement ${id}`, confidence: 0.8, derived_from, recorded_at: '2026-01-01T00:00:00Z',
})

describe('WorldModel checkpoint round trip', () => {
  it('keeps generation_id, observations, beliefs with their derivation chain, contradictions and flags', () => {
    const wm = new WorldModel({ generation_id: 3 })
    wm.observations.push(observation('o1'), observation('o2'), observation('o3'))
    wm.addBelief(belief('b1', ['o2', 'o3']))
    wm.addBelief(belief('b2', ['o1']))
    wm.contradictions.push({ id: 'c1', type: 'temporal', severity: 'LOW', scope: 'local', description: 'd', involved_belief_ids: ['b1'] })
    wm.completeness_flags['world_model.beliefs'] = true

    const restored = WorldModel.fromJSON(JSON.parse(JSON.stringify(wm.toJSON())))

    expect(restored.generation_id).toBe(3)
    expect(restored.observations.map((o) => o.content)).toEqual(['content o1', 'content o2', 'content o3'])
    expect(restored.beliefs.map((b) => b.derived_from)).toEqual([['o2', 'o3'], ['o1']])
    expect(restored.contradictions[0].severity).toBe('LOW')
    expect(restored.completeness_flags['world_model.beliefs']).toBe(true)
  })
})

describe('staleness of a stamped control state', () => {
  it('a control state behind the world model is refused, one at the same version is accepted', () => {
    const wm = new WorldModel({ generation_id: 5 })
    expect(() => _maybeResolve(new ControlState({ generation_id: 2 }), wm)).toThrow(StalenessError)
    expect(() => _maybeResolve(new ControlState({ generation_id: 5 }), wm)).not.toThrow()
  })

  it('incrementing N times gives generation_id N', () => {
    const wm = new WorldModel()
    for (let i = 0; i < 5; i++) wm.incrementGenerationId()
    expect(wm.generation_id).toBe(5)
  })
})

describe('CallerState updates', () => {
  it('appends every update to clarification_history in order and marks the constraints changed', () => {
    const cs = new CallerState()
    expect(cs.constraints_changed).toBe(false)
    cs.updateConstraints({ note: 'first' })
    expect(cs.constraints_changed).toBe(true)
    cs.updateConstraints({ note: 'second' })
    expect(cs.clarification_history.map((u) => u.note)).toEqual(['first', 'second'])
  })

  it('replaces success_criteria and records the update that did it', () => {
    const cs = new CallerState({ success_criteria: ['original'] })
    cs.updateConstraints({ success_criteria: ['new criterion'] })
    expect(cs.success_criteria).toEqual(['new criterion'])
    expect(cs.clarification_history.at(-1)).toEqual({ success_criteria: ['new criterion'] })
  })

  it('survives a checkpoint round trip', () => {
    const cs = new CallerState({ current_constraints: ['con1'], success_criteria: ['goal1'], output_preferences: { format: 'json' } })
    cs.updateConstraints({ note: 'clarification 1' })
    const restored = CallerState.fromJSON(JSON.parse(JSON.stringify(cs.toJSON())))
    expect(restored.current_constraints).toEqual(['con1'])
    expect(restored.success_criteria).toEqual(['goal1'])
    expect(restored.output_preferences).toEqual({ format: 'json' })
    expect(restored.clarification_history).toHaveLength(1)
    expect(restored.constraints_changed).toBe(true)
  })
})

describe('OutputContract', () => {
  it('fills the fields a partial contract leaves out', () => {
    const oc = new OutputContract({ required_sections: ['summary'] })
    expect(oc.required_sections).toEqual(['summary'])
    expect(oc.format).toBe('text')
    expect(oc.required_interface_fields).toEqual([])
  })

  it('an empty contract passes both the shadow check and final output validation', () => {
    expect(contractShadowCheck({}, new OutputContract())).toEqual({ passed: true, violations: [] })
    expect(outputValidation({}, new OutputContract(), new CallerState())).toEqual({ passed: true, violations: [] })
  })
})
