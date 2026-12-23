import { describe, expect, it } from 'vitest'
import { dueRun, nextOccurrence, recurrenceProblem } from './recurrence'
import type { RecurrenceRule } from './recurrence'

// A neutral example: a greenhouse's watering timetable.
interface Bed {
  name: string
  water: RecurrenceRule
}

const at = (iso: string): number => Date.parse(iso)
const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString())
const next = (rule: RecurrenceRule, after: string): string | null => iso(nextOccurrence(rule, at(after)))
const daily = (time: string, zone = 'Europe/London'): RecurrenceRule => ({ kind: 'daily', time, zone })

describe('each kind', () => {
  const tomatoes: Bed = { name: 'tomatoes', water: daily('07:30', 'UTC') }

  it('by hand only is never due', () => {
    expect(nextOccurrence({ kind: 'manual' }, 0)).toBeNull()
    expect(dueRun({ kind: 'manual' }, { since: 0, now: at('2027-01-01T00:00:00Z') }).action).toBe('wait')
  })

  it('once, in its zone, and never again', () => {
    const rule: RecurrenceRule = { kind: 'once', date: '2027-06-01', time: '09:00', zone: 'Asia/Tokyo' }
    expect(next(rule, '2027-05-01T00:00:00Z')).toBe('2027-06-01T00:00:00.000Z')
    const ran = dueRun(rule, { since: at('2027-05-01T00:00:00Z'), now: at('2027-06-01T00:00:10Z') })
    expect(ran).toMatchObject({ action: 'run', late: false, next: null })
    expect(dueRun(rule, { since: ran.through, now: at('2027-06-02T00:00:00Z') }).action).toBe('wait')
  })

  it('every N hours from the anchor, keeping its phase after a late check', () => {
    const rule: RecurrenceRule = { kind: 'hours', every: 6 }
    const since = at('2027-01-01T01:00:00Z')
    expect(dueRun(rule, { since, now: at('2027-01-01T06:59:00Z') })).toMatchObject({ action: 'wait', next: at('2027-01-01T07:00:00Z') })
    const late = dueRun(rule, { since, now: at('2027-01-01T15:00:00Z') })
    expect(late).toMatchObject({ action: 'run', late: true, through: at('2027-01-01T13:00:00Z'), next: at('2027-01-01T19:00:00Z') })
  })

  it('daily, weekdays and weekly', () => {
    expect(next(tomatoes.water, '2027-01-01T07:30:00Z')).toBe('2027-01-02T07:30:00.000Z')
    // 2027-01-01 is a Friday.
    expect(next({ kind: 'weekdays', time: '07:30', zone: 'UTC' }, '2027-01-01T08:00:00Z')).toBe('2027-01-04T07:30:00.000Z')
    expect(next({ kind: 'weekly', weekday: 0, time: '07:30', zone: 'UTC' }, '2027-01-01T08:00:00Z')).toBe('2027-01-03T07:30:00.000Z')
  })

  it('takes the local date of the zone, not the UTC one', () => {
    expect(next({ kind: 'weekly', weekday: 1, time: '00:30', zone: 'Pacific/Auckland' }, '2027-01-03T00:00:00Z')).toBe('2027-01-03T11:30:00.000Z')
  })
})

describe('month ends', () => {
  const rule: RecurrenceRule = { kind: 'monthly', day: 31, time: '12:00', zone: 'UTC' }

  it('uses the last day of a shorter month, leap years included', () => {
    expect(next(rule, '2027-01-31T12:00:00Z')).toBe('2027-02-28T12:00:00.000Z')
    expect(next(rule, '2027-02-28T12:00:00Z')).toBe('2027-03-31T12:00:00.000Z')
    expect(next(rule, '2027-03-31T12:00:00Z')).toBe('2027-04-30T12:00:00.000Z')
    expect(next(rule, '2028-02-01T00:00:00Z')).toBe('2028-02-29T12:00:00.000Z')
  })

  it('finds the last one that passed', () => {
    expect(dueRun(rule, { since: at('2027-01-31T12:00:00Z'), now: at('2027-03-30T00:00:00Z') }).at).toBe(at('2027-02-28T12:00:00Z'))
  })
})

