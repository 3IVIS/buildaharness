import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { createPlanStore, type PlanRecordBase } from './plans'
import { matchTaskCancel, newActivePlanRecord, recordRunAndSummarize } from './plan-task-match'

const tables = { verbs: [new RegExp('\\b(cancel|skip|drop)\\b', 'i')], reference: [new RegExp('\\b(task|step|plan)\\b', 'i')], stopwords: new Set(['that', 'this']) }
const plan = { tasks: [{ id: 'budget', description: 'work out the daily budget', status: 'PENDING' }, { id: 'insurance', description: 'arrange travel insurance', status: 'COMPLETE' }, { id: 'gone', description: 'book the venue', status: 'PENDING', cancelled: true }] }

describe('matchTaskCancel', () => {
  it('needs a verb, a reference to a step and a distinctive shared word', () => {
    expect(matchTaskCancel('please skip the budget step', plan, tables)).toEqual({ taskId: 'budget', taskDescription: 'work out the daily budget' })
    expect(matchTaskCancel('skip the budget', plan, tables)).toBeNull()
    expect(matchTaskCancel('the budget step is fine', plan, tables)).toBeNull()
    expect(matchTaskCancel('cancel that task', plan, tables)).toBeNull()
  })
  it('passes over finished and cancelled tasks', () => {
    expect(matchTaskCancel('drop the insurance task', plan, tables)).toBeNull()
    expect(matchTaskCancel('drop the venue step', plan, tables)).toBeNull()
  })
  it('matches a CJK task by a single character token', () => {
    const cjk = { tasks: [{ id: 't1', description: '预算', status: 'PENDING' }] }
    expect(matchTaskCancel('skip the 预 step', cjk, tables)).not.toBeNull()
  })
})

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
