import { describe, expect, it } from 'vitest'
import { newGoalThreadRecord } from './goal-thread-record'

describe('newGoalThreadRecord', () => {
  it('makes an empty thread with the goal text as criteria and rationale, in the stored key order', () => {
    const r = newGoalThreadRecord({ id: 'g', status: 'READY', mode: 'drafting', description: 'go', relationToSiblings: 'concurrent', siblingIds: ['x'], now: 'T' })
    expect(Object.keys(r)).toEqual(['id', 'status', 'relationToSiblings', 'siblingIds', 'templateName', 'successCriteria', 'rationale', 'tasks', 'mode', 'executingOnPlan', 'createdAt', 'updatedAt'])
    expect(r).toMatchObject({ successCriteria: 'go', rationale: 'go', tasks: [], executingOnPlan: false, createdAt: 'T', updatedAt: 'T' })
  })
})