describe('clock changes', () => {
  it('a time that does not exist runs at the next valid minute', () => {
    // London: 01:00 becomes 02:00 on 2027-03-28.
    expect(next(daily('01:30'), '2027-03-27T12:00:00Z')).toBe('2027-03-28T01:00:00.000Z')
    expect(next(daily('01:30'), '2027-03-28T01:00:00Z')).toBe('2027-03-29T00:30:00.000Z')
    // New York: 02:00 becomes 03:00 on 2027-03-14.
    expect(next(daily('02:30', 'America/New_York'), '2027-03-14T00:00:00Z')).toBe('2027-03-14T07:00:00.000Z')
    // Lord Howe jumps by half an hour: 02:00 becomes 02:30.
    expect(next(daily('02:15', 'Australia/Lord_Howe'), '2027-10-02T00:00:00Z')).toBe('2027-10-02T15:30:00.000Z')
  })

  it('a repeated time runs once, the first time', () => {
    // London: 02:00 goes back to 01:00 on 2027-10-31, so 01:30 happens twice.
    const rule = daily('01:30')
    const first = dueRun(rule, { since: at('2027-10-30T12:00:00Z'), now: at('2027-10-31T00:30:00Z') })
    expect(first).toMatchObject({ action: 'run', at: at('2027-10-31T00:30:00Z'), next: at('2027-11-01T01:30:00Z') })
    expect(dueRun(rule, { since: first.through, now: at('2027-10-31T01:30:00Z') }).action).toBe('wait')
  })
})

describe('zone change', () => {
  it('follows the new zone from the time of the edit, with no catch-up', () => {
    const edited = at('2027-01-10T12:00:00Z')
    const moved = daily('09:00', 'America/Los_Angeles')
    expect(dueRun(moved, { since: edited, now: edited })).toMatchObject({ action: 'wait', next: at('2027-01-10T17:00:00Z') })
  })
})

describe('catch-up', () => {
  const rule = daily('09:00', 'UTC')
  const since = at('2027-01-01T09:00:00Z')
  const now = at('2027-01-08T15:00:00Z')

  it('runs once after many missed times, then waits', () => {
    const due = dueRun(rule, { since, now })
    expect(due).toMatchObject({ action: 'run', late: true, at: at('2027-01-08T09:00:00Z'), next: at('2027-01-09T09:00:00Z') })
    expect(dueRun(rule, { since: due.through, now }).action).toBe('wait')
  })

  it('or skips them, saying which was missed', () => {
    const due = dueRun(rule, { since, now, missed: 'skip' })
    expect(due).toMatchObject({ action: 'miss', at: at('2027-01-08T09:00:00Z'), through: at('2027-01-08T09:00:00Z') })
  })

  it('a check within the grace is on time even when the policy skips', () => {
    expect(dueRun(rule, { since, now: at('2027-01-02T09:04:00Z'), missed: 'skip' })).toMatchObject({ action: 'run', late: false })
    expect(dueRun(rule, { since, now: at('2027-01-02T09:04:00Z'), missed: 'skip', graceMs: 1000 }).action).toBe('miss')
  })

  it('does nothing when the clock was set back', () => {
    expect(dueRun(rule, { since, now: at('2026-12-01T00:00:00Z') })).toMatchObject({ action: 'wait', through: since, next: at('2027-01-02T09:00:00Z') })
  })
})

describe('checks', () => {
  it('names what is wrong with a rule', () => {
    expect(recurrenceProblem(daily('09:00'))).toBeUndefined()
    expect(recurrenceProblem(daily('24:00'))).toBe('bad_time')
    expect(recurrenceProblem(daily('09:00', 'Mars/Olympus'))).toBe('bad_zone')
    expect(recurrenceProblem({ kind: 'once', date: '2027-02-30', time: '09:00', zone: 'UTC' })).toBe('bad_date')
    expect(recurrenceProblem({ kind: 'weekly', weekday: 7, time: '09:00', zone: 'UTC' })).toBe('bad_weekday')
    expect(recurrenceProblem({ kind: 'monthly', day: 0, time: '09:00', zone: 'UTC' })).toBe('bad_day')
    expect(recurrenceProblem({ kind: 'hours', every: 0 })).toBe('bad_interval')
    expect(recurrenceProblem({ kind: 'yearly' } as never)).toBe('bad_kind')
  })
})
