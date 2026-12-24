import { describe, expect, it } from 'vitest'
import { routineFromReminder } from './from-reminder.js'
import { routineProblems } from './checks.js'

const due = new Date(2026, 11, 30, 9, 5) // a Wednesday

describe('a reminder made into a routine', () => {
  it('says the same words on the chosen repeat at the reminder’s time, starts off and passes the checks', () => {
    const routine = routineFromReminder({ id: 'r', text: ' water the plants ', due, repeat: 'weekly', zone: 'UTC' })
    expect(routine).toMatchObject({ name: 'water the plants', on: false, schedule: { rule: { kind: 'weekly', weekday: 3, time: '09:05', zone: 'UTC' } } })
    expect(routine.steps).toMatchObject([{ type: 'notify', message: 'water the plants' }])
    expect(routineProblems(routine)).toEqual([])
    expect(routineFromReminder({ id: 'r', text: 'x', due, repeat: 'monthly', zone: 'UTC' }).schedule.rule).toMatchObject({ kind: 'monthly', day: 30 })
    expect(routineFromReminder({ id: 'r', text: 'x', due, repeat: 'daily', zone: 'UTC' }).schedule.rule).toEqual({ kind: 'daily', time: '09:05', zone: 'UTC' })
  })
})
