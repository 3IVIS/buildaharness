import { describe, expect, it } from 'vitest'
import { createWorkplan } from './model.js'
import type { Workplan } from './model.js'
import { applyWorkplanOperations, workplanView } from './operations.js'
import type { WorkplanOperation } from './operations.js'
import { comparePlans, filterPlanTasks, NO_PLAN_FILTER, planCalendarDates, planToday } from './views.js'

function make(ops: WorkplanOperation[], from: Workplan = createWorkplan('p1', 'Move')): Workplan {
  const done = applyWorkplanOperations(from, ops, { by: 'person' })
  if (!done.ok) throw new Error(done.reasons[0]!.reason)
  return done.plan
}

// 1 March 2027 is a Monday.
const plan = make([
  { op: 'set_calendar', projectStart: '2027-03-01', deadline: '2027-03-31' },
  { op: 'add_task', id: 't1', title: 'Lease' },
  { op: 'add_task', id: 't2', title: 'Sign', parentId: 't1', duration: 2 },
  { op: 'add_task', id: 't3', title: 'Permit', parentId: 't1', duration: 10, status: 'doing', owner: 'Sam' },
  { op: 'add_task', id: 't4', title: 'Build', duration: 3 },
  { op: 'add_task', id: 't5', title: 'Keys', duration: 0, due: '2027-03-20' },
  { op: 'add_link', from: 't3', to: 't4' },
  { op: 'add_link', from: 't4', to: 't5' },
])

describe('the plan screen\'s views', () => {
  it('filters and keeps what is above a match', () => {
    const view = workplanView(plan, '2027-03-08')
    expect(filterPlanTasks(plan, view, NO_PLAN_FILTER)).toBeUndefined()
    expect([...filterPlanTasks(plan, view, { ...NO_PLAN_FILTER, owner: 'Sam' })!].sort()).toEqual(['t1', 't3'])
    expect([...filterPlanTasks(plan, view, { ...NO_PLAN_FILTER, overdue: true })!].sort()).toEqual(['t1', 't2'])
    expect([...filterPlanTasks(plan, view, { ...NO_PLAN_FILTER, chain: true })!].sort()).toEqual(['t1', 't3', 't4', 't5'])
    expect([...filterPlanTasks(plan, view, { ...NO_PLAN_FILTER, text: 'buil' })!]).toEqual(['t4'])
  })

  it('groups the work of today', () => {
    expect(planToday(plan, workplanView(plan, '2027-03-08'), '2027-03-08')).toEqual({ overdue: ['t2'], inProgress: ['t3'], canStart: [], thisWeek: [] })
    expect(planToday(plan, workplanView(plan, '2027-03-12'), '2027-03-12').thisWeek).toEqual(['t4', 't5'])
  })

  it('lists milestones, due dates and the deadline for a calendar', () => {
    expect(planCalendarDates(plan, '2027-03-01').map((e) => [e.id, e.date])).toEqual([['p1-t5-milestone', '2027-03-17'], ['p1-t5-due', '2027-03-20'], ['p1-deadline', '2027-03-31']])
  })

  it('finds nothing slipped in an unchanged plan whose work finished on a day off', () => {
    const done = make([{ op: 'update_task', id: 't2', status: 'done', actualStart: '2027-03-01', actualFinish: '2027-03-06' }], plan)
    expect(comparePlans(done, done, '2027-03-08')!.tasks.t2!.slipped).toBe(0)
  })

  it('says what slipped since a saved version', () => {
    const later = make([{ op: 'update_task', id: 't3', duration: 14 }, { op: 'add_task', id: 't9', title: 'New', duration: 1 }], plan)
    const found = comparePlans(later, plan, '2027-03-01')!
    expect(found).toMatchObject({ endSlip: 4, added: 1, removed: 0 })
    expect(found.tasks.t4).toEqual({ startDay: 11, finishDay: 13, slipped: 4 })
    expect(found.tasks.t2!.slipped).toBe(0)
  })
})
