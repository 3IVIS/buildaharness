import { describe, expect, it } from 'vitest'
import { sampleNineTaskPlan } from './sample-plan'

describe('sample plan', () => {
  it('has nine tasks covering every status, each depending on an earlier one', () => {
    const plan = sampleNineTaskPlan()
    expect(plan.tasks).toHaveLength(9)
    expect(new Set(plan.tasks.map((t) => t.status))).toEqual(new Set(['COMPLETE', 'RUNNING', 'PENDING', 'HUMAN_REQUIRED', 'BLOCKED', 'FAILED']))
    const ids = plan.tasks.map((t) => t.id)
    for (const t of plan.tasks) for (const d of t.depends_on) expect(ids.indexOf(d)).toBeLessThan(ids.indexOf(t.id))
  })
})
