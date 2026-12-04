import { describe, expect, it } from 'vitest'
import { planCancelOutcome, reframePolicyAllows } from './turn-interpreter-support'

const wording = { next: (c: string, n: string) => `C ${c} next ${n}`, last: (c: string) => `C ${c} last` }
const plan = { templateName: 'T', successCriteria: ['x'], tasks: [{ id: 'a', description: 'A', status: 'PENDING', cancelled: true }, { id: 'b', description: 'B', status: 'COMPLETE' }] }

describe('planCancelOutcome', () => {
  it('names the next task when there is one, and shows a cancelled task as CANCELLED', () => {
    const o = planCancelOutcome(plan, { taskDescription: 'A' }, { nextPendingTask: () => ({ description: 'B' }), completionPct: () => 50 }, wording)
    expect(o.reply).toBe('C A next B')
    expect(o.planUpdated).toEqual({ templateName: 'T', completionPct: 50 })
    expect(o.result).toMatchObject({ status: 'ok', riskLevel: 'LOW', stepsUsed: 0, harnessSkipped: true, planStatus: { completionPct: 50, tasks: [{ id: 'a', status: 'CANCELLED' }, { id: 'b', status: 'COMPLETE' }] } })
    expect(o.result.trace).toEqual({ nodeExecutionOrder: [], verificationHealth: { strength: 0, feasibility: 0 }, layerActivity: [] })
  })
  it('says the plan is complete when the cancelled task was the last one', () => {
    expect(planCancelOutcome(plan, { taskDescription: 'A' }, { nextPendingTask: () => undefined, completionPct: () => 100 }, wording).reply).toBe('C A last')
  })
})

describe('reframePolicyAllows', () => {
  it('always allows under a static policy without resolving anything', () => {
    expect(reframePolicyAllows('static', { resolvePlan: () => { throw new Error('no') }, reframeEnabled: () => false })).toBe(true)
  })
  it('asks the resolved plan under an adaptive policy and allows when resolving fails', () => {
    expect(reframePolicyAllows('adaptive', { resolvePlan: () => 1, reframeEnabled: (p) => p === 2 })).toBe(false)
    expect(reframePolicyAllows('adaptive', { resolvePlan: () => 2, reframeEnabled: (p) => p === 2 })).toBe(true)
    expect(reframePolicyAllows('adaptive', { resolvePlan: () => { throw new Error('x') }, reframeEnabled: () => false })).toBe(true)
  })
})
