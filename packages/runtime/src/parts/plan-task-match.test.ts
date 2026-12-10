import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { createPlanStore, type PlanRecordBase } from './plans'
import { newActivePlanRecord, recordRunAndSummarize } from './plan-task-match'

describe('newActivePlanRecord', () => {
  it('is active and executing with pending tasks, in the stored key order', () => {
    const r = newActivePlanRecord({ templateName: null, successCriteria: 'done', tasks: [{ id: 'a', description: 'A', depends_on: [], riskLevel: 'LOW' }] }, () => 'T')
    expect(JSON.stringify(r)).toBe('{"templateName":null,"successCriteria":"done","rationale":"","tasks":[{"id":"a","description":"A","depends_on":[],"status":"PENDING","riskLevel":"LOW"}],"mode":"active","executingOnPlan":true,"createdAt":"T","updatedAt":"T"}')
  })
})

describe('recordRunAndSummarize', () => {
  it('saves and returns the status block', async () => {
    const memory = new InMemoryAdapter()
    const store = createPlanStore<PlanRecordBase & { rationale: string }>({ memory })
    const p = { ...newActivePlanRecord({ templateName: 't', successCriteria: 'c', tasks: [{ id: 'a', description: 'A', depends_on: [] }, { id: 'b', description: 'B', depends_on: ['a'] }] }, () => 'T') }
    const out = await recordRunAndSummarize(store, 's', p as never, [{ id: 'a', status: 'COMPLETE' }, { id: 'b', status: 'PENDING' }])
    expect(out.completionPct).toBe(50)
    expect(out.planStatus.tasks.map((t) => t.status)).toEqual(['COMPLETE', 'PENDING'])
    expect(((await store.load('s')) as { tasks: unknown[] }).tasks).toHaveLength(2)
  })
})
