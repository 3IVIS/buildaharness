import { describe, expect, it } from 'vitest'
import type { HarnessCheckpoint } from '@buildaharness/harness'
import { createPlanPacing } from './plan-pacing'

const cp = (statuses: Record<string, string>, node = 'update_task_state'): HarnessCheckpoint =>
  ({ progress: { nodeExecutionOrder: [node] }, runState: { taskGraph: { tasks: Object.entries(statuses).map(([id, status]) => ({ id, status })) } } }) as unknown as HarnessCheckpoint

const tasks = [
  { id: 'a', risk_level: 'LOW', status: 'PENDING' },
  { id: 'b', risk_level: 'HIGH', status: 'PENDING' },
  { id: 'c', risk_level: 'LOW', status: 'PENDING' },
]

describe('createPlanPacing', () => {
  it('ignores other nodes, and a LOW step does not pause', () => {
    const p = createPlanPacing({ tasks, executing: () => false, ceiling: 10 })
    expect(p(cp({ a: 'COMPLETE', b: 'PENDING', c: 'PENDING' }, 'other'))).toBe(false)
    expect(p(cp({ a: 'COMPLETE', b: 'PENDING', c: 'PENDING' }))).toBe(false)
  })
  it('pauses after a HIGH step resolves while the plan is not executing, but not when nothing is left', () => {
    const p = createPlanPacing({ tasks, executing: () => false, ceiling: 10 })
    expect(p(cp({ a: 'COMPLETE', b: 'COMPLETE', c: 'PENDING' }))).toBe(true)
    const last = createPlanPacing({ tasks, executing: () => false, ceiling: 10 })
    expect(last(cp({ a: 'COMPLETE', b: 'COMPLETE', c: 'COMPLETE' }))).toBe(false)
  })
  it('an executing plan has no risk pause but stops at the ceiling', () => {
    const p = createPlanPacing({ tasks, executing: () => true, ceiling: 2 })
    expect(p(cp({ a: 'COMPLETE', b: 'PENDING', c: 'PENDING' }))).toBe(false)
    expect(p(cp({ a: 'COMPLETE', b: 'COMPLETE', c: 'PENDING' }))).toBe(true)
  })
})
