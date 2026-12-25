import { describe, expect, it } from 'vitest'
import { routineStatusLine, runHeadline } from './history.js'
import { createRoutine, type Routine, type RoutineRun } from './model.js'

const watch: Routine = {
  ...createRoutine({ id: 'r', name: 'Watch' }),
  schedule: { rule: { kind: 'weekly', weekday: 1, time: '07:00', zone: 'UTC' }, missed: 'run_once' },
  steps: [
    { id: 'c', order: 0, title: '', type: 'changed_since_last', input: 'p' },
    { id: 's', order: 1, title: '', type: 'send_email', draft: 'd', to: ['sam@example.org'] },
  ],
}
const NOW = Date.parse('2026-03-04T12:00:00Z') // a Wednesday
const run = (over: Partial<RoutineRun> = {}): RoutineRun => ({
  formatVersion: 1, id: 'x', routineId: 'r', revision: 0, trigger: 'schedule', state: 'done', startedAt: Date.parse('2026-03-02T07:00:00Z'), steps: [], ...over,
})

describe('runs in words', () => {
  it('says what happened', () => {
    expect(runHeadline(watch, run({ steps: [{ stepId: 'c', state: 'done', output: '{"yes":false}' }] }))).toBe('No change')
    expect(runHeadline(watch, run({ steps: [{ stepId: 's', state: 'done', output: '{"sent":true}' }] }))).toBe('Email sent to sam@example.org')
    expect(runHeadline(watch, run({ state: 'missed', reason: 'the computer was not running at that time' }))).toBe('Missed: the computer was not running at that time')
    expect(runHeadline(watch, run({ state: 'failed', reason: 'the page answered HTTP 404' }))).toBe('Failed: the page answered HTTP 404')
    expect(runHeadline(watch, run({ trigger: 'test' }))).toBe('Test, nothing sent')
  })

  it('writes the status line, without a next time where nothing is scheduled', () => {
    const at = { now: NOW, timeZone: 'UTC', locale: 'en-GB' }
    const runs = [run({ steps: [{ stepId: 'c', state: 'done', output: 'no' }] }), run({ id: 't', trigger: 'test', startedAt: NOW })]
    expect(routineStatusLine({ ...watch, on: true }, runs, { ...at, scheduled: true })).toBe('On · next Mon 07:00 · last run Mon 07:00: No change')
    expect(routineStatusLine(watch, [], { ...at, scheduled: true })).toBe('Off · not run yet')
    expect(routineStatusLine(watch, runs, { ...at, scheduled: false })).toBe('Last run Mon 07:00: No change')
  })
})
