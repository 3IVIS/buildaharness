import { describe, it, expect } from 'vitest'
import { HarnessRunState } from './harness-run-state.js'
import { WorldModel } from './state/world-model.js'
import { ControlState } from './state/control-state.js'
import { HarnessStateWireSchema, AskAnswerWireSchema, SurfaceBlockerWireSchema, toWireState } from './harness-state-wire.js'

const wireDefaults = {
  experience_store_ref: {},
  escalation_pending: false,
  pending_escalation: null,
  pending_clarification: null,
  process_concept_id: null,
  pending_reviewer_verdict: null,
  pending_supervisor_directive: null,
  pending_investigation: null,
  supervisor_ask_user_count: 0,
}

describe('harness state wire schema', () => {
  it('accepts HarnessRunState.toJSON() once mapped to wire keys', () => {
    const wm = new WorldModel({ generation_id: 3 })
    const state = new HarnessRunState({ worldModel: wm, controlState: new ControlState({ execution_mode: 'CAUTIOUS' }) })
    const wire = { ...toWireState(state.toJSON() as unknown as Record<string, unknown>), ...wireDefaults }
    expect(HarnessStateWireSchema.safeParse(wire).success).toBe(true)
  })

  it('rejects a mixed-shape answer and a five-question batch', () => {
    expect(AskAnswerWireSchema.safeParse({ questionId: 'q', kind: 'free_text', freeText: 'x', selectedLabels: ['a'] }).success).toBe(false)
    expect(AskAnswerWireSchema.safeParse({ questionId: 'q', kind: 'selected', selectedLabels: [] }).success).toBe(false)
    const base = { reason: 'blocked_state', missing_info: [], current_task_summary: '', escalated_at: 'now' }
    const five = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, question: '?' }))
    expect(SurfaceBlockerWireSchema.safeParse({ ...base, questions: five }).success).toBe(false)
    expect(SurfaceBlockerWireSchema.safeParse(base).success).toBe(true)
  })
})
